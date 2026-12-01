import assert from "node:assert/strict";
import { test } from "node:test";
import { avertissementsExport, validerExport } from "../lib/contrat.mjs";
import { encadreAdaptation, lignesAdaptation, ligneUnique, remplacementsDuPlat, resumeLigne } from "../public/js/adaptations.js";

const quiche = {
  ref: "07/Quiche", nom: "Quiche",
  ingredients: [
    { item: "pâte brisée", qte: 1, unite: "rouleau" }, { item: "potiron", qte: 400, unite: "g" },
    { item: "gorgonzola", qte: 150, unite: "g" }, { item: "crème liquide", qte: 20, unite: "cl" },
    { item: "graines de courge", qte: 4, unite: "cas" },
  ],
};
const R = [
  { de: "Gorgonzola", par: "Fourme d'Ambert", note: "cuite à cœur 35 min" },
  { de: "potiron", par: "carottes râpées pré-cuites" },
  { de: "crème liquide", par: "crème fraîche", qte: "20 cl" },
  { de: "graines de courge", par: null },
  { de: null, par: "omelette aux champignons pour Grégoire", qte: "3 œufs" },
];
const periode = {
  id: "p", jours: [{ id: "lun", date: "2026-11-30" }, { id: "mar", date: "2026-12-01" }],
  repas: [
    { id: "lun-s", jour: "lun", moment: "soir", convives: {}, numero: 95, plat: { ref: "07/Quiche", nom: "Quiche", remplacements: R } },
    { id: "mar-m", jour: "mar", moment: "midi", convives: {}, numero: 95, plat: { ref: "07/Quiche", nom: "Reste", reste_de: "lun-s" } },
  ],
};

test("le reste du lendemain (même numéro) montre la version cuisinée ; sans numéro, la fiche d'origine", () => {
  assert.equal(remplacementsDuPlat(periode, "95", "07/Quiche").length, 5);
  assert.deepEqual(remplacementsDuPlat(periode, null, "07/Quiche"), []);
  assert.deepEqual(remplacementsDuPlat(periode, 95, "autre/ref"), []);
  assert.deepEqual(remplacementsDuPlat(null, 95, "07/Quiche"), []);
});

test("lignes : quantité d'origine reprise, retrait, ajout", () => {
  const l = lignesAdaptation(quiche, R);
  assert.deepEqual(l.map((x) => x.type), ["remplace", "remplace", "remplace", "retire", "ajoute"]);
  assert.equal(l[0].avant, "Gorgonzola 150 g");
  assert.equal(l[0].apres, "Fourme d'Ambert 150 g");
  assert.equal(l[2].apres, "crème fraîche 20 cl");
  assert.equal(l[3].avant, "graines de courge 4 c. à soupe");
  assert.equal(resumeLigne(l[3]), "sans graines de courge");
  assert.equal(resumeLigne(l[4]), "+ omelette aux champignons pour Grégoire 3 œufs");
});

test("encadré échappé", () => {
  const h = encadreAdaptation(lignesAdaptation(quiche, [{ de: "potiron", par: "<script>x</script>" }]));
  assert.ok(h.includes("&lt;script&gt;") && !h.includes("<script>"));
  assert.ok(h.includes("<del>potiron 400 g</del>"));
  assert.equal(encadreAdaptation([]), "");
});

test("ligne de la fiche : la seule qui cite l'ingrédient, sinon rien", () => {
  const liste = ["pâte brisée : 1 rouleau", "potiron : 400 g de chair épluchée", "gorgonzola : 150 g", "crème liquide : 20 cl", "Œufs : 3 pièces"];
  assert.equal(ligneUnique(liste, "potiron"), 1);
  assert.equal(ligneUnique(liste, "oeufs"), 4);
  assert.equal(ligneUnique(liste, "crème liquide"), 3);
  assert.equal(ligneUnique(liste, "beurre"), -1);
  const table = ["Petites pâtes (coquillettes, riso ou avoine) 250 g crues", "Courgettes 2 pièces coupées", "Parmesan râpé 40 g"];
  assert.equal(ligneUnique(table, "petites pates types coquillettes ou langues d'oiseau"), 0);
  assert.equal(ligneUnique(table, "courgette"), 1);
  assert.equal(ligneUnique(table, "parmesan rape"), 2);
  assert.equal(ligneUnique(["crème liquide", "crème fraîche"], "crème"), -1);
});

test("contrat : forme bloquante, ingrédient inconnu en avertissement", () => {
  const base = (rempl) => ({
    format: "quick-cooking/export", version: 1, recettes: [quiche], foyer: { personnes: [] },
    periode_courante: { ...periode, repas: [{ ...periode.repas[0], plat: { ...periode.repas[0].plat, remplacements: rempl } }] },
  });
  assert.deepEqual(validerExport(base(R)), []);
  assert.equal(validerExport(base("x")).length, 1);
  assert.equal(validerExport(base([{ de: null, par: null }])).length, 1);
  assert.equal(validerExport(base([{ de: "potiron", par: "", qte: 3 }])).length, 1);
  assert.deepEqual(avertissementsExport(base(R)).filter((a) => a.includes("remplacement")), []);
  assert.equal(avertissementsExport(base([{ de: "chou", par: "x" }])).filter((a) => a.includes("« chou »")).length, 1);
});

test("quantités : pluriel des unités en mots, qte vide = sans quantité", () => {
  const rec = { ingredients: [{ item: "basilic", qte: 4, unite: "brin" }, { item: "eau", qte: 25, unite: "cl" }] };
  const l = lignesAdaptation(rec, [{ de: "basilic", par: "herbes sèches", qte: "" }, { de: "basilic", par: "persil" }, { de: "eau", par: "bouillon" }]);
  assert.equal(l[0].apres, "herbes sèches");
  assert.equal(l[1].apres, "persil 4 brins");
  assert.equal(l[2].apres, "bouillon 25 cl");
  const p = lignesAdaptation({ ingredients: [{ item: "celeri rave", qte: 0.25, unite: "piece" }, { item: "courgette", qte: 2, unite: "piece" }, { item: "sel", qte: 1.5, unite: "g" }] },
    [{ de: "celeri rave", par: "céleri" }, { de: "courgette", par: null }, { de: "sel", par: "x" }]);
  assert.deepEqual(p.map((x) => x.avant), ["celeri rave ¼ pièce", "courgette 2 pièces", "sel 1,5 g"]);
});

test("libellés visibles et rappel des étapes", async () => {
  const { rappelEtapes } = await import("../public/js/adaptations.js");
  const l = lignesAdaptation(quiche, R);
  const h = encadreAdaptation(l, ["Gorgonzola AOP"]);
  assert.ok(h.includes("<del>Gorgonzola AOP 150 g</del>"));
  const r = rappelEtapes(l, [null, "Potiron"]);
  assert.ok(r.includes("Potiron → carottes râpées pré-cuites 400 g") && r.includes("sans graines de courge") && !r.includes("omelette"));
  assert.equal(rappelEtapes([]), "");
});
