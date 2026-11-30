Lis et respecte `RULES.md` avant toute action.

Si la personne te demande de créer ou de modifier quelque chose, suis `docs/PILOTE.md` (pilote automatique). Ne l'applique pas si ta consigne commence par « Boucle Ralph » ou si tu es un worker Orca (consigne avec Task et Dispatch IDs).

Deux façons de faire le travail :
- **Travail parallélisable** (plusieurs parties indépendantes) : mode coordinateur avec des workers Orca, comme décrit dans `~/.claude/CLAUDE.md` et la commande `/orca-auto`. Routage : simple → `antigravity` (`gemini-3.8-flash-medium`), moyen → `claude` (`sonnet`), complexe → toi ou `claude` (`opus`).
- **File de tâches séquentielle dans `prd.json`** : boucle Ralph (`.\RALPH.cmd`), qui applique la `routingPolicy` du fichier.

Dans les deux cas : vérification par `scripts/verify.sh`, une ligne par tâche dans `PROGRESS.md`, une pull request par branche, et aucune fusion dans `main` sans l'accord clair de la personne.
