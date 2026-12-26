// File d'attente du Drive : la famille demande une ligne, le robot du NAS vient chercher le travail et rend compte.
// Le site n'appelle jamais le robot. Le robot n'a ni créneau, ni validation, ni paiement.
//
//   attente ──> en_cours ──> a_choisir (premier achat : la famille choisit le produit) ──> attente ──> en_cours ──> ajoute
//                       └──> introuvable | echec | incertain (interrompu pendant une écriture : vérifier le panier)
//   ajoute ──> retrait_attente ──> en_cours ──> (demande effacée)
import { randomBytes } from "node:crypto";
import { normaliser } from "../public/js/outils.js";
import { texteCourt } from "./liste.mjs";

export const BAIL = 5 * 60000; // au-delà, un travail pris et jamais rendu est considéré comme interrompu
export const SILENCE = 2 * 60000; // sans nouvelle du robot depuis ce délai, il est affiché absent
export const ETATS_ROBOT = ["connecte", "deconnecte", "bloque", "erreur"];
const JOUR = 86400000;
const NOMBRE_MAX = 12;
const ID_PRODUIT = /^[A-Za-z0-9_-]{1,40}$/;

export const driveVide = () => ({ format: "quick-cooking/drive", version: 1, demandes: {}, produits: {}, robot: null, mis_a_jour: null });
const refus = (statut, message) => Object.assign(new Error(message), { statut });
const iso = (t) => new Date(t).toISOString();

/** « Carottes (appoint si sachet < 850 g) » → « Carottes » : ce qu'on tape dans la recherche du Drive. */
export const motsDe = (libelle) => libelle.replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}'’ -]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80) || libelle.slice(0, 80);
const cleProduit = (libelle) => normaliser(motsDe(libelle)).trim();

/** Nombre d'unités : « 2 boîtes (400 g) » → 2. Poids, pièces et le reste → 1, corrigé au choix du produit. */
export function nombreSuggere(quantite) {
  const m = /^\s*(\d{1,2})\s+(?:\p{L}+\s+)?(bo[iî]te|paquet|brique|pot|sachet|bouteille|filet|barquette|bocal|bocaux|plaquette|lot|pack)/iu.exec(quantite || "");
  return m ? Math.min(NOMBRE_MAX, Math.max(1, Number(m[1]))) : 1;
}

function nombreValide(n) {
  if (!Number.isInteger(n) || n < 1 || n > NOMBRE_MAX) throw refus(400, `nombre : 1 à ${NOMBRE_MAX}.`);
  return n;
}
function trouver(d, cle) {
  if (!Object.hasOwn(d.demandes, cle)) throw refus(404, "Demande inconnue.");
  return d.demandes[cle];
}
const passer = (x, etat, maintenant, plus = {}) => Object.assign(x, { raison: null }, plus, { etat, maj_le: iso(maintenant) });

/** Travaux abandonnés et vieilles demandes. Une écriture interrompue n'est JAMAIS rejouée : elle doublerait l'article. */
export function entretenir(d, maintenant = Date.now()) {
  let change = false;
  for (const [cle, x] of Object.entries(d.demandes)) {
    if (x.etat === "en_cours" && maintenant - Date.parse(x.maj_le) > BAIL) {
      if (x.travail.type === "chercher") passer(x, "attente", maintenant);
      else passer(x, "incertain", maintenant, { raison: "Le robot s'est interrompu pendant l'écriture." });
      x.travail = null;
      change = true;
    } else if (x.etat !== "en_cours" && maintenant - Date.parse(x.maj_le) > 21 * JOUR) {
      delete d.demandes[cle];
      change = true;
    }
  }
  return change;
}

// ---------- Famille et assistants ----------

/** Demande une ligne. Redemander une ligne déjà en route ne change rien. */
export function demander(d, cle, { libelle, quantite = "" }, { par, via = null }, maintenant = Date.now()) {
  const actuel = Object.hasOwn(d.demandes, cle) ? d.demandes[cle] : null;
  if (actuel && !["introuvable", "echec"].includes(actuel.etat)) return actuel;
  const connu = Object.hasOwn(d.produits, cleProduit(libelle)) ? d.produits[cleProduit(libelle)] : null;
  return (d.demandes[cle] = {
    libelle, quantite, etat: "attente", par, via, demande_le: iso(maintenant), maj_le: iso(maintenant),
    recherche: motsDe(libelle), nombre: nombreSuggere(quantite), produit: connu ? { id: connu.id, nom: connu.nom } : null,
    propositions: [], raison: null, travail: null, manuel: false, deja: false,
  });
}

/** Choix du produit parmi les propositions du robot. Il est retenu pour les fois suivantes. */
export function choisir(d, cle, corps, maintenant = Date.now()) {
  const x = trouver(d, cle);
  if (x.etat !== "a_choisir") throw refus(409, "Cette ligne n'attend pas de choix.");
  const p = x.propositions.find((y) => y.id === corps?.produit);
  if (!p) throw refus(400, "Produit absent des propositions.");
  const nombre = nombreValide(corps.nombre ?? x.nombre);
  d.produits[cleProduit(x.libelle)] = { id: p.id, nom: p.nom, le: iso(maintenant) };
  return passer(x, "attente", maintenant, { produit: { id: p.id, nom: p.nom }, nombre, propositions: [] });
}

/** Cherche avec d'autres mots (rien ne convient, ou le produit retenu a disparu). */
export function rechercher(d, cle, mots, maintenant = Date.now()) {
  const x = trouver(d, cle);
  if (!["a_choisir", "introuvable", "echec", "attente"].includes(x.etat)) throw refus(409, "Cette ligne est déjà traitée.");
  return passer(x, "attente", maintenant, { recherche: texteCourt(mots, "mots", 80, { vide: false }), produit: null, propositions: [] });
}

/** Abandonne la demande. Déjà au panier : le robot retire ce qu'il a ajouté lui-même, et rien d'autre. */
export function annuler(d, cle, maintenant = Date.now()) {
  const x = trouver(d, cle);
  if (x.etat === "en_cours") throw refus(409, "Le robot s'en occupe : réessaie dans une minute.");
  if (x.etat === "ajoute" && !x.manuel && !x.deja) return passer(x, "retrait_attente", maintenant);
  if (x.etat === "retrait_attente") return x;
  delete d.demandes[cle];
  return null;
}

/** « Je l'ai mis moi-même » : utile robot absent, ou après vérification d'un ajout incertain. */
export function marquerManuel(d, cle, ligne, qui, maintenant = Date.now()) {
  const x = Object.hasOwn(d.demandes, cle) ? d.demandes[cle] : demander(d, cle, ligne, qui, maintenant);
  if (x.etat === "en_cours") throw refus(409, "Le robot s'en occupe : réessaie dans une minute.");
  return passer(x, "ajoute", maintenant, { manuel: true, propositions: [], par: qui.par, via: qui.via ?? null });
}

// ---------- Robot ----------

// Dernier passage du robot, en mémoire : il passe plusieurs fois par minute, inutile d'écrire le volume à chaque fois.
let vuLe = 0;

/** Signe de vie du robot, tel qu'il se décrit. Renvoie vrai si son état ou le panier a changé (donc à écrire). */
export function signaler(d, corps, maintenant = Date.now()) {
  if (!ETATS_ROBOT.includes(corps?.etat)) throw refus(400, `etat : ${ETATS_ROBOT.join(", ")}.`);
  const p = corps.panier;
  const panier = p && Number.isFinite(p.total) && Number.isInteger(p.articles) ? { total: p.total, articles: p.articles } : d.robot?.panier ?? null;
  vuLe = maintenant;
  const avant = JSON.stringify([d.robot?.etat, d.robot?.panier]);
  d.robot = { etat: corps.etat, le: iso(maintenant), panier };
  return avant !== JSON.stringify([corps.etat, panier]);
}

/** Prochain travail, ou null. Un seul à la fois ; aucun si le compte n'est pas connecté (ce serait le panier d'un visiteur). */
export function prendre(d, maintenant = Date.now()) {
  if (d.robot?.etat !== "connecte") return null;
  const tous = Object.entries(d.demandes);
  if (tous.some(([, x]) => x.etat === "en_cours")) return null;
  const [cle, x] = tous.filter(([, y]) => ["attente", "retrait_attente"].includes(y.etat))
    .sort(([, a], [, b]) => (a.demande_le < b.demande_le ? -1 : 1))[0] ?? [];
  if (!x) return null;
  const type = x.etat === "retrait_attente" ? "retirer" : x.produit ? "ajouter" : "chercher";
  const id = randomBytes(9).toString("hex");
  passer(x, "en_cours", maintenant, { travail: { id, type } });
  // Unités de ce produit déjà mises par le robot pour d'autres lignes : au-delà, elles viennent de la famille.
  const comptees = x.produit ? tous.reduce((n, [c, y]) => n + (c !== cle && y.etat === "ajoute" && !y.manuel && !y.deja && y.produit?.id === x.produit.id ? y.nombre : 0), 0) : 0;
  return { travail: id, type, mots: x.recherche, produit: x.produit?.id ?? null, nombre: x.nombre, comptees };
}

const proposition = (p) => ({
  id: String(p.id), nom: String(p.nom ?? "").slice(0, 160), prix: Number.isFinite(p.prix) ? p.prix : null,
  prix_unite: typeof p.prix_unite === "string" ? p.prix_unite.slice(0, 40) : null, taille: typeof p.taille === "string" ? p.taille.slice(0, 40) : null,
});

/** Compte rendu d'un travail. Un compte rendu tardif (bail expiré, demande annulée) est refusé. */
export function rendre(d, corps, maintenant = Date.now()) {
  const [cle, x] = Object.entries(d.demandes).find(([, y]) => y.etat === "en_cours" && y.travail?.id === corps?.travail) ?? [];
  if (!x) throw refus(409, "Travail inconnu ou expiré.");
  const { type } = x.travail;
  const raison = texteCourt(corps.raison, "raison", 200) || null;
  const attendu = { chercher: ["propositions", "introuvable", "echec", "reporte"], ajouter: ["ajoute", "introuvable", "echec", "incertain", "reporte"], retirer: ["retire", "echec", "incertain", "reporte"] }[type];
  if (!attendu.includes(corps.resultat)) throw refus(400, `resultat : ${attendu.join(", ")}.`);
  if (corps.resultat === "propositions") {
    const l = Array.isArray(corps.propositions) ? corps.propositions.filter((p) => ID_PRODUIT.test(String(p?.id ?? ""))).slice(0, 8).map(proposition) : [];
    if (!l.length) throw refus(400, "propositions : liste vide ou illisible.");
    passer(x, "a_choisir", maintenant, { propositions: l });
  } else if (corps.resultat === "reporte") passer(x, type === "retirer" ? "retrait_attente" : "attente", maintenant);
  else if (corps.resultat === "retire") delete d.demandes[cle];
  else if (corps.resultat === "ajoute") {
    const n = Number.isInteger(corps.nombre) && corps.nombre > 0 ? corps.nombre : x.nombre;
    const nom = typeof corps.nom === "string" && corps.nom ? corps.nom.slice(0, 160) : x.produit.nom;
    passer(x, "ajoute", maintenant, { nombre: n, deja: corps.deja === true, produit: { ...x.produit, nom, prix: Number.isFinite(corps.prix) ? corps.prix : null }, raison });
  } else if (corps.resultat === "introuvable") {
    // Le produit retenu n'existe plus ici : on l'oublie, la prochaine demande refera une recherche.
    if (type === "ajouter") delete d.produits[cleProduit(x.libelle)];
    passer(x, "introuvable", maintenant, { produit: null, raison });
  } else passer(x, corps.resultat, maintenant, { raison: raison ?? "Le Drive n'a pas répondu comme prévu." });
  x.travail = null;
  if (type === "retirer" && corps.resultat === "echec") passer(x, "ajoute", maintenant, { raison: "Pas retiré : à faire sur le site du Drive." });
  return x;
}

/** Ce que la page affiche : jamais l'identifiant du travail en cours. */
export function vue(d, maintenant = Date.now()) {
  const r = d.robot;
  const absent = !r || maintenant - Math.max(vuLe, Date.parse(r.le)) > SILENCE;
  return {
    robot: { etat: absent ? "absent" : r.etat, panier: r?.panier ?? null },
    demandes: Object.fromEntries(Object.entries(d.demandes).map(([cle, x]) => [cle, { ...x, travail: x.travail?.type ?? null }])),
  };
}
