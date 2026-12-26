// File d'attente du Drive et liste libre : règles pures, sans serveur.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as D from "../lib/drive.mjs";
import * as L from "../lib/liste.mjs";
import { blocDrive, boutonDrive, panneauDrive, sectionListe } from "../public/js/drive.js";

const J = { par: "J" };
const T0 = Date.parse("2026-12-26T10:00:00Z");
const pret = () => { const d = D.driveVide(); D.signaler(d, { etat: "connecte", panier: { total: 0, articles: 0 } }, T0); return d; };
const CLE = "m:p1:feta";
const code = (statut) => (e) => e.statut === statut;

test("mots cherchés et nombre suggéré", () => {
  assert.equal(D.motsDe("Carottes (appoint si sachet frigo < 850 g)"), "Carottes");
  assert.equal(D.motsDe("Pain de campagne tranché"), "Pain de campagne tranché");
  assert.deepEqual(["2 boîtes (400 g)", "600 g (ou filet 1 kg)", "1 grosse boîte (350 g)", "4 pièces", "", "3 petits pots"].map(D.nombreSuggere), [2, 1, 1, 1, 1, 3]);
});

test("premier achat : recherche, choix, ajout ; le produit est retenu pour la fois suivante", () => {
  const d = pret();
  D.demander(d, CLE, { libelle: "Feta", quantite: "100 g" }, J, T0);
  let t = D.prendre(d, T0);
  assert.deepEqual([t.type, t.mots, t.produit], ["chercher", "Feta", null]);
  assert.equal(D.prendre(d, T0), null, "un seul travail à la fois");
  D.rendre(d, { travail: t.travail, resultat: "propositions", propositions: [{ id: "12", nom: "Feta AOP 200 g", prix: 2.5 }, { id: "x y", nom: "id refusé" }] }, T0);
  assert.equal(d.demandes[CLE].propositions.length, 1);
  assert.throws(() => D.choisir(d, CLE, { produit: "99" }), code(400));
  D.choisir(d, CLE, { produit: "12", nombre: 2 }, T0);
  t = D.prendre(d, T0);
  assert.deepEqual([t.type, t.produit, t.nombre, t.comptees], ["ajouter", "12", 2, 0]);
  D.rendre(d, { travail: t.travail, resultat: "ajoute", nombre: 2, prix: 2.5 }, T0);
  assert.equal(d.demandes[CLE].etat, "ajoute");
  D.demander(d, "l:abc", { libelle: "feta (bio)" }, J, T0);
  t = D.prendre(d, T0);
  assert.deepEqual([t.type, t.produit, t.comptees], ["ajouter", "12", 2], "sans nouvelle question, et en sachant ce que le robot a déjà mis");
});

test("redemander ne double rien ; un compte rendu tardif est refusé", () => {
  const d = pret();
  D.demander(d, CLE, { libelle: "Feta" }, J, T0);
  const t = D.prendre(d, T0);
  assert.equal(D.demander(d, CLE, { libelle: "Feta" }, J, T0).etat, "en_cours");
  assert.throws(() => D.annuler(d, CLE, T0), code(409));
  D.entretenir(d, T0 + D.BAIL + 1);
  assert.equal(d.demandes[CLE].etat, "attente", "une recherche interrompue se rejoue");
  assert.throws(() => D.rendre(d, { travail: t.travail, resultat: "introuvable" }), code(409));
});

test("ajout interrompu : jamais rejoué, à vérifier par la famille", () => {
  const d = pret();
  d.produits.feta = { id: "12", nom: "Feta" };
  D.demander(d, CLE, { libelle: "Feta" }, J, T0);
  D.prendre(d, T0);
  D.entretenir(d, T0 + D.BAIL + 1);
  assert.equal(d.demandes[CLE].etat, "incertain");
  assert.equal(D.prendre(d, T0 + D.BAIL + 1), null);
  assert.equal(D.annuler(d, CLE), null);
});

test("robot non connecté : aucun travail distribué", () => {
  for (const etat of ["deconnecte", "bloque", "erreur"]) {
    const d = pret();
    D.demander(d, CLE, { libelle: "Feta" }, J, T0);
    D.signaler(d, { etat }, T0);
    assert.equal(D.prendre(d, T0), null);
  }
  assert.throws(() => D.signaler(pret(), { etat: "ok" }), code(400));
});

test("retrait : seulement ce que le robot a ajouté", () => {
  const d = pret();
  d.produits.feta = { id: "12", nom: "Feta" };
  D.demander(d, CLE, { libelle: "Feta" }, J, T0);
  D.rendre(d, { travail: D.prendre(d, T0).travail, resultat: "ajoute", nombre: 1 }, T0);
  assert.equal(D.annuler(d, CLE, T0).etat, "retrait_attente");
  const t = D.prendre(d, T0);
  assert.deepEqual([t.type, t.produit, t.nombre], ["retirer", "12", 1]);
  D.rendre(d, { travail: t.travail, resultat: "retire" }, T0);
  assert.deepEqual(d.demandes, {});
  D.demander(d, CLE, { libelle: "Feta" }, J, T0);
  D.rendre(d, { travail: D.prendre(d, T0).travail, resultat: "ajoute", deja: true }, T0);
  assert.equal(D.annuler(d, CLE, T0), null, "mis par la famille : le robot n'y touche pas");
});

test("produit retenu disparu : oublié, puis nouvelle recherche", () => {
  const d = pret();
  d.produits.feta = { id: "12", nom: "Feta" };
  D.demander(d, CLE, { libelle: "Feta" }, J, T0);
  D.rendre(d, { travail: D.prendre(d, T0).travail, resultat: "introuvable" }, T0);
  D.demander(d, CLE, { libelle: "Feta" }, J, T0);
  assert.equal(D.prendre(d, T0).type, "chercher");
});

test("liste libre : pas de doublon, retrait restaurable, habituels", () => {
  const l = L.listeVide();
  const a = L.ajouter(l, { libelle: "  Lait\n demi-écrémé " }, J, T0).article;
  assert.equal(a.libelle, "Lait demi-écrémé");
  assert.equal(L.ajouter(l, { libelle: "lait demi-ecreme" }, J, T0).deja, true);
  assert.throws(() => L.ajouter(l, { libelle: " " }, J), code(400));
  assert.throws(() => L.ajouter(l, { libelle: "x".repeat(81) }, J), code(400));
  L.retirer(l, a.id, true, J, T0);
  assert.equal(L.articlesVisibles(l, T0).length, 0);
  L.retirer(l, a.id, false, J, T0);
  L.cocher(l, a.id, true, J, T0);
  assert.equal(L.articlesVisibles(l, T0).length, 1);
  assert.equal(L.articlesVisibles(l, T0 + 3 * 86400000).length, 0);
  L.ajouter(l, { libelle: "Lait demi-écrémé" }, J, T0 + 3 * 86400000);
  assert.deepEqual(L.habituels(l).map((h) => [h.libelle, h.fois]), [["Lait demi-écrémé", 2]]);
});

test("rendu : textes échappés, état lisible", () => {
  const mal = '<img src=x onerror=alert(1)>"';
  const x = { libelle: mal, quantite: "", etat: "a_choisir", recherche: mal, nombre: 1, produit: null, raison: mal, propositions: [{ id: "1", nom: mal, prix: 2, prix_unite: mal, taille: mal }] };
  const html = [boutonDrive({ demande: x, cle: 'l:"', libelle: mal, ouvert: true }), panneauDrive({ demande: x, cle: "l:a", ouvert: true, brouillons: { "mots-l:a": mal } }),
    sectionListe({ articles: [{ id: "a", libelle: mal, quantite: mal, note: mal, par: "J", via: "muse", coche: null }], demandes: {} }, { brouillons: { libelle: mal } }),
    ...["attente", "ajoute", "echec", "introuvable", "incertain", "en_cours", "retrait_attente"].map((etat) => panneauDrive({ demande: { ...x, etat, produit: { id: "1", nom: mal } }, cle: "l:a", ouvert: true }))].join("");
  assert.ok(!html.includes("<img"));
  const d = (etat) => blocDrive({ robot: { etat, panier: { total: 12.3, articles: 4 } }, demandes: { a: { etat: "attente" } } });
  assert.match(d("absent"), /robot du Drive est arrêté.*gardées/);
  assert.match(d("connecte"), /4 articles, 12,30 €/);
  assert.equal(blocDrive({ robot: { etat: "absent" }, demandes: {} }), "");
});
