---
name: qa-guard
description: Audite accessibilité WCAG, cibles tactiles, sécurité et régressions. À utiliser avant d'ouvrir, d'approuver ou de fusionner une pull request vers main. N'effectue jamais la fusion.
---
# QA Guard
Audit en lecture seule, de préférence dans une session neuve ou par un autre agent/modèle que celui qui a codé (revue croisée : Antigravity `gemini-4-neon-high` et Claude `opus`/`sonnet` sont tous deux qualifiés comme vérificateurs de code).
1. Examine `git diff origin/main...HEAD --stat`, puis le diff des fichiers pertinents.
2. Lance lint, build et tests du projet.
3. Accessibilité (si interface) : cibles >= 44 x 44 px (règle du projet, plus stricte que le minimum WCAG 2.2 AA de 24 px), contraste du texte >= 4,5:1 (3:1 pour grand texte), clavier, focus visible, libellés, textes alternatifs.
4. Sécurité : aucun secret ni fichier .env, validation des entrées, autorisations côté serveur, nouvelles dépendances justifiées.
5. Régression : respect des contrats, tests non retirés ni affaiblis, aucun fichier hors tâche.
6. Rends un verdict : PASS ou BLOCK, avec fichier, ligne et correction pour chaque problème, plus la liste de ce qui n'a PAS pu être vérifié. Un build ou test en échec = BLOCK.
