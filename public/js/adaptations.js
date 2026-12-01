// Recette « version de cette semaine » : ingrédients remplacés, retirés ou ajoutés pour un repas de la période
// courante (plat.remplacements, voir docs/donnees-entree-batch-cooking.md §3.4). Fonctions pures, testées sous Node.
import { esc, normaliser } from "./outils.js";

const UNITES = { cas: "c. à soupe", cac: "c. à café", pieces: "piece" };
const FRACTIONS = { 0.25: "¼", 0.5: "½", 0.75: "¾" };
const ABREGEES = /^(g|kg|mg|ml|cl|dl|l|c\. à .*)$/i;
/** Quantité de la fiche en clair : « 4 c. à soupe », « 2 branches », « 400 g ». */
function quantite(i) {
  if (!i || i.qte == null || i.qte === "") return "";
  let u = UNITES[normaliser(i.unite)] ?? i.unite ?? "";
  if (normaliser(u) === "piece") u = "pièce";
  if (u && Number(i.qte) > 1 && !ABREGEES.test(u) && !/s$/.test(u)) u += "s";
  const q = FRACTIONS[Number(i.qte)] ?? String(i.qte).replace(".", ",");
  return [q, u].filter((x) => x !== "").join(" ");
}

/** Ingrédient de la fiche cité par `de` (comparaison sans accents ni casse). */
export const ingredientCite = (recette, de) =>
  de ? (recette?.ingredients || []).find((i) => normaliser(i.item).trim() === normaliser(de).trim()) ?? null : null;

/**
 * Remplacements du plat `numero` de la période courante. Le dîner cuisiné et son reste du lendemain portent le même
 * numéro : on prend le repas qui porte des remplacements (le cuisiné), pour que le reste montre la même version.
 */
export function remplacementsDuPlat(periode, numero, ref) {
  if (numero == null || numero === "" || !ref) return [];
  const n = Number(numero);
  const avec = (periode?.repas || []).find((r) => r.numero === n && r.plat?.ref === ref && r.plat?.remplacements?.length);
  return avec ? avec.plat.remplacements.filter((x) => x && (x.de || x.par)) : [];
}

/** Lignes affichables : { type: remplace | retire | ajoute, avant, apres, note }. */
export function lignesAdaptation(recette, remplacements) {
  return (remplacements || []).map((x) => {
    const orig = ingredientCite(recette, x.de);
    const qteOrig = quantite(orig);
    const type = !x.de ? "ajoute" : !x.par ? "retire" : "remplace";
    const qte = x.qte ?? (type === "remplace" ? qteOrig : "");
    return {
      type,
      de: x.de ?? null,
      qteOrig,
      avant: x.de ? [x.de, qteOrig].filter(Boolean).join(" ") : "",
      apres: x.par ? [x.par, qte].filter(Boolean).join(" ") : "",
      note: x.note ?? "",
    };
  });
}

/** Résumé d'une ligne pour le menu : « gorgonzola → Fourme d'Ambert », « sans échalote », « + champignons ». */
export const resumeLigne = (l) => (l.type === "ajoute" ? `+ ${l.apres}` : l.type === "retire" ? `sans ${l.de}` : `${l.de} → ${l.apres}`);

/** Nom affiché de l'ingrédient d'origine : libellé de la fiche trouvé dans la liste (libelles[i]), sinon l'item. */
const avantAffiche = (l, libelle) => (libelle ? [libelle, l.qteOrig].filter(Boolean).join(" ") : l.avant);

/** Encadré en tête de la partie cuisine (HTML échappé). `libelles[i]` : nom visible de la ligne i dans la fiche. */
export function encadreAdaptation(lignes, libelles = []) {
  if (!lignes.length) return "";
  const li = lignes.map((l0, i) => {
    const l = { ...l0, avant: avantAffiche(l0, libelles[i]) };
    const note = l.note ? ` <span class="adapt-note">(${esc(l.note)})</span>` : "";
    if (l.type === "ajoute") return `<li><span class="adapt-signe">+</span> <b>${esc(l.apres)}</b>${note}</li>`;
    if (l.type === "retire") return `<li><del>${esc(l.avant)}</del> <b>sans</b>${note}</li>`;
    return `<li><del>${esc(l.avant)}</del> → <b>${esc(l.apres)}</b>${note}</li>`;
  });
  return `<aside class="encadre adaptation" aria-label="Version de cette semaine"><strong class="encadre-titre">Version de cette semaine</strong>
    <ul>${li.join("")}</ul>
    <p class="adapt-rappel">Dans la fiche ci-dessous, les ingrédients barrés sont remplacés.</p></aside>`;
}

/** Rappel posé juste avant les étapes, qui citent encore les ingrédients du livre (noms seuls, sans les ajouts). */
export function rappelEtapes(lignes, libelles = []) {
  const items = lignes.flatMap((l, i) => {
    const nom = libelles[i] || l.de;
    return l.type === "remplace" ? [`${nom} → ${l.apres}`] : l.type === "retire" ? [`sans ${nom}`] : [];
  });
  return items.length ? `<p class="adapt-etapes"><b>Dans les étapes :</b> ${esc(items.join(" · "))}</p>` : "";
}

/** Mots à chercher dans le texte visible pour retrouver la ligne de l'ingrédient (du plus précis au plus large). */
export function clesIngredient(de) {
  const n = normaliser(de).replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const mots = n.split(" ").filter(Boolean);
  const longs = mots.filter((m) => m.length >= 4);
  return [...new Set([n, mots.slice(0, 2).join(" "), longs[0]].filter((c) => c && c.length >= 3))];
}

/**
 * Index de la seule ligne (parmi `textes`) qui cite l'ingrédient, ou -1. Si la clé la plus précise trouvée vise
 * plusieurs lignes, on ne marque rien plutôt que de barrer la mauvaise : l'encadré reste la référence.
 */
export function ligneUnique(textes, de) {
  const t = textes.map((x) => ` ${normaliser(x).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ")} `);
  for (const cle of clesIngredient(de)) {
    const idx = t.flatMap((x, i) => (x.includes(` ${cle} `) || x.includes(` ${cle}s `) ? [i] : []));
    if (idx.length === 1) return idx[0];
    if (idx.length > 1) return -1;
  }
  return -1;
}
