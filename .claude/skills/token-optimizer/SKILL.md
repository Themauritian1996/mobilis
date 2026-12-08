---
name: token-optimizer
description: Réduit la consommation de jetons avec lectures ciblées, sorties concises et modèle minimal suffisant. À utiliser au début de toute tâche de code ou d'exploration du dépôt.
---
# Token Optimizer
1. Cherche avant de lire (`git ls-files`, `git grep -n`), puis lis seulement les sections utiles. Lis un fichier en entier s'il est petit ou si la justesse l'exige.
2. Ignore node_modules, dist, build, les lockfiles et les binaires, sauf besoin précis.
3. Pour les diffs : `--stat` d'abord. Pour les journaux : l'erreur et son contexte.
4. Réponses courtes : fait, vérifié, bloqué.
5. Modèle : suis `routingPolicy` dans prd.json (par défaut : `low` = `agy` `gemini-4-hydrogen-medium`, `medium` = `agy` `gemini-4-neon-medium` en roulement avec `claude` `sonnet`, `high` = `agy` `gemini-4-neon-high` en roulement avec `claude` `opus`). Après 2 échecs, monte d'un niveau.
6. Ne sacrifie jamais les tests, la sécurité ou la lecture d'un contrat pour économiser des jetons.
