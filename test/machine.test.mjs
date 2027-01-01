// Port machine de bout en bout : jetons séparés, identités jamais forgeables, file du Drive entre le site et le robot.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const racine = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dossier = mkdtempSync(path.join(tmpdir(), "qc-machine-"));
const PORT = 4100 + Math.floor(Math.random() * 400);
const site = `http://127.0.0.1:${PORT}`, port = `http://127.0.0.1:${PORT + 500}`;
const ROBOT = "robot-".padEnd(40, "r"), API = "api-".padEnd(40, "a"), IMPORT = "import-".padEnd(40, "i");
const exemple = JSON.parse(readFileSync(path.join(racine, "exemple", "export.json"), "utf8"));
let serveur;

before(async () => {
  serveur = spawn(process.execPath, ["server.mjs"], { cwd: racine, stdio: "pipe",
    env: { ...process.env, PORT: String(PORT), PORT_MACHINE: String(PORT + 500), DATA_DIR: dossier, IMPORT_TOKEN: IMPORT, ROBOT_TOKEN: ROBOT, API_TOKEN: API, PRENOMS_MASQUES: "Grégoire" } });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${site}/healthz`)).ok && (await fetch(`${port}/healthz`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("serveur non démarré");
});
after(() => { serveur?.kill(); rmSync(dossier, { recursive: true, force: true }); });

async function demander(base, methode, chemin, corps, entetes) {
  const r = await fetch(base + chemin, { method: methode, headers: { "Content-Type": "application/json", ...entetes }, body: corps === undefined ? undefined : JSON.stringify(corps) });
  return { s: r.status, c: await r.json() };
}
const famille = (methode, chemin, corps) => demander(site, methode, chemin, corps, { "X-Auth-Personne": "P", "X-Appareil": "b".repeat(48) });
const robot = (chemin, corps, jeton = ROBOT) => demander(port, "POST", `/api/robot/drive/${chemin}`, corps, { Authorization: `Bearer ${jeton}` });
const muse = (methode, chemin, corps, plus = {}) => demander(port, methode, `/api/muse/${chemin}`, corps, { Authorization: `Bearer ${API}`, "X-Par": "J", ...plus });

test("chaque jeton n'ouvre que ses routes, X-Auth-* n'ouvre rien", async () => {
  const forge = { "X-Auth-Personne": "J", "X-Auth-Admin": "1", "X-Par": "J" };
  for (const j of [undefined, IMPORT, ROBOT]) assert.equal((await demander(port, "GET", "/api/muse/menu", undefined, { ...forge, ...(j && { Authorization: `Bearer ${j}` }) })).s, 401);
  for (const j of [IMPORT, API]) assert.equal((await robot("prendre", { etat: "connecte" }, j)).s, 401);
  for (const c of ["/api/donnees", "/api/export/etat", "/api/session", "/api/export", "/", "/api/__proto__/x", "/api/constructor"]) assert.equal((await demander(port, "GET", c, undefined, { ...forge, Authorization: `Bearer ${API}` })).s, 401, c);
  assert.equal((await demander(site, "GET", "/api/muse/menu", undefined, { Authorization: `Bearer ${API}` })).s, 401);
  assert.equal((await demander(site, "POST", "/api/robot/drive/prendre", { etat: "connecte" }, { Authorization: `Bearer ${ROBOT}` })).s, 401);
  assert.equal((await muse("GET", "menu", undefined, { "X-Par": "G" })).s, 400);
});

test("clic de la famille, travail du robot, état visible sur le site", async () => {
  const p = exemple.periode_courante;
  const ligne = p.courses.passages[0].sections[0].articles[0];
  const cle = encodeURIComponent(`m:${p.id}:${ligne.id}`);
  assert.equal((await famille("GET", "/api/drive")).c.robot.etat, "absent");
  assert.equal((await famille("POST", `/api/drive/${encodeURIComponent(`m:${p.id}:inconnue`)}/demander`, {})).s, 404);
  const etat = async () => Object.values((await famille("GET", "/api/drive")).c.demandes)[0];
  assert.equal((await famille("POST", `/api/drive/${cle}/demander`, {})).s, 200);
  assert.deepEqual([(await etat()).etat, (await etat()).par], ["attente", "P"]);
  let t = (await robot("prendre", { etat: "connecte", panier: { total: 0, articles: 0 } })).c.travail;
  assert.equal(t.type, "chercher");
  assert.deepEqual([(await etat()).etat, (await etat()).travail], ["en_cours", "chercher"], "la page n'a jamais l'identifiant du travail");
  assert.equal((await robot("rendre", { travail: t.travail, resultat: "propositions", propositions: [{ id: "7", nom: "Produit", prix: 1.2 }] })).s, 200);
  assert.equal((await famille("POST", `/api/drive/${cle}/choisir`, { produit: "7", nombre: 1 })).s, 200);
  t = (await robot("prendre", { etat: "connecte" })).c.travail;
  assert.equal((await robot("rendre", { travail: t.travail, resultat: "ajoute", nombre: 1, prix: 1.2 })).s, 200);
  assert.equal((await etat()).etat, "ajoute");
  assert.equal((await famille("GET", "/api/drive")).c.robot.etat, "connecte");
});

test("liste libre : partagée entre le site et l'assistant, retrait protégé si l'article est au panier", async () => {
  const r = await muse("POST", "liste", { libelle: "Piles AA", quantite: "1 lot", par: "P" });
  assert.deepEqual([r.c.article.par, r.c.article.via], ["J", "muse"], "la personne vient de la clé, jamais du corps");
  const { id } = r.c.article;
  assert.equal((await famille("GET", "/api/drive")).c.articles[0].libelle, "Piles AA");
  await muse("POST", `drive/${encodeURIComponent(`l:${id}`)}/manuel`, {});
  assert.equal((await famille("PUT", `/api/liste/${id}`, { retire: true })).s, 200);
  assert.equal((await famille("GET", "/api/drive")).c.articles.length, 0);
  assert.equal((await muse("PUT", `liste/${id}`, { retire: false })).c.articles.length, 1);
  assert.equal((await famille("POST", "/api/liste", { libelle: "" })).s, 400);
});

test("lectures de l'assistant : champs choisis, rien de la vie du foyer", async () => {
  const textes = [];
  for (const c of ["menu", "choix", "stocks", "courses", "liste", "recettes?q=a", "signalements"]) { const r = await muse("GET", c); assert.equal(r.s, 200, c); textes.push(JSON.stringify(r.c)); }
  const ref = JSON.parse(textes[5]).recettes[0].ref;
  const fiche = await muse("GET", `recettes/${encodeURIComponent(ref)}`);
  assert.equal(fiche.c.recette.ref, ref);
  textes.push(JSON.stringify(fiche.c));
  for (const mot of ["gregoire", "grégoire", '"foyer"', '"agenda"', '"besoin"', '"convives"', '"preferences"']) assert.ok(!textes.join().toLowerCase().includes(mot), mot);
  assert.equal((await muse("GET", "recettes")).s, 400);
  assert.equal((await muse("GET", "donnees")).s, 404);
});

test("écritures de l'assistant : repas, case de courses, signalement repris par batch cooking", async () => {
  const p = exemple.periode_a_venir, r = p.repas.find((x) => !x.impose);
  const c = await muse("PUT", `choix/${r.id}`, { ref: r.options[0].ref, par: "P" });
  assert.deepEqual([c.s, c.c.choix.par, c.c.choix.via], [200, "J", "muse"]);
  const impose = p.repas.find((x) => x.impose);
  if (impose) assert.equal((await muse("PUT", `choix/${impose.id}`, { ref: r.options[0].ref })).s, 400);
  const ligne = exemple.periode_courante.courses.passages[0].sections[0].articles[0];
  assert.equal((await muse("PUT", `courses/${ligne.id}`, { coche: true })).s, 200);
  assert.equal((await famille("GET", `/api/courses/${exemple.periode_courante.id}`)).c.coches[ligne.id].par, "J");
  assert.equal((await muse("POST", "stocks", { article: "Beurre", constat: "vole" })).s, 400);
  const { signalement } = (await muse("POST", "stocks", { article: "Beurre", constat: "fini" })).c;
  const admin = { Authorization: `Bearer ${IMPORT}` };
  assert.equal((await demander(site, "GET", "/api/export/signalements", undefined, admin)).c.signalements[0].article, "Beurre");
  assert.equal((await demander(site, "PUT", `/api/export/signalements/${signalement.id}`, { traite: true }, admin)).s, 200);
  assert.equal((await muse("GET", "signalements")).c.signalements.length, 0);
  assert.equal((await demander(site, "GET", "/api/export/liste", undefined, admin)).s, 200);
  assert.equal((await demander(site, "GET", "/api/export/signalements", undefined, { "X-Auth-Personne": "J" })).s, 401);
});

test("prénoms masqués : accents et casse indifférents, aucun texte libre sans réglage", async () => {
  const { sansEnfant } = await import("../lib/machine.mjs");
  assert.equal(sansEnfant("Sans piment pour ZOÉ, zoe goûte. Zoéline non.", ["zoe"]), "Sans piment pour Z, Z goûte. Zoéline non.");
  assert.equal(sansEnfant("Note quelconque", []), null);
});

test("avis sur les menus via /api/muse : lecture, écriture, masquage prénom, retrait", async () => {
  const p = exemple.periode_courante;
  const r = p.repas.find((x) => x.plat?.ref || x.plat?.nom);
  assert.ok(r, "un repas avec plat doit exister dans l'exemple");
  // Mauvais verdict refusé
  assert.equal((await muse("PUT", `avis/${r.id}`, { verdict: "inconnu" })).s, 400);
  // Mauvais repas refusé
  assert.equal((await muse("PUT", "avis/repas-inexistant", { verdict: "bien" })).s, 404);
  // Écriture valide par J (personne issue de X-Par, commentaire masqué)
  const putJ = await muse("PUT", `avis/${r.id}`, { verdict: "coup_de_coeur", etiquettes: ["recette_modifiee"], commentaire: "Grégoire a adoré !" });
  assert.equal(putJ.s, 200);
  assert.equal(putJ.c.repas[r.id].avis.J.verdict, "coup_de_coeur");
  assert.equal(putJ.c.repas[r.id].avis.J.via, "muse");
  assert.equal(putJ.c.repas[r.id].avis.J.commentaire, "G a adoré !");
  // Écriture par P sur le même repas : n'écrase pas J
  const putP = await muse("PUT", `avis/${r.id}`, { verdict: "bof", etiquettes: ["fade"] }, { "X-Par": "P" });
  assert.equal(putP.s, 200);
  assert.equal(putP.c.repas[r.id].avis.J.verdict, "coup_de_coeur");
  assert.equal(putP.c.repas[r.id].avis.P.verdict, "bof");
  // Lecture courante et lecture par période
  const get = await muse("GET", `avis?periode=${encodeURIComponent(p.id)}`);
  assert.equal(get.s, 200);
  assert.equal(get.c.verdicts.pas_realise, "Pas réalisé");
  assert.equal(get.c.repas[r.id].avis.J.commentaire, "G a adoré !");
  // Retrait par P : retire uniquement P, garde J
  const delP = await muse("POST", `avis/${r.id}/retirer`, {}, { "X-Par": "P" });
  assert.equal(delP.s, 200);
  assert.equal(delP.c.repas[r.id].avis.P, undefined);
  assert.equal(delP.c.repas[r.id].avis.J.verdict, "coup_de_coeur");
  // Retrait par J : supprime l'entrée vide
  const delJ = await muse("POST", `avis/${r.id}/retirer`, {});
  assert.equal(delJ.s, 200);
  assert.equal(delJ.c.repas[r.id], undefined);
});
