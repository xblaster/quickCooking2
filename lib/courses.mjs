// Liste libre + file d'attente du Drive : mêmes gestes pour le site (personne connectée) et le port machine (assistants).
import * as drive from "./drive.mjs";
import * as liste from "./liste.mjs";
import { lireDrive, lireListe, modifierDrive, modifierListe } from "./stockage.mjs";

const refus = (statut, message) => Object.assign(new Error(message), { statut });
const AU_PANIER = new Set(["en_cours", "ajoute", "retrait_attente", "incertain"]);

/** `lignes()` : { periode, lignes: Map(id → ligne de courses du menu) } de la période courante. */
export function creerCourses({ lignes }) {
  /** Clés : « m:<periode>:<ligne> » (menu de la semaine) ou « l:<id> » (liste libre). */
  async function ligneDe(cle) {
    const m = /^m:([A-Za-z0-9_.-]{1,80}):([A-Za-z0-9_.-]{1,80})$/.exec(cle);
    if (m) {
      const c = await lignes();
      const l = c.periode === m[1] ? c.lignes.get(m[2]) : null;
      if (l) return { libelle: l.libelle, quantite: l.quantite ?? "" };
    } else if (/^l:[A-Za-z0-9]{1,40}$/.test(cle)) {
      const a = (await lireListe()).articles.find((x) => x.id === cle.slice(2) && liste.visible(x));
      if (a) return { libelle: a.libelle, quantite: a.quantite };
    }
    throw refus(404, "Ligne de courses inconnue.");
  }

  async function lire() {
    const [l, d, c] = [await lireListe(), await modifierDrive((x) => drive.entretenir(x)), await lignes()];
    const articles = liste.articlesVisibles(l);
    const ids = new Set(articles.map((a) => `l:${a.id}`));
    const v = drive.vue(d);
    const garde = ([cle]) => ids.has(cle) || (c.periode && cle.startsWith(`m:${c.periode}:`));
    return { articles, robot: v.robot, demandes: Object.fromEntries(Object.entries(v.demandes).filter(garde)) };
  }

  const GESTES = {
    demander: async (cle, corps, qui) => { const l = await ligneDe(cle); await modifierDrive((d) => void drive.demander(d, cle, l, qui)); },
    choisir: (cle, corps) => modifierDrive((d) => void drive.choisir(d, cle, corps)),
    rechercher: (cle, corps) => modifierDrive((d) => void drive.rechercher(d, cle, corps?.mots)),
    annuler: (cle) => modifierDrive((d) => void drive.annuler(d, cle)),
    manuel: async (cle, corps, qui) => { const l = await ligneDe(cle); await modifierDrive((d) => void drive.marquerManuel(d, cle, l, qui)); },
  };

  /** m : ["liste"] | ["liste", id] | ["drive"] | ["drive", clé, geste]. Renvoie l'état complet, ou null si la route n'existe pas. */
  async function traiter(methode, m, corps, qui) {
    if (methode === "GET" && m.length === 1) return lire();
    if (methode === "GET" && m[0] === "liste" && m[1] === "habituels" && m.length === 2) return { habituels: liste.habituels(await lireListe()) };
    if (m[0] === "liste" && methode === "POST" && m.length === 1) {
      let r;
      await modifierListe((l) => { r = liste.ajouter(l, corps, qui); return !r.deja; });
      return { ...(await lire()), article: r.article, deja: r.deja };
    }
    if (m[0] === "liste" && methode === "PUT" && m.length === 2) {
      if (typeof corps?.retire === "boolean") {
        if (corps.retire) await modifierDrive((d) => {
          const x = Object.hasOwn(d.demandes, `l:${m[1]}`) ? d.demandes[`l:${m[1]}`] : null;
          if (!x) return false;
          if (AU_PANIER.has(x.etat) && !x.manuel) throw refus(409, "Article au panier du Drive : retire-le d'abord du panier.");
          delete d.demandes[`l:${m[1]}`];
        });
        await modifierListe((l) => void liste.retirer(l, m[1], corps.retire, qui));
      } else await modifierListe((l) => void liste.cocher(l, m[1], corps?.coche, qui));
      return lire();
    }
    if (m[0] === "drive" && methode === "POST" && m.length === 3 && Object.hasOwn(GESTES, m[2])) {
      await GESTES[m[2]](m[1], corps, qui);
      return lire();
    }
    return null;
  }
  return { lire, traiter };
}
