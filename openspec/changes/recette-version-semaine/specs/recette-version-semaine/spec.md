# Delta de spécification

## Purpose

Montrer, dans la recette ouverte depuis le menu de la semaine, les ingrédients réellement utilisés.

## ADDED Requirements

### Requirement: Remplacements structurés d'un plat
`periode_courante.repas[].plat.remplacements` SHALL être une liste de `{ de, par, qte?, note? }` en texte, avec `de`
ou `par` non nul. Une forme invalide SHALL être refusée à l'envoi ; un `de` absent des ingrédients de la fiche SHALL
produire un avertissement.

#### Scenario: Forme invalide
- **WHEN** un envoi porte `remplacements: [{ "de": null, "par": null }]`
- **THEN** l'envoi est refusé avec une erreur sur ce repas

### Requirement: Version de cette semaine
La recette ouverte depuis un repas numéroté de la période courante SHALL afficher un encadré « Version de cette
semaine » listant chaque remplacement (origine barrée et remplaçant), retrait et ajout. Ouverte sans numéro, elle
SHALL rester la fiche d'origine.

#### Scenario: Reste du lendemain
- **WHEN** le midi du lendemain porte le même numéro et la même fiche que le dîner adapté
- **THEN** la recette ouverte depuis ce midi montre les remplacements du dîner

#### Scenario: Ligne d'ingrédient barrée
- **WHEN** une seule ligne de la liste d'ingrédients cite l'ingrédient remplacé
- **THEN** cette ligne est barrée et le remplaçant écrit à côté ; si plusieurs lignes le citent, aucune n'est barrée
