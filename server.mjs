// Serveur HTTP de Quick Cooking : fichiers statiques de public/ + API JSON. Aucune dépendance.
import { createHash, timingSafeEqual } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { avertissementsExport, ETIQUETTES, ID_RE, refsIntrouvables, SECTIONS, validerAvis, validerExport, validerMajPeriode, validerMajRepas, VERDICTS } from "./lib/contrat.mjs";
import { indexRecettes, resteVeille } from "./public/js/regles.js";
import { changerStatut, identifier, lister, MODE, peutUtiliser, renommer, STATUTS } from "./lib/appareils.mjs";
import { creerCourses } from "./lib/courses.mjs";
import { creerMachine, traiterSignalement } from "./lib/machine.mjs";
import { DATA_DIR, ecrireExport, lireAvis, lireChoix, lireCourses, lireExport, lireSignalements, modifierAvis, modifierChoix, modifierCourses, modifierExport, modifierSignalements } from "./lib/stockage.mjs";

const argPort = process.argv.indexOf("--port");
const PORT = Number(argPort > 0 ? process.argv[argPort + 1] : process.env.PORT || 80);
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
// Jeton d'administration : dépôt de l'export, lectures de « batch cooking » et autorisation des appareils.
const IMPORT_TOKEN = process.env.IMPORT_TOKEN || "";
// Origine du site : les écritures venues d'un autre site du domaine (cookie d'auth partagé) sont refusées.
const SITE_ORIGIN = (process.env.SITE_ORIGIN || "https://quick-cooking.lo2k.net").replace(/\/+$/, "");
const LIMITE_EXPORT = 20 * 1024 * 1024;
const LIMITE_CHOIX = 16 * 1024;
// Port machine : robot du Drive (ROBOT_TOKEN) et passerelle api.lo2k.net (API_TOKEN). Il ne lit JAMAIS X-Auth-*, et
// IMPORT_TOKEN n'y ouvre rien. Sans jeton, le port reste fermé.
const PORT_MACHINE = Number(process.env.PORT_MACHINE || 8081);
const ROBOT_TOKEN = process.env.ROBOT_TOKEN || "";
const API_TOKEN = process.env.API_TOKEN || "";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
};

const egal = (a, b) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

function envoyer(res, statut, corps, entetes = {}) {
  res.writeHead(statut, {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    ...entetes,
  });
  res.end(corps);
}

const json = (res, statut, objet, entetes = {}) =>
  envoyer(res, statut, JSON.stringify(objet), { "Content-Type": TYPES[".json"], "Cache-Control": "no-store", ...entetes });

// ---------- Identité : posée par ingress-nginx après la décision d'auth.lo2k.net ----------
// X-Auth-Personne (code de la personne) et X-Auth-Admin sont remplacés par nginx à chaque requête.
// Ils ne sont fiables que parce que la NetworkPolicy n'admet que ingress-nginx : ne JAMAIS les lire sur les
// routes machine (/api/export*), exemptées de la décision d'auth, où un client peut les forger.
const PERSONNE_RE = /^[A-Z][A-Za-z0-9]{0,7}$/;
function identite(req) {
  const personne = req.headers["x-auth-personne"];
  if (typeof personne !== "string" || !PERSONNE_RE.test(personne)) return null;
  return { personne, admin: req.headers["x-auth-admin"] === "1" };
}

// Écritures : JSON exigé (ferme la porte aux formulaires d'autres sites).
const corpsJson = (req) => req.method === "GET" || /^application\/json\b/i.test(req.headers["content-type"] || "");
const reponseAvis = (a) => ({ ...a, verdicts: Object.fromEntries(VERDICTS), etiquettes: Object.fromEntries(ETIQUETTES) });

function lireCorps(req, limite) {
  return new Promise((resolve, reject) => {
    let taille = 0;
    const morceaux = [];
    req.on("data", (m) => {
      taille += m.length;
      if (taille > limite) {
        reject(Object.assign(new Error("Corps trop volumineux"), { statut: 413 }));
        req.destroy();
      } else morceaux.push(m);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(morceaux).toString("utf8") || "null"));
      } catch {
        reject(Object.assign(new Error("JSON invalide"), { statut: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function estAdmin(req) {
  const [type, jeton] = (req.headers.authorization || "").split(" ");
  return Boolean(IMPORT_TOKEN) && type === "Bearer" && Boolean(jeton) && egal(jeton, IMPORT_TOKEN);
}

/** Écrit le choix d'un repas de la période à venir. `marque` : { appareil, via? }, qui a écrit. Renvoie { statut, corps }. */
async function ecrireRepas(p, donnees, repasId, corps, marque) {
  const def = p.repas.find((r) => r.id === repasId);
  if (!def) return { statut: 404, corps: { erreur: "Repas inconnu." } };
  if (p.statut === "close") return { statut: 409, corps: { erreur: "Les choix sont clos pour cette période." } };
  const index = indexRecettes(donnees.recettes);
  let erreur = null;
  const choix = await modifierChoix(p, donnees.genere_le, (c) => {
    const ctx = { periode: p, plats: c.repas, index, foyer: donnees.foyer, preferences: donnees.preferences };
    // Reste du dîner de la veille : la recette est celle de la veille, calculée ici.
    if (corps?.origine === "reste" && corps.ref !== null) {
      const rv = resteVeille(def, ctx);
      if (!rv?.possible) return (erreur = rv?.raison ?? "Ce midi ne peut pas reprendre le dîner de la veille."), false;
      Object.assign(corps, { ref: rv.ref, de: rv.de });
    }
    const v = validerMajRepas(corps, def, new Set(index.keys()));
    if (v.erreur) return (erreur = v.erreur), false;
    // Écrit par une machine (jeton) : aucun appareil, marque « via » ; une écriture du site remplace l'entrée entière.
    c.repas[def.id] = { ...v.valeur, ...marque, le: new Date().toISOString() };
    c.export_genere_le = donnees.genere_le;
    suivreRestes(c, ctx);
  });
  return erreur ? { statut: 400, corps: { erreur } } : { statut: 200, corps: choix };
}

/** Les midis « reste de la veille » suivent le dîner de la veille ; s'il n'est plus possible, le choix est annulé. */
function suivreRestes(c, ctx) {
  for (const r of ctx.periode.repas) {
    const actuel = c.repas[r.id];
    if (actuel?.origine !== "reste") continue;
    const rv = resteVeille(r, ctx);
    if (rv?.possible) Object.assign(actuel, { ref: rv.ref, de: rv.de });
    else {
      Object.assign(actuel, { ref: null, origine: null });
      delete actuel.de;
    }
  }
}

/** Lignes de courses de la période courante, par identifiant. */
function lignesCourses(periode) {
  const c = periode?.courses;
  const l = c ? [...(c.a_verifier || []), ...(c.passages || []).flatMap((x) => x.sections.flatMap((s) => s.articles))] : [];
  return new Map(l.map((a) => [a.id, a]));
}

const courses = creerCourses({ lignes: async () => {
  const p = (await lireExport()).donnees.periode_courante;
  return { periode: p?.id ?? null, lignes: lignesCourses(p) };
} });

let gzipCache = { texte: null, gz: null, etag: null };
async function servirDonnees(req, res) {
  const exp = await lireExport();
  if (gzipCache.texte !== exp.texte) {
    gzipCache = {
      texte: exp.texte,
      gz: gzipSync(exp.texte),
      etag: `"${createHash("sha1").update(exp.texte).digest("hex").slice(0, 16)}"`,
    };
  }
  const entetes = { "Content-Type": TYPES[".json"], "Cache-Control": "no-cache", ETag: gzipCache.etag, Vary: "Accept-Encoding" };
  if (req.headers["if-none-match"] === gzipCache.etag) return envoyer(res, 304, "", entetes);
  if (/\bgzip\b/.test(req.headers["accept-encoding"] || "")) return envoyer(res, 200, gzipCache.gz, { ...entetes, "Content-Encoding": "gzip" });
  return envoyer(res, 200, exp.texte, entetes);
}

async function periodeAVenir(id) {
  const exp = await lireExport();
  const p = exp.donnees.periode_a_venir;
  return p && p.id === id ? { p, exp } : null;
}

async function api(req, res, url) {
  let m = url.pathname.match(/^\/api\/(.+)$/)[1].split("/").map(decodeURIComponent);
  // « Batch cooking » : alias des routes du site sous le préfixe exempté de la décision d'auth (/api/export).
  // Lecture des choix et des avis, plus l'écriture d'UN repas (corriger ou vider une case) :
  // PUT /api/export/choix/<période>/repas/<repasId>. Le jeton seul compte : les en-têtes X-Auth-* ne sont pas lus ici.
  let machine = false;
  if (m[0] === "export" && ["choix", "avis"].includes(m[1])) {
    const ecritureRepas = req.method === "PUT" && m[1] === "choix" && m.length === 5 && m[3] === "repas";
    if (req.method !== "GET" && !ecritureRepas) return json(res, 404, { erreur: "Route inconnue (lecture, ou PUT choix/<période>/repas/<id>)." });
    if (!IMPORT_TOKEN) return json(res, 403, { erreur: "Lecture désactivée : IMPORT_TOKEN non configuré." });
    if (!estAdmin(req)) return json(res, 401, { erreur: "Jeton invalide." });
    m = m.slice(1);
    machine = true;
  }

  // ---------- Envoi des données par « batch cooking » (jeton IMPORT_TOKEN) ----------
  if (m[0] === "export") {
    if (!IMPORT_TOKEN) return json(res, 403, { erreur: "Envoi désactivé : IMPORT_TOKEN non configuré." });
    if (!estAdmin(req)) return json(res, 401, { erreur: "Jeton invalide." });
    // Ce que la famille a ajouté ou signalé, à reprendre par « batch cooking »
    if (m.length === 2 && m[1] === "liste" && req.method === "GET") return json(res, 200, await courses.lire());
    if (m.length === 2 && m[1] === "signalements" && req.method === "GET") return json(res, 200, await lireSignalements());
    if (m.length === 3 && m[1] === "signalements" && req.method === "PUT") {
      const corps = await lireCorps(req, LIMITE_CHOIX);
      return json(res, 200, await modifierSignalements((x) => traiterSignalement(x, m[2], corps)));
    }
    const reponse = (e) => ({ ok: true, genere_le: e.genere_le, recettes: e.recettes.length, avertissements: avertissementsExport(e) });

    // Export complet
    if (m.length === 1 && req.method === "PUT") {
      const donnees = await lireCorps(req, LIMITE_EXPORT);
      const erreurs = validerExport(donnees);
      if (erreurs.length) return json(res, 400, { erreur: "Export invalide.", details: erreurs.slice(0, 50) });
      await ecrireExport(donnees);
      console.log(`export déposé : ${donnees.recettes.length} recettes, à venir = ${donnees.periode_a_venir?.id ?? "aucune"}`);
      return json(res, 200, { ...reponse(donnees), refs_introuvables: refsIntrouvables(donnees) });
    }

    // État de ce qui est en place
    if (m.length === 2 && m[1] === "etat" && req.method === "GET") {
      const exp = await lireExport();
      const e = exp.donnees;
      const a = e.periode_a_venir;
      const choix = a ? await lireChoix(a, e.genere_le) : null;
      return json(res, 200, {
        origine: exp.origine, genere_le: e.genere_le, sections_mises_a_jour: e.sections_mises_a_jour ?? {},
        recettes: e.recettes.length, articles_stock: e.stocks?.articles?.length ?? 0,
        periode_courante: e.periode_courante?.id ?? null, periode_a_venir: a?.id ?? null,
        choix: choix && { statut: choix.statut, choisis: Object.values(choix.repas).filter((r) => r.ref && r.origine !== "impose").length,
          a_choisir: a.repas.filter((r) => !r.impose).length, mis_a_jour: choix.mis_a_jour },
        avertissements: avertissementsExport(e),
      });
    }

    // Vérification à blanc : rien n'est écrit. ?section=stocks pour ne vérifier qu'une section.
    if (m.length === 2 && m[1] === "verifier" && req.method === "POST") {
      const section = url.searchParams.get("section");
      if (section && !SECTIONS.includes(section)) return json(res, 400, { erreur: `section : ${SECTIONS.join(", ")}.` });
      const corps = await lireCorps(req, LIMITE_EXPORT);
      const candidat = section ? { ...(await lireExport()).donnees, [section]: corps } : corps;
      const erreurs = validerExport(candidat);
      return json(res, 200, { valide: !erreurs.length, erreurs, avertissements: erreurs.length ? [] : avertissementsExport(candidat) });
    }

    // Une seule section (ex. les stocks après un inventaire, ou la période à venir)
    if (m.length === 2 && SECTIONS.includes(m[1]) && req.method === "PUT") {
      const corps = await lireCorps(req, LIMITE_EXPORT);
      const e = await modifierExport((copie) => {
        copie[m[1]] = corps;
        const erreurs = validerExport(copie);
        if (erreurs.length) throw Object.assign(new Error(`Section invalide : ${erreurs.slice(0, 10).join(" ")}`), { statut: 400 });
        copie.sections_mises_a_jour = { ...(copie.sections_mises_a_jour || {}), [m[1]]: new Date().toISOString() };
        return copie;
      });
      console.log(`section « ${m[1]} » mise à jour`);
      return json(res, 200, reponse(e));
    }
    return json(res, 404, { erreur: `Route inconnue. Sections : ${SECTIONS.join(", ")}.` });
  }

  // ---------- Administration des appareils (jeton IMPORT_TOKEN) ----------
  if (m[0] === "appareils") {
    if (!estAdmin(req)) return json(res, 401, { erreur: "Jeton d'administration requis." });
    if (m.length === 1 && req.method === "GET") return json(res, 200, { mode: MODE, appareils: await lister() });
    if (m.length === 2 && req.method === "PUT") {
      const corps = await lireCorps(req, LIMITE_CHOIX);
      if (!STATUTS.includes(corps?.statut)) return json(res, 400, { erreur: `statut : ${STATUTS.join(", ")}.` });
      const a = await changerStatut(m[1], corps.statut);
      return a ? json(res, 200, { id: m[1], ...a }) : json(res, 404, { erreur: "Appareil inconnu." });
    }
  }

  // ---------- Porte d'identité : tout le reste de l'API est réservé aux personnes autorisées par auth.lo2k.net ----------
  const qui = machine ? null : identite(req);
  if (!machine) {
    if (!qui) return json(res, 401, { erreur: "Connexion requise : passez par https://auth.lo2k.net." });
    if (!["GET", "HEAD"].includes(req.method)) {
      if (!corpsJson(req)) return json(res, 415, { erreur: "Content-Type: application/json attendu." });
      const origine = req.headers.origin;
      if (origine && origine !== SITE_ORIGIN) return json(res, 403, { erreur: "Origine refusée." });
    }
  }

  // Qui suis-je : lu dans les en-têtes, aucun cookie n'est émis ni lu ici.
  if (m[0] === "session" && m.length === 1 && req.method === "GET") return json(res, 200, { personne: qui.personne, admin: qui.admin });

  const appareil = await identifier(req);

  // ---------- Cet appareil : toujours accessible, pour savoir s'il est autorisé ----------
  if (m[0] === "appareil" && m.length === 1) {
    if (!appareil) return json(res, 400, { erreur: "En-tête X-Appareil manquant ou invalide." });
    if (req.method === "PUT") {
      const nom = (await lireCorps(req, LIMITE_CHOIX))?.nom;
      if (typeof nom !== "string" || nom.trim().length > 60) return json(res, 400, { erreur: "Nom : 60 caractères au plus." });
      Object.assign(appareil, await renommer(appareil.id, nom.trim() || null));
    }
    return json(res, 200, { id: appareil.id, nom: appareil.nom, statut: appareil.statut, mode: MODE, autorise: peutUtiliser(appareil) });
  }

  // « batch cooking » lit les choix et les avis par /api/export/… (jeton), sans clé d'appareil.
  if (!machine && !peutUtiliser(appareil))
    return json(res, 403, { erreur: "Cet appareil attend d'être autorisé.", appareil: appareil?.id ?? null });

  if (m[0] === "donnees" && m.length === 1 && req.method === "GET") return servirDonnees(req, res);

  // ---------- Cases cochées des courses (période courante, partagées) ----------
  if (m[0] === "courses" && m[1]) {
    const periode = (await lireExport()).donnees.periode_courante;
    if (!periode || periode.id !== m[1]) return json(res, 404, { erreur: "Période courante inconnue." });
    if (m.length === 2 && req.method === "GET") return json(res, 200, await lireCourses(periode.id));
    if (m.length === 2 && req.method === "DELETE") return json(res, 200, await modifierCourses(periode.id, (c) => (c.coches = {})));
    if (m.length === 3 && req.method === "PUT") {
      if (!lignesCourses(periode).has(m[2])) return json(res, 404, { erreur: "Ligne de courses inconnue." });
      const corps = await lireCorps(req, LIMITE_CHOIX);
      if (typeof corps?.coche !== "boolean") return json(res, 400, { erreur: "coche : true ou false." });
      const par = qui?.personne ?? null; // la personne vient de l'identité, jamais du corps
      return json(res, 200, await modifierCourses(periode.id, (c) => {
        if (corps.coche) c.coches[m[2]] = { par, appareil: appareil?.id ?? null, le: new Date().toISOString() };
        else delete c.coches[m[2]];
      }));
    }
  }

  // ---------- Liste libre et file d'attente du Drive (hors période, partagées) ----------
  if (["drive", "liste"].includes(m[0]) && !machine) {
    const corps = req.method === "GET" ? null : await lireCorps(req, LIMITE_CHOIX);
    const r = await courses.traiter(req.method, m, corps, { par: qui.personne });
    return json(res, r ? 200 : 404, r ?? { erreur: "Route inconnue." });
  }

  // ---------- Avis sur les plats de la période courante ----------
  if (m[0] === "avis") {
    const courante = (await lireExport()).donnees.periode_courante;
    if (req.method === "GET" && m.length <= 2) {
      const id = m[1] ?? courante?.id;
      if (!id || !ID_RE.test(id)) return json(res, 404, { erreur: "Période inconnue." });
      return json(res, 200, reponseAvis(await lireAvis(id)));
    }
    if (m.length === 3 && (req.method === "PUT" || req.method === "DELETE")) {
      const s = qui;
      if (!s) return json(res, 401, { erreur: "Connexion requise : passez par https://auth.lo2k.net pour donner un avis." });
      if (!courante || m[1] !== courante.id) return json(res, 409, { erreur: "Cette période n'est plus en cours : ses avis sont figés." });
      const r = courante.repas.find((x) => x.id === m[2]);
      if (!r || !(r.plat?.ref || r.plat?.nom)) return json(res, 404, { erreur: "Repas inconnu ou sans plat." });
      if (req.method === "DELETE")
        return json(res, 200, reponseAvis(await modifierAvis(courante.id, (a) => {
          if (!a.repas[r.id]?.avis?.[s.personne]) return false;
          delete a.repas[r.id].avis[s.personne];
          if (!Object.keys(a.repas[r.id].avis).length) delete a.repas[r.id];
        })));
      const v = validerAvis(await lireCorps(req, LIMITE_CHOIX));
      if (v.erreur) return json(res, 400, { erreur: v.erreur });
      return json(res, 200, reponseAvis(await modifierAvis(courante.id, (a) => {
        const entree = (a.repas[r.id] ??= { avis: {} });
        // Copiés à l'écriture : l'avis reste lisible quand la période a quitté l'export.
        Object.assign(entree, { numero: r.numero ?? null, plat: { ref: r.plat.ref ?? null, nom: r.plat.nom ?? null } });
        const maintenant = new Date().toISOString();
        entree.avis[s.personne] = { ...v.valeur, cree_le: entree.avis[s.personne]?.cree_le ?? maintenant, mis_a_jour: maintenant };
      })));
    }
  }

  // ---------- Choix de la période à venir, sans connaître son id ----------
  if (m[0] === "choix" && m.length === 1 && req.method === "GET") {
    const e = (await lireExport()).donnees;
    if (!e.periode_a_venir) return json(res, 404, { erreur: "Pas de période à venir." });
    return json(res, 200, await lireChoix(e.periode_a_venir, e.genere_le));
  }


  if (m[0] === "choix" && m[1]) {
    const trouve = await periodeAVenir(m[1]);
    if (!trouve) return json(res, 404, { erreur: "Période à venir inconnue." });
    const { p, exp } = trouve;
    const genereLe = exp.donnees.genere_le;

    if (m.length === 2 && req.method === "GET") return json(res, 200, await lireChoix(p, genereLe));

    if (m.length === 2 && req.method === "PUT") {
      const { valeur, erreur } = validerMajPeriode(await lireCorps(req, LIMITE_CHOIX));
      if (erreur) return json(res, 400, { erreur });
      if (p.statut === "close") return json(res, 409, { erreur: "Les choix sont clos pour cette période." });
      return json(res, 200, await modifierChoix(p, genereLe, (c) => Object.assign(c, valeur)));
    }

    if (m.length === 4 && m[2] === "repas" && req.method === "PUT") {
      const { statut, corps } = await ecrireRepas(p, exp.donnees, m[3], await lireCorps(req, LIMITE_CHOIX),
        { appareil: machine ? null : appareil?.id ?? null, ...(machine ? { via: "batch-cooking" } : {}) });
      return json(res, statut, corps);
    }
  }
  return json(res, 404, { erreur: "Route inconnue." });
}

// Version des fichiers statiques : JS et CSS sont servis sous /v/<version>/…, cachés longtemps.
// Cloudflare impose un cache navigateur de 2 h aux .js : une nouvelle version change donc d'URL.
let versionStatique = null;
async function version() {
  if (versionStatique) return versionStatique;
  const h = createHash("sha256");
  const fichiers = (await readdir(PUBLIC, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
  for (const f of fichiers.map((f) => path.join(f.parentPath ?? f.path, f.name)).sort()) h.update(f).update(await readFile(f));
  return (versionStatique = h.digest("hex").slice(0, 10));
}

async function statique(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") return envoyer(res, 405, "Méthode non autorisée");
  const v = await version();
  let chemin = url.pathname;
  let cache = "no-cache";
  const versionne = chemin.match(/^\/v\/([0-9a-f]{1,40})(\/.*)$/);
  if (versionne) {
    chemin = versionne[2];
    // Une ancienne version demandée reçoit le contenu actuel, sans cache.
    cache = versionne[1] === v ? "public, max-age=31536000, immutable" : "no-store";
  }
  if (chemin === "/" || chemin === "/index.html") {
    const html = (await readFile(path.join(PUBLIC, "index.html"), "utf8"))
      .replace('href="style.css"', `href="/v/${v}/style.css"`)
      .replace('src="js/app.js"', `src="/v/${v}/js/app.js"`);
    return envoyer(res, 200, req.method === "HEAD" ? "" : html, { "Content-Type": TYPES[".html"], "Cache-Control": "no-cache" });
  }
  const rel = decodeURIComponent(chemin).replace(/^\/+/, "");
  const fichier = path.resolve(PUBLIC, rel);
  if (!fichier.startsWith(PUBLIC + path.sep)) return envoyer(res, 404, "Introuvable");
  try {
    const contenu = await readFile(fichier);
    const type = TYPES[path.extname(fichier)] || "application/octet-stream";
    return envoyer(res, 200, req.method === "HEAD" ? "" : contenu, { "Content-Type": type, "Cache-Control": cache });
  } catch {
    return envoyer(res, 404, "Introuvable");
  }
}

const serveur = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://local");
  try {
    if (url.pathname === "/healthz") return envoyer(res, 200, "ok", { "Content-Type": "text/plain" });
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    return await statique(req, res, url);
  } catch (e) {
    if (!e.statut) console.error(e);
    if (!res.headersSent) json(res, e.statut || 500, { erreur: e.statut ? e.message : "Erreur interne." });
  }
});

serveur.listen(PORT, "0.0.0.0", async () => {
  const exp = await lireExport().catch((e) => ({ origine: `ERREUR ${e.message}` }));
  console.log(`Quick Cooking sur :${PORT} — données ${DATA_DIR} — export : ${exp.origine}` +
    ` — appareils : ${MODE} — identité : en-têtes X-Auth-* d'auth.lo2k.net${IMPORT_TOKEN ? " — administration active" : ""}`);
});

let machine = null;
if (ROBOT_TOKEN || API_TOKEN) {
  const traiter = creerMachine({ jetonRobot: ROBOT_TOKEN, jetonApi: API_TOKEN, courses, ecrireRepas });
  machine = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://local");
      if (url.pathname === "/healthz") return envoyer(res, 200, "ok", { "Content-Type": "text/plain" });
      const { statut, corps } = await traiter(req, url, () => lireCorps(req, LIMITE_CHOIX));
      return json(res, statut, corps);
    } catch (e) {
      if (!e.statut) console.error(e);
      if (!res.headersSent) json(res, e.statut || 500, { erreur: e.statut ? e.message : "Erreur interne." });
    }
  });
  machine.listen(PORT_MACHINE, "0.0.0.0", () => console.log(`Port machine :${PORT_MACHINE}${ROBOT_TOKEN ? " — robot du Drive" : ""}${API_TOKEN ? " — api.lo2k.net" : ""}`));
}

for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { machine?.close(); serveur.close(() => process.exit(0)); });
