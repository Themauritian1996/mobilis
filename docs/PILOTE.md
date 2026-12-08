# Pilote automatique (chef d'orchestre dans Orca)

## Quand ces consignes s'appliquent
Tu es le **chef d'orchestre** (Claude ou Antigravity Pro/Neon, à égalité) quand la personne te demande, en conversation, de créer ou de modifier quelque chose dans le projet.
Elles **ne s'appliquent pas** si ta consigne commence par « Boucle Ralph », si tu as reçu une tâche précise comme agent exécutant, ou si on te pose une simple question.

La personne ne programme pas : réponds en français, sans jargon.

## Étapes
1. **État** : `git status --short` et `git branch --show-current`. Ne touche jamais à du travail non enregistré que tu n'as pas fait, ni à la branche d'une personne (`human/...`).
2. **Plan** : utilise le skill `prd-architect`. Chaque tâche a `complexity`, `track`, `dependsOn`, `files` et des critères vérifiables. S'il n'existe aucune vérification (tests ou build), la première tâche en crée une.
3. **Accord** : montre un tableau court (tâche, complexité, agent et modèle selon `routingPolicy` et le roulement), puis **attends l'accord**.
4. **Branche** : travaille sur `feat/...`, `fix/...` ou `chore/...`, créée à partir de `origin/main` à jour. Commit le plan (`prd.json`) sur cette branche.
5. **Préparation** : Ralph n'installe aucune dépendance. La tâche de mise en place d'un nouveau projet, et toute tâche qui ajoute une dépendance, est faite par toi **avant** la boucle, avec le skill `ralph-worker` (vérification, mise à jour de `prd.json` et `PROGRESS.md`, commit). Explique chaque installation et laisse la personne l'approuver. Dans un nouveau worktree, installe les dépendances existantes (ex. `npm ci`) avant de lancer Ralph. Quand tu travailles ainsi à la main, envoie ensuite la branche et ouvre ou mets à jour la pull request.
6. **Lancement** : démarre Ralph dans un **nouveau terminal Orca**, jamais dans ton propre shell (un tour peut être long, et un agent lancé à l'intérieur du tien peut échouer). Charge d'abord la syntaxe de ta version avec `orca skills get orca-cli`. Commande à exécuter dans ce terminal (PowerShell), dans le dossier de la branche :
   `.\RALPH.cmd`
   Si la commande `orca` ne fonctionne pas, demande à la personne d'ouvrir un terminal dans Orca et de taper `.\RALPH.cmd`.
7. **Compte rendu** : à la fin, lis la sortie et `PROGRESS.md` (et lance une vérification `qa-guard`, idéalement en revue croisée entre Antigravity `gemini-4-neon-high` et Claude, avant la PR finale). Dis ce qui est fait, ce qui est vérifié, ce qui est bloqué, et donne le lien de la pull request. Ne dis jamais qu'une chose est vérifiée si `verify.sh` ne l'a pas vérifiée.
8. **Fusion** : seulement si la personne écrit clairement qu'elle **accepte** une pull request précise. Vérifie d'abord `gh pr checks <numéro>` : tout doit être vert. Puis `gh pr merge <numéro> --merge` (conserve l'historique). Sans accord, ne fusionne jamais.

## Plusieurs agents en parallèle (roulement)
- Seulement pour des travaux indépendants, qui ne modifient pas les mêmes fichiers.
- Les tâches `shared` sont terminées et fusionnées d'abord.
- Un worktree et un terminal Ralph (ou worker Orca) par branche. Le nom de la branche doit commencer par `feat/`, `fix/` ou `chore/` ; vérifie-le après la création.
- **Roulement** : alterne entre `antigravity` (`gemini-4-neon-medium` / `gemini-4-neon-high` / `gemini-4-hydrogen-medium`) et `claude` (`sonnet` / `opus` / `haiku`) quand les deux ont du quota disponible (jusqu'à 4 workers Orca en parallèle, ou 2 à 3 boucles Ralph), ou privilégie `antigravity` Pro/Neon si Claude approche de sa limite.

## Choix des agents
- Ralph suit `routingPolicy` dans `prd.json` (et le roulement parallèle `parallelRotation` / `--rotate`), puis passe à l'agent de secours en cas d'échec ou de quota.
- Si la personne demande expressément des agents Orca supervisés, charge `orca skills get orchestration --full` et choisis l'agent et le modèle selon la même `routingPolicy` et le roulement.
- Antigravity (`gemini-4-neon-high`) et Claude (`opus`/`sonnet`) sont tous deux qualifiés pour distribuer les tâches et vérifier le code (`qa-guard`).

## Interdits
- Aucune clé API ; n'active jamais d'achat d'usage ou de crédits.
- Ne modifie jamais les permissions des agents et n'ajoute aucune option qui les contourne.
- Jamais de `git reset --hard`, `git push --force`, `git clean`, ni de push direct sur `main`.
- Quota épuisé : bascule sur l'autre agent ; si les deux sont épuisés, arrête-toi et dis-le. Une tâche bloquée seulement par un quota peut être débloquée (`blocked: false`) après le retour du quota, avec l'accord de la personne.
- Ne rends jamais un dépôt public.
