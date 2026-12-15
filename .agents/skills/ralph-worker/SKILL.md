---
name: ralph-worker
description: Exécute UNE seule tâche atomique de prd.json, vérifie lint/build/tests, met à jour prd.json et PROGRESS.md, puis commit. À utiliser pour toute itération de la boucle Ralph ou quand on demande de faire la prochaine tâche.
---
# Ralph Worker
## Avant
1. `git branch --show-current` et `git status --short`. Arrête si tu es sur main, sur une branche humaine (autre que feat/** ou fix/**), ou s'il existe des changements que tu n'as pas faits.
2. Lis RULES.md, la tâche choisie, ses contrats et les dernières lignes de PROGRESS.md.
3. Prends la première tâche non terminée dont les dépendances sont terminées et dont le `track` correspond à la branche (feat/ui = ui, feat/logic = logic). S'il n'y en a pas, dis-le et arrête.
## Pendant
4. Modifie seulement les fichiers prévus. Si un autre fichier ou un contrat doit changer, marque la tâche bloquée et explique pourquoi.
5. Lance les vérifications définies par le projet (lint, build, tests). Maximum 3 tentatives de correction.
## Après
6. **Si la consigne vient de `scripts/ralph.sh`** : ne fais aucun commit et ne modifie ni prd.json ni PROGRESS.md. Résume et arrête ; le script vérifie et enregistre.
7. **Si on t'appelle à la main** : lance `bash scripts/verify.sh`. Code 0 seulement = tâche réussie ; code 2 = non vérifiée. Puis mets à jour ta tâche dans prd.json, ajoute une ligne à PROGRESS.md, ajoute les fichiers un par un et commit.
8. Une seule tâche, puis arrêt.
## Interdit
`git reset --hard`, `git push --force`, `git clean`, supprimer ou désactiver un test pour le faire passer, fusionner dans main, utiliser une clé API.
