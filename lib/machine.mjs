// Port machine : /api/robot/* pour le robot du Drive (jeton ROBOT_TOKEN, exposé par l'Ingress machine) et /api/muse/* pour
// la passerelle api.lo2k.net (jeton API_TOKEN, réseau interne seulement). Un jeton n'ouvre que sa famille de routes.
// Ce qui sort par /api/muse part chez un tiers : champs choisis un à un, jamais `foyer`, `agenda`, `besoin` ni le motif d'un repas imposé.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { normaliser } from "../public/js/outils.js";
import { ETIQUETTES, ID_RE, validerAvis, VERDICTS } from "./contrat.mjs";
import * as drive from "./drive.mjs";
import { texteCourt } from "./liste.mjs";
import { lireAvis, lireChoix, lireCourses, lireExport, lireSignalements, modifierAvis, modifierCourses, modifierDrive, modifierSignalements } from "./stockage.mjs";

const empreinte = (t) => createHash("sha256").update(String(t)).digest();
const bon = (recu, attendu) => attendu.length >= 24 && timingSafeEqual(empreinte(recu), empreinte(attendu));
const refus = (statut, message) => Object.assign(new Error(message), { statut });
const ok = (corps) => ({ statut: 200, corps });
const CONSTATS = ["fini", "entame", "ajoute", "corrige"];

const plat = (p) => (p ? { nom: p.nom ?? null, ref: p.ref ?? null } : null);
const date = (periode, jour) => periode.jours.find((j) => j.id === jour)?.date ?? null;
const resumeRecette = (r) => ({ ref: r.ref, nom: r.nom, type: r.drapeaux?.type ?? null, temps_min: r.temps?.total ?? null, kcal: r.macros?.kcal ?? null, proteines_g: r.macros?.prot ?? null });
function reponseAvisMuse(a) {
  const repas = {};
  for (const [id, entree] of Object.entries(a.repas || {})) {
    const avis = {};
    for (const [qui, item] of Object.entries(entree?.avis || {})) {
      avis[qui] = { ...item, commentaire: sansEnfant(item?.commentaire) };
    }
    repas[id] = { numero: entree?.numero ?? null, plat: entree?.plat ?? null, avis };
  }
  return { format: a.format, version: a.version, periode: a.periode, mis_a_jour: a.mis_a_jour, repas,
    verdicts: Object.fromEntries(VERDICTS), etiquettes: Object.fromEntries(ETIQUETTES) };
}
// Certains prénoms n'ont rien à faire chez un tiers : remplacés par leur initiale dans les textes libres. Ils viennent du
// Secret (PRENOMS_MASQUES, séparés par des virgules) et jamais du code : l'image est publique. Sans ce réglage, aucun
// texte libre ne sort.
const simple = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const PRENOMS = (process.env.PRENOMS_MASQUES || "").split(",").map((p) => simple(p.trim())).filter(Boolean);
export function sansEnfant(t, prenoms = PRENOMS) {
  if (!t || !prenoms.length) return null;
  return t.normalize("NFC").replace(/\p{L}+/gu, (mot) => (prenoms.includes(simple(mot)) ? mot[0].toUpperCase() : mot));
}

export function traiterSignalement(x, id, corps) {
  const s = x.signalements.find((y) => y.id === id);
  if (!s) throw refus(404, "Signalement inconnu.");
  if (typeof corps?.traite !== "boolean") throw refus(400, "traite : true ou false.");
  s.traite_le = corps.traite ? new Date().toISOString() : null;
}

export function creerMachine({ jetonRobot, jetonApi, courses, ecrireRepas }) {
  async function robot(methode, m, corps) {
    if (methode !== "POST" || m[0] !== "drive" || m.length !== 2) throw refus(404, "Route inconnue.");
    let travail = null;
    if (m[1] === "prendre") {
      await modifierDrive((d) => {
        const change = [drive.entretenir(d), drive.signaler(d, corps)].some(Boolean);
        travail = drive.prendre(d);
        return change || !!travail;
      });
      return ok({ travail });
    }
    if (m[1] === "rendre") {
      await modifierDrive((d) => void drive.rendre(d, corps));
      return ok({ ok: true });
    }
    throw refus(404, "Route inconnue.");
  }

  async function muse(methode, m, corps, url, qui) {
    const e = (await lireExport()).donnees;
    const q = texteCourt(url.searchParams.get("q"), "q", 80);
    const mots = normaliser(q).split(/\s+/).filter(Boolean);
    const contient = (...textes) => mots.every((x) => normaliser(textes.filter(Boolean).join(" ")).includes(x));
    const lire = methode === "GET";

    if (lire && m[0] === "menu" && m.length === 1) {
      const p = e.periode_courante;
      if (!p) return ok({ periode: null, repas: [] });
      return ok({ periode: { id: p.id, titre: p.titre ?? null, debut: p.debut ?? null, fin: p.fin ?? null },
        repas: p.repas.map((r) => ({ id: r.id, date: date(p, r.jour), moment: r.moment, numero: r.numero ?? null, plat: plat(r.plat), note: sansEnfant(r.plat?.note) })) });
    }

    if (m[0] === "avis") {
      const p = e.periode_courante;
      if (lire && m.length === 1) {
        const periodeId = texteCourt(url.searchParams.get("periode"), "periode", 80) || p?.id;
        if (!periodeId || !ID_RE.test(periodeId)) throw refus(404, "Période inconnue.");
        return ok(reponseAvisMuse(await lireAvis(periodeId)));
      }
      if (!p) throw refus(409, "Pas de période en cours.");
      if (methode === "PUT" && m.length === 2) {
        const r = p.repas.find((x) => x.id === m[1]);
        if (!r || !(r.plat?.ref || r.plat?.nom)) throw refus(404, "Repas inconnu ou sans plat.");
        const v = validerAvis(corps);
        if (v.erreur) throw refus(400, v.erreur);
        const maj = await modifierAvis(p.id, (a) => {
          const entree = (a.repas[r.id] ??= { avis: {} });
          Object.assign(entree, { numero: r.numero ?? null, plat: { ref: r.plat.ref ?? null, nom: r.plat.nom ?? null } });
          const maintenant = new Date().toISOString();
          entree.avis[qui.par] = { ...v.valeur, via: qui.via, cree_le: entree.avis[qui.par]?.cree_le ?? maintenant, mis_a_jour: maintenant };
        });
        return ok(reponseAvisMuse(maj));
      }
      if (methode === "POST" && m.length === 3 && m[2] === "retirer") {
        const r = p.repas.find((x) => x.id === m[1]);
        if (!r) throw refus(404, "Repas inconnu.");
        const maj = await modifierAvis(p.id, (a) => {
          if (!a.repas[r.id]?.avis?.[qui.par]) return false;
          delete a.repas[r.id].avis[qui.par];
          if (!Object.keys(a.repas[r.id].avis).length) delete a.repas[r.id];
        });
        return ok(reponseAvisMuse(maj));
      }
    }

    if (m[0] === "choix") {
      const p = e.periode_a_venir;
      if (!p) throw refus(404, "Pas de période à venir.");
      if (lire && m.length === 1) {
        const c = await lireChoix(p, e.genere_le);
        const noms = new Map(e.recettes.map((r) => [r.ref, r.nom]));
        return ok({ periode: { id: p.id, titre: p.titre ?? null, ouverte: p.statut !== "close" },
          repas: p.repas.map((r) => ({ id: r.id, date: date(p, r.jour), moment: r.moment, impose: !!r.impose,
            options: r.impose ? [] : (r.options || []).map((o) => ({ ref: o.ref, nom: noms.get(o.ref) ?? null })),
            choix: c.repas[r.id] ? { ref: c.repas[r.id].ref, portion: c.repas[r.id].portion, commentaire: sansEnfant(c.repas[r.id].commentaire) } : null })) });
      }
      if (methode === "PUT" && m.length === 2) {
        const r = await ecrireRepas(p, e, m[1], { ref: corps?.ref ?? null, origine: corps?.origine, portion: corps?.portion, commentaire: corps?.commentaire, par: qui.par }, { appareil: null, via: qui.via });
        return r.statut === 200 ? ok({ repas: m[1], choix: r.corps.repas[m[1]] }) : r;
      }
    }

    if (lire && m[0] === "recettes") {
      if (m.length === 1) {
        if (!mots.length) throw refus(400, "q : mots à chercher.");
        const l = e.recettes.filter((r) => contient(r.nom, r.ref));
        return ok({ total: l.length, recettes: l.slice(0, 20).map(resumeRecette) });
      }
      const r = e.recettes.find((x) => x.ref === m.slice(1).join("/"));
      if (!r) throw refus(404, "Recette inconnue.");
      return ok({ recette: { ...resumeRecette(r), portions: r.portions ?? null, materiel: r.materiel ?? [],
        ingredients: (r.ingredients || []).map((i) => ({ item: i.item, qte: i.qte ?? null, unite: i.unite ?? null })), fiche: sansEnfant(r.contenu_md) } });
    }

    if (m[0] === "stocks" && m.length === 1) {
      if (lire) {
        const l = e.stocks?.articles ?? [];
        return ok({ inventaire: e.stocks?.mis_a_jour_le ?? null, articles: l.filter((a) => contient(a.nom, a.categorie, a.lieu))
          .map((a) => ({ id: a.id, nom: a.nom, lieu: a.lieu, quantite: a.quantite ?? null, dlc: a.dlc ?? null, prioritaire: !!a.prioritaire })) });
      }
      // Le stock appartient à « batch cooking » : on signale, il corrige.
      if (methode === "POST") {
        const article = texteCourt(corps?.article, "article", 120, { vide: false });
        if (!CONSTATS.includes(corps?.constat)) throw refus(400, `constat : ${CONSTATS.join(", ")}.`);
        const s = { id: `s${randomBytes(6).toString("hex")}`, article, constat: corps.constat, detail: texteCourt(corps?.detail, "detail", 200), par: qui.par, via: qui.via, le: new Date().toISOString(), traite_le: null };
        await modifierSignalements((x) => {
          if (x.signalements.filter((y) => !y.traite_le).length >= 100) throw refus(409, "Trop de signalements en attente.");
          x.signalements = [...x.signalements.slice(-400), s];
        });
        return ok({ signalement: s });
      }
    }
    if (lire && m[0] === "signalements" && m.length === 1) return ok({ signalements: (await lireSignalements()).signalements.filter((s) => !s.traite_le) });

    if (m[0] === "courses") {
      const p = e.periode_courante;
      const passages = p?.courses?.passages ?? [];
      if (lire && m.length === 1) {
        const coches = p ? (await lireCourses(p.id)).coches : {};
        const ligne = (a) => ({ id: a.id, cle_drive: `m:${p.id}:${a.id}`, libelle: a.libelle, quantite: a.quantite ?? null, note: sansEnfant(a.note), coche: !!coches[a.id] });
        return ok({ periode: p?.id ?? null, a_verifier: (p?.courses?.a_verifier ?? []).map(ligne),
          passages: passages.map((x) => ({ libelle: x.libelle, rayons: x.sections.map((s) => ({ titre: s.titre, articles: s.articles.map(ligne) })) })) });
      }
      if (methode === "PUT" && m.length === 2 && p) {
        const ids = [...(p.courses?.a_verifier ?? []), ...passages.flatMap((x) => x.sections.flatMap((s) => s.articles))].map((a) => a.id);
        if (!ids.includes(m[1])) throw refus(404, "Ligne de courses inconnue.");
        if (typeof corps?.coche !== "boolean") throw refus(400, "coche : true ou false.");
        await modifierCourses(p.id, (c) => {
          if (corps.coche) c.coches[m[1]] = { par: qui.par, appareil: null, via: qui.via, le: new Date().toISOString() };
          else delete c.coches[m[1]];
        });
        return ok({ id: m[1], coche: corps.coche });
      }
    }

    if (["liste", "drive"].includes(m[0])) {
      const r = await courses.traiter(methode, m, corps, qui);
      if (r) return ok(r);
    }
    throw refus(404, "Route inconnue.");
  }

  return async function traiter(req, url, lireCorps) {
    const jeton = /^Bearer (\S{1,200})$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
    const m = url.pathname.split("/").slice(1).map((s) => { try { return decodeURIComponent(s); } catch { throw refus(400, "Adresse illisible."); } });
    const attendu = m[0] === "api" ? { robot: jetonRobot, muse: jetonApi }[m[1]] : undefined;
    if (attendu === undefined || !bon(jeton, attendu)) throw refus(401, "Jeton invalide.");
    if (!["GET", "PUT", "POST"].includes(req.method)) throw refus(405, "Méthode non autorisée.");
    const corps = req.method === "GET" ? null : await lireCorps();
    if (m[1] === "robot") return robot(req.method, m.slice(2), corps);
    // La passerelle dit pour qui elle agit, d'après la clé de l'assistant.
    const par = req.headers["x-par"];
    if (!["J", "P"].includes(par)) throw refus(400, "X-Par : J ou P.");
    return muse(req.method, m.slice(2), corps, url, { par, via: "muse" });
  };
}
