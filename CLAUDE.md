Lis et respecte `RULES.md` avant toute action.

Si la personne te demande de créer ou de modifier quelque chose, suis `docs/PILOTE.md` (pilote automatique). Ne l'applique pas si ta consigne commence par « Boucle Ralph » ou si tu es un worker Orca (consigne avec Task et Dispatch IDs).

Antigravity Pro (avec Gemini 4 Neon) et Claude sont tout aussi performants pour la distribution de tâches, la vérification/relecture de code (`qa-guard`) et l'implémentation.

Deux façons de faire le travail :
- **Travail parallélisable** (plusieurs parties indépendantes) : mode coordinateur avec des workers Orca, comme décrit dans `~/.claude/CLAUDE.md` / `~/.gemini/GEMINI.md` et `/orca-auto`. Routage & roulement : simple → `antigravity` (`gemini-4-hydrogen-medium` ou `gemini-4-neon-low`), moyen → `antigravity` (`gemini-4-neon-medium`) en roulement avec `claude` (`sonnet`), complexe → `antigravity` (`gemini-4-neon-high`), `claude` (`opus`) ou toi-même. Vérification de code `qa-guard` en revue croisée.
- **File de tâches séquentielle ou parallèle dans `prd.json`** : boucle Ralph (`.\RALPH.cmd`), qui applique la `routingPolicy` du fichier et le roulement en parallèle (`parallelRotation` / `--rotate`).

Dans les deux cas : vérification par `scripts/verify.sh`, une ligne par tâche dans `PROGRESS.md`, une pull request par branche, et aucune fusion dans `main` sans l'accord clair de la personne.
