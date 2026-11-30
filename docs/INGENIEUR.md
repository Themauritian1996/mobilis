# Reprise du projet par un ingénieur logiciel

## Où est l'information
| Besoin | Source |
| --- | --- |
| Règles du projet | `RULES.md` |
| Tâches, critères, contrats, agent utilisé | `prd.json` |
| Journal des tours de la boucle | `PROGRESS.md` |
| Changements exacts | historique Git et pull requests (`git log --oneline --decorate --graph`) |
| Vérifications | `scripts/verify.sh` (ou `scripts/verify-project.sh`), CI dans `.github/workflows/ci.yml` |
| Fonctionnement des agents | `docs/PILOTE.md`, `scripts/ralph.sh` |

Les journaux détaillés (`.ralph/logs/`) restent sur le PC et ne sont pas envoyés sur GitHub.
`PROGRESS.md` est écrit par la boucle ; le travail manuel n'y apparaît que si on l'y ajoute. L'historique Git fait foi.

## Travailler en parallèle des agents
1. `git clone` du dépôt (accès : le propriétaire vous invite comme collaborateur).
2. Créez votre branche à partir de `main` : `git switch -c human/votre-nom/sujet`. Ralph refuse de tourner sur ces branches.
3. Commits ciblés, puis pull request vers `main`. Ajoutez au besoin une ligne à `PROGRESS.md`.
4. Avant la fusion : `git fetch origin`, `git merge origin/main`, relancez les vérifications.
5. Aucun push forcé. En cas de conflit dans `prd.json`, conservez les statuts des deux côtés.

## Limites à connaître
- Une tâche marquée `passes: true` signifie que les vérifications existantes ont réussi, pas que chaque critère a été prouvé. « NON VÉRIFIÉE » signale une tâche acceptée sans vérification.
- La protection de `main` dépend du forfait et de la visibilité du dépôt : vérifiez les réglages GitHub avant de la tenir pour acquise.

## Avant une mise en marché (liste non exhaustive)
- [ ] Revue de sécurité humaine : authentification, autorisations, données, secrets, dépendances.
- [ ] Licences des dépendances, images, polices et contenus compatibles avec un usage commercial.
- [ ] Renseignements personnels : obligations applicables (au Québec, la Loi 25), politique de confidentialité, hébergement des données.
- [ ] Contenu de santé : cadre réglementaire à valider par une personne compétente avant tout usage clinique.
- [ ] Sauvegardes, surveillance des erreurs et procédure de retour en arrière testée.
- [ ] Conditions d'utilisation des services et des modèles utilisés.
