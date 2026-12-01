# Tasks

## 1. Site

- [x] 1.1 `public/js/adaptations.js` (fonctions pures) et branchement dans `ouvrirFiche` et le menu ; styles noir et blanc
- [x] 1.2 Contrat (`lib/contrat.mjs`, schéma) et tests `test/adaptations.test.mjs` ; `npm test` vert
- [x] 1.3 `docs/donnees-entree-batch-cooking.md`

## 2. Batch cooking

- [x] 2.1 `verifier_courses.py` (dispense et `controle_remplacements`), `publier_site.py` (refus avant envoi)
- [x] 2.2 Skill `batch-cooking-famille` §8 et checklist Q8
- [x] 2.3 S49 convertie (`06_Site/periode_courante.json`) ; 27 lignes marquées sur 29 à l'essai

## 3. Livraison

- [x] 3.1 Image `xblaster/quick-cooking:20261201-d013ae5` construite, testée en conteneur local (Edge sans fenêtre : 3 recettes, lignes barrées en liste et en tableau, fiche d origine sans numéro), poussée
- [x] 3.2 Tag dans `deploy/k8s/deployment.yaml` et l'IaC du repo infra, `--dry-run=server`, déploiement
- [x] 3.3 Déployé le 2026-12-01 (`20261201-d013ae5` puis `20261201-1f90214` : rappel avant les étapes, noms visibles, « Déroulé » dans la partie cuisine), S49 envoyée (10 repas adaptés relus dans le PVC) ; rendu en production non relu (auth par passkey)
