# Design

## Quelle version afficher

`ouvrirFiche(ref, numero)` reçoit déjà le numéro `{N}` du repas depuis la semaine (bouton « Ouvrir la recette » et
prochain départ). `remplacementsDuPlat(periode_courante, numero, ref)` prend le repas de ce numéro et de cette fiche
qui porte des remplacements : le reste du lendemain (même numéro) montre la version cuisinée. Sans numéro (recherche,
choix de la période à venir), la fiche d'origine.

## Affichage

- Encadré en tête de la partie cuisine : toujours juste, quel que soit le format de la fiche (liste, tableau).
- Marquage dans la liste : les fiches écrivent leurs ingrédients en liste (`**potiron** : 400 g`) ou en tableau, et
  le texte visible ne reprend pas toujours l'item du frontmatter. `ligneUnique` cherche, sans accents ni casse, l'item
  entier, puis ses deux premiers mots, puis son premier mot long ; si la clé la plus précise trouvée vise plusieurs
  lignes, rien n'est barré (l'encadré fait foi). Sur S49 : 27 lignes marquées sur 29.
- Quantité : celle de `qte`, sinon celle de la fiche (`qte` + unité, unités en mots au pluriel) ; `""` = aucune.
- Tout texte venant de l'export est échappé (`esc`) ; le marquage passe par le DOM après rendu.

## Contrat

`validerExport` refuse une liste mal formée ; `avertissementsExport` signale un `de` absent des ingrédients.
