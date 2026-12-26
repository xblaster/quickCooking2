// Liste de courses libre de la famille, à côté de celle du menu : elle ne dépend d'aucune période.
// Alimentée par le site et par les assistants de Jérôme et Pauline (port machine). Un retrait se restaure.
import { randomBytes } from "node:crypto";
import { normaliser } from "../public/js/outils.js";

export const MAX_ARTICLES = 150;
const JOUR = 86400000;
const GARDE_COCHES = 2 * JOUR; // une ligne cochée quitte l'écran après deux jours
const GARDE_HISTORIQUE = 365 * JOUR; // l'historique sert aux articles habituels

export const listeVide = () => ({ format: "quick-cooking/liste", version: 1, articles: [], mis_a_jour: null });
const refus = (statut, message) => Object.assign(new Error(message), { statut });

/** Texte court venu d'une personne ou d'un assistant : une ligne, sans caractère de contrôle. */
export function texteCourt(v, nom, max, { vide = true } = {}) {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") throw refus(400, `${nom} : texte attendu.`);
  const t = v.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  if (!vide && !t) throw refus(400, `${nom} : à remplir.`);
  if (t.length > max) throw refus(400, `${nom} : ${max} caractères au plus.`);
  return t;
}

const age = (iso, maintenant) => maintenant - Date.parse(iso);
export const visible = (a, maintenant = Date.now()) => !a.retire && !(a.coche && age(a.coche.le, maintenant) > GARDE_COCHES);
export const articlesVisibles = (l, maintenant = Date.now()) => l.articles.filter((a) => visible(a, maintenant));

function trouver(l, id) {
  const a = l.articles.find((x) => x.id === id);
  if (!a) throw refus(404, "Article inconnu.");
  return a;
}

/** Ajoute un article. Le même article encore à acheter n'est pas doublé : il est rendu tel quel, `deja` à vrai. */
export function ajouter(l, corps, { par, via = null }, maintenant = Date.now()) {
  const libelle = texteCourt(corps?.libelle, "libelle", 80, { vide: false });
  const quantite = texteCourt(corps?.quantite, "quantite", 40);
  const note = texteCourt(corps?.note, "note", 200);
  l.articles = l.articles.filter((a) => visible(a, maintenant) || age(a.ajoute_le, maintenant) < GARDE_HISTORIQUE);
  const deja = articlesVisibles(l, maintenant).find((a) => !a.coche && normaliser(a.libelle) === normaliser(libelle));
  if (deja) return { article: deja, deja: true };
  if (articlesVisibles(l, maintenant).length >= MAX_ARTICLES) throw refus(409, `Liste pleine : ${MAX_ARTICLES} articles au plus.`);
  const article = { id: `l${randomBytes(6).toString("hex")}`, libelle, quantite, note, par, via, ajoute_le: new Date(maintenant).toISOString(), coche: null, retire: null };
  l.articles.push(article);
  return { article, deja: false };
}

export function cocher(l, id, coche, { par, via = null }, maintenant = Date.now()) {
  if (typeof coche !== "boolean") throw refus(400, "coche : true ou false.");
  const a = trouver(l, id);
  if (a.retire) throw refus(409, "Article retiré de la liste.");
  a.coche = coche ? { par, via, le: new Date(maintenant).toISOString() } : null;
  return a;
}

/** Retire (ou remet) un article. Rien n'est effacé : la ligne reste restaurable. */
export function retirer(l, id, retire, { par, via = null }, maintenant = Date.now()) {
  const a = trouver(l, id);
  a.retire = retire ? { par, via, le: new Date(maintenant).toISOString() } : null;
  return a;
}

/** Articles demandés au moins deux fois dans l'année, les plus fréquents d'abord. */
export function habituels(l, max = 40) {
  const parNom = new Map();
  for (const a of l.articles) {
    const cle = normaliser(a.libelle);
    const h = parNom.get(cle) ?? { libelle: a.libelle, fois: 0, dernier: "" };
    h.fois += 1;
    if (a.ajoute_le > h.dernier) Object.assign(h, { dernier: a.ajoute_le, libelle: a.libelle });
    parNom.set(cle, h);
  }
  return [...parNom.values()].filter((h) => h.fois > 1).sort((a, b) => b.fois - a.fois || (a.dernier < b.dernier ? 1 : -1)).slice(0, max);
}
