# Recette « version de cette semaine »

## Pourquoi

Jérôme, 2026-12-01 : « Les recettes […] ont eu beaucoup de remplacements. J'ai du mal à suivre les recettes car trop
de choses ont été modifiées. » En S49, 7 repas sur 11 changent 3 à 6 ingrédients. Ces remplacements n'existaient que
dans `plat.note`, en prose (« Fourme d'Ambert au lieu de gorgonzola, 400 g carottes râpées au lieu de potiron… »).
La recette ouverte en mode cuisine montrait la fiche d'origine : il fallait refaire le remplacement de tête.

## Quoi

- Nouveau champ `plat.remplacements` (période courante) : `[{ de, par, qte?, note? }]`. `de` = item de la fiche ;
  `par: null` = retiré ; `de: null` = ajout.
- La recette ouverte depuis un repas de la semaine affiche un encadré « Version de cette semaine » et, dans la liste
  des ingrédients, barre l'ingrédient d'origine et écrit le remplaçant à côté (au mieux : une seule ligne citée).
- Le menu montre une ligne courte « Recette adaptée : gorgonzola → Fourme d'Ambert · … ».
- Contrat : forme bloquante, `de` inconnu de la fiche en avertissement.
- Côté batch cooking (hors dépôt) : `publier_site.py` et `verifier_courses.py` refusent un `de` hors fiche ; skill §8, Q8.

## Hors périmètre

- Variantes complètes d'une même recette (« si le Drive passe ») : la version prévue est encodée, l'autre reste en note.
- Réécriture des étapes : l'encadré rappelle de lire les étapes avec les remplacements.
