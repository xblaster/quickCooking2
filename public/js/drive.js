// Page Courses : liste libre et bouton « Drive » de chaque ligne. Fonctions de rendu pures (navigateur et tests Node).
// Tous les textes viennent de la famille, d'un assistant ou du site du Drive : toujours échappés.
import { esc } from "./outils.js";

const trait = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONES = {
  plus: trait('<path d="M12 5v14M5 12h14"/>'),
  horloge: trait('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>'),
  roue: trait('<path d="M21 12a9 9 0 1 1-6.2-8.6"/>'),
  ok: trait('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  alerte: trait('<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5v.01"/>'),
  liste: trait('<path d="M9 6h11M9 12h11M9 18h11M4.5 6v.01M4.5 12v.01M4.5 18v.01"/>'),
};
const euros = (n) => (Number.isFinite(n) ? `${n.toFixed(2).replace(".", ",")} €` : "");
const EN_COURS = { chercher: "Recherche…", ajouter: "Ajout…", retirer: "Retrait…" };

/** Libellé, icône et teinte d'une demande. */
export function apparence(x) {
  if (!x) return { texte: "Drive", icone: "plus", classe: "" };
  switch (x.etat) {
    case "attente": return { texte: "En file", icone: "horloge", classe: "file" };
    case "retrait_attente": return { texte: "Retrait en file", icone: "horloge", classe: "file" };
    case "en_cours": return { texte: EN_COURS[x.travail] ?? "En cours…", icone: "roue", classe: "travail" };
    case "a_choisir": return { texte: "Choisir", icone: "liste", classe: "choix" };
    case "ajoute": return { texte: "Au panier", icone: "ok", classe: "fait" };
    case "introuvable": return { texte: "Pas trouvé", icone: "alerte", classe: "souci" };
    case "incertain": return { texte: "À vérifier", icone: "alerte", classe: "souci" };
    default: return { texte: "Échec", icone: "alerte", classe: "souci" };
  }
}

/** Le robot a du travail : la page se rafraîchit plus souvent. */
export const enMouvement = (d) => !!d && d.robot.etat === "connecte" && Object.values(d.demandes).some((x) => ["attente", "en_cours", "retrait_attente"].includes(x.etat));

export function boutonDrive({ demande, cle, libelle, ouvert }) {
  const a = apparence(demande);
  const action = demande ? `data-action="drive-detail" aria-expanded="${ouvert}"` : `data-action="drive-demander"`;
  return `<button type="button" class="btn-drive ${a.classe}" ${action} data-cle="${esc(cle)}" data-f="drive-${esc(cle)}">${ICONES[a.icone]}<span>${a.texte}</span><span class="visuellement-cache"> : ${esc(libelle)}</span></button>`;
}

const bouton = (action, cle, texte, plus = "") => `<button type="button" class="bouton secondaire" data-action="${action}" data-cle="${esc(cle)}" ${plus}>${texte}</button>`;

function autresMots(cle, x, brouillons) {
  const b = `mots-${cle}`;
  return `<form class="mots-drive" data-action="drive-rechercher" data-cle="${esc(cle)}"><label>Chercher avec d'autres mots
    <input type="text" name="mots" maxlength="80" autocomplete="off" value="${esc(brouillons[b] ?? x.recherche)}" data-brouillon="${esc(b)}" data-f="${esc(b)}"></label><button type="submit" class="bouton secondaire">Chercher</button></form>`;
}

/** Détail déplié sous la ligne : choisir le produit, comprendre un échec, annuler. */
export function panneauDrive({ demande: x, cle, ouvert, brouillons = {} }) {
  if (!x || !ouvert) return "";
  const produit = x.produit ? `${x.nombre} × ${esc(x.produit.nom)}${x.produit.prix ? `, ${euros(x.produit.prix)} l'unité` : ""}` : "";
  const raison = x.raison ? `<p>${esc(x.raison)}</p>` : "";
  const manuel = bouton("drive-manuel", cle, "Je l'ai mis moi-même");
  let corps = "";
  if (x.etat === "a_choisir") {
    const n = Number(brouillons[`nombre-${cle}`] ?? x.nombre);
    corps = `<p>Quel produit prendre ? Il sera retenu pour les prochaines fois.</p>
      <label class="nombre-drive">Nombre <select data-f="nombre-${esc(cle)}" data-brouillon="nombre-${esc(cle)}">${Array.from({ length: 12 }, (_, i) => `<option ${i + 1 === n ? "selected" : ""}>${i + 1}</option>`).join("")}</select></label>
      <ul class="produits-drive">${x.propositions.map((p) => `<li><span><b>${esc(p.nom)}</b><br><span class="discret">${[euros(p.prix), esc(p.taille ?? ""), esc(p.prix_unite ?? "")].filter(Boolean).join(" · ")}</span></span>
        <button type="button" class="bouton" data-action="drive-choisir" data-cle="${esc(cle)}" data-produit="${esc(p.id)}">Prendre<span class="visuellement-cache"> ${esc(p.nom)}</span></button></li>`).join("")}</ul>
      <div class="actions">${bouton("drive-annuler", cle, "Ne pas commander")}${manuel}</div>${autresMots(cle, x, brouillons)}`;
  } else if (x.etat === "attente") {
    corps = `<p>${produit ? `Va être ajouté : ${produit}.` : `Va être cherché : « ${esc(x.recherche)} ».`}</p><div class="actions">${bouton("drive-annuler", cle, "Annuler la demande")}${manuel}</div>${autresMots(cle, x, brouillons)}`;
  } else if (x.etat === "en_cours") corps = `<p>Le robot s'en occupe${produit ? ` : ${produit}` : ""}.</p>`;
  else if (x.etat === "retrait_attente") corps = `<p>Va être retiré du panier : ${produit}.</p>`;
  else if (x.etat === "ajoute") {
    const quoi = x.manuel ? "Mis au panier par la famille." : x.deja ? `Déjà au panier : ${produit}. Rien n'a été ajouté.` : `Au panier : ${produit}.`;
    corps = `<p>${quoi}</p>${raison}<div class="actions">${x.manuel || x.deja ? bouton("drive-annuler", cle, "Oublier cette demande") : bouton("drive-annuler", cle, "Retirer du panier", 'data-dit="Retrait demandé"')}</div>`;
  } else if (x.etat === "incertain") {
    corps = `${raison}<p>Regarde le panier sur le site du Drive avant de recommencer : l'article y est peut-être déjà.</p><div class="actions">${bouton("drive-manuel", cle, "Il y est")}${bouton("drive-annuler", cle, "Il n'y est pas")}</div>`;
  } else {
    corps = `<p>${x.etat === "introuvable" ? `Rien de disponible pour « ${esc(x.recherche)} ».` : "Le Drive n'a pas pris l'article."}</p>${raison}<div class="actions">${x.etat === "echec" ? bouton("drive-redemander", cle, "Réessayer") : ""}${bouton("drive-annuler", cle, "Laisser tomber")}${manuel}</div>${autresMots(cle, x, brouillons)}`;
  }
  return `<div class="detail-drive">${corps}</div>`;
}

const pluriel = (n, un, des) => `${n} ${n > 1 ? des : un}`;

/** Bandeau : où en est le Drive, et s'il avance. Muet tant que personne ne s'en sert. */
export function blocDrive({ robot, demandes }) {
  const l = Object.values(demandes);
  if (!l.length) return "";
  const n = (...etats) => l.filter((x) => etats.includes(x.etat)).length;
  const attente = n("attente", "en_cours", "retrait_attente");
  const compte = [
    n("a_choisir") && `${n("a_choisir")} à choisir`, attente && `${attente} en route`, n("ajoute") && `${n("ajoute")} au panier`,
    n("introuvable", "echec", "incertain") && pluriel(n("introuvable", "echec", "incertain"), "souci", "soucis"),
  ].filter(Boolean).join(", ");
  const panier = robot.etat === "connecte" && robot.panier ? ` Panier Leclerc : ${pluriel(robot.panier.articles, "article", "articles")}, ${euros(robot.panier.total)}.` : "";
  const pause = { absent: "Le robot du Drive est arrêté.", bloque: "Le Drive demande une vérification humaine.", deconnecte: "Le robot n'est plus connecté au compte Leclerc.", erreur: "Le Drive ne répond pas pour l'instant." }[robot.etat];
  const suite = pause && attente ? ` ${pause} Les demandes sont gardées et partiront quand il reprendra.` : "";
  return `<div class="etat-drive ${suite ? "pause" : ""}" role="status"><p><b>Drive :</b> ${compte}.${panier}${suite}${n("ajoute") && !suite ? " Le créneau et le paiement restent à faire sur le site." : ""}</p></div>`;
}

/** Liste libre : ce qui manque en plus du menu. */
export function sectionListe({ articles, demandes }, { ouvert = null, brouillons = {}, nomDe = (c) => c } = {}) {
  const ligne = (a) => {
    const cle = `l:${a.id}`;
    const d = { demande: demandes[cle], cle, libelle: a.libelle, ouvert: ouvert === cle, brouillons };
    const qui = a.par ? ` <span class="coche-par" title="Ajouté par ${esc(nomDe(a.par))}${a.via === "muse" ? ", avec Muse" : ""}">${esc(a.par)}</span>` : "";
    return `<li class="ligne-drive"><label class="case"><input type="checkbox" data-action="liste-cocher" data-id="${esc(a.id)}" data-f="case-${esc(a.id)}" ${a.coche ? "checked" : ""}><span>${a.quantite ? `<span class="qte">${esc(a.quantite)}</span> ` : ""}<b>${esc(a.libelle)}</b>${qui}${a.note ? `<br><span class="discret">${esc(a.note)}</span>` : ""}</span></label>
      ${boutonDrive(d)}${panneauDrive(d)}<button type="button" class="lien retirer-liste" data-action="liste-retirer" data-id="${esc(a.id)}">Retirer de la liste<span class="visuellement-cache"> : ${esc(a.libelle)}</span></button></li>`;
  };
  return `<section class="courses-bloc" aria-labelledby="t-liste"><h2 id="t-liste">En plus du menu</h2>
    <form class="ajout-liste" data-action="liste-ajouter"><label>Article <input type="text" id="liste-libelle" name="libelle" maxlength="80" autocomplete="off" value="${esc(brouillons.libelle ?? "")}" data-brouillon="libelle" data-f="libelle"></label>
      <label class="court">Quantité <input type="text" name="quantite" maxlength="40" autocomplete="off" value="${esc(brouillons.quantite ?? "")}" data-brouillon="quantite" data-f="quantite"></label><button type="submit" class="bouton">Ajouter</button></form>
    ${articles.length ? `<ul class="liste-cases">${articles.map(ligne).join("")}</ul>` : ""}</section>`;
}
