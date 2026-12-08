# Guide : Orca + Ralph, pas à pas

Orca est ton poste de commande, sur ton PC et sur ton téléphone. Tu parles en français à Antigravity ou à Claude dans Orca (les deux sont tout aussi performants pour planifier, distribuer les tâches et vérifier le code). Il planifie et lance des workers ou Ralph. Le travail se fait tâche par tâche avec le modèle adapté, vérifié, puis envoyé sur GitHub en demande de fusion (PR). **Rien n'arrive dans `main` sans ton accord.**

## Qui fait quoi

| Taille de tâche / rôle | Agent principal (par défaut) | Secours / Paire en roulement |
|---|---|---|
| Coordination & revue de code (`qa-guard`) | Antigravity (`gemini-4-neon-high` / `gemini-pro-orchestrator-neon`) ou Claude | L'autre agent (revue croisée) |
| `low` (petite) | Antigravity, Gemini 4 Hydrogen (medium) | Claude Haiku |
| `medium` | Antigravity, Gemini 4 Neon (medium) | Claude Sonnet |
| `high` (complexe) | Antigravity, Gemini 4 Neon (high) | Claude Opus |

Ces choix sont dans `prd.json` → `routingPolicy` (avec `parallelRotation: true` pour alterner automatiquement entre Antigravity et Claude en parallèle). Tout passe par tes abonnements : aucune clé API, aucun crédit. Ralph refuse de démarrer si une clé API est présente.
L'application Gemini (bureau ou Chrome) ne peut pas être pilotée par Ralph : s'en servir comme conseiller, à la main.

## Mise en route (une seule fois)

1. **Connecter Claude et Antigravity en ligne de commande** : `claude auth login` et `agy` connecté avec ton compte Google AI Pro (pas de clé API).
2. **Orca → Settings → Agents → Agent Permissions → Manual**, pour approuver toi-même ce que font les agents de conversation.
3. **Téléphone** : dans Orca, ouvre l'appairage mobile et scanne le code. Le PC doit rester allumé, avec Orca ouvert.
4. **Publier le kit** : double-clic sur `PUBLIER.cmd`, lis la liste, réponds O. Fusionne la PR quand elle est verte.

## Nouveau projet (la méthode la plus simple : /orca-auto)

1. Dans Orca, ouvre le projet du kit (`mon-nouveau-projet`) et démarre Antigravity ou Claude.
2. Tape une seule ligne, par exemple :
   `/orca-auto Nouveau projet "agenda-clinique" : application web d'agenda pour une clinique, accessible, avec connexion`
3. Le coordinateur vérifie tout (y compris les quotas disponibles), puis te montre **un seul message** à accepter :
   - ce qu'il va mettre en place : dossier `C:\Projets\agenda-clinique`, kit, dépôt GitHub **privé**, ajout à Orca ;
   - le tableau des tâches, chacune classée simple, moyenne ou complexe, avec le roulement d'agents et de modèles choisis.
4. Réponds « OK » (ou corrige). Il crée tout, puis lance les workers en parallèle (en roulement Antigravity Neon / Claude), chacun dans sa propre copie (worktree) et sur sa propre branche.
5. Tu suis l'avancement dans la barre latérale d'Orca ou sur ton téléphone. Le coordinateur vérifie chaque résultat, renvoie les erreurs au worker (3 essais au maximum), fait une revue croisée `qa-guard`, envoie chaque branche sur GitHub et regroupe le tout dans une branche `feat/...`.
6. Tu reçois le lien de la PR. Tu relis (ou ton ingénieur), puis tu écris « j'accepte la PR n° X ». Le coordinateur vérifie que tout est vert, puis fusionne.

Ensuite, pour chaque nouvelle fonctionnalité, ouvre ce projet dans Orca et tape `/orca-auto <ce que tu veux>`. Plus rien à configurer.

Autre méthode : double-clic sur `NOUVEAU-PROJET.cmd` (dans le dossier du kit) pour créer le projet, puis `/orca-auto` dans ce projet.

## Classification automatique
Le coordinateur classe chaque tâche sans te demander :
- **Simple** (1 ou 2 fichiers : tests, types, textes, docs, interface isolée) : Antigravity, Gemini 4 Hydrogen (medium).
- **Moyenne** (3 à 6 fichiers, logique métier) : Antigravity, Gemini 4 Neon (medium) en roulement avec Claude Sonnet.
- **Complexe** (sécurité, connexion, paiement, données de santé, architecture) : Antigravity, Gemini 4 Neon (high), Claude Opus ou le coordinateur.
En cas de doute, il monte d'un niveau. Après 2 échecs, il confie la tâche au niveau au-dessus.

## Antigravity Pro & Gemini 4 Neon
- Ton abonnement **Antigravity Pro** débloque **Gemini 4 Neon** (`low`, `medium`, `high`, `xhigh`) et l'orchestrateur Neon sans les anciennes limites étudiantes. Antigravity est utilisé à égalité avec Claude pour distribuer les tâches, coder et relire le code (`qa-guard`).
- L'application Gemini (bureau ou web) ne peut pas être pilotée par les agents. Utilise-la à la main pour un deuxième avis, par exemple sur un plan ou une idée de design.
- Gemini CLI : vérifié le 30 novembre 2026, Google le refuse pour les comptes individuels (« no longer supported », il renvoie vers Antigravity). Il n'est donc pas utilisé. Les modèles Gemini (Neon, Carbon, Hydrogen) passent par Antigravity (`agy`).

## Où se trouve quoi (pas besoin de l'ouvrir, c'est pour savoir)

| Élément | Où | En une phrase |
|---|---|---|
| Consignes globales pour tous tes projets | `C:\Users\Cahya\.claude\CLAUDE.md` et `C:\Users\Cahya\.gemini\GEMINI.md` | Règles de chef d'orchestre pour Claude et Antigravity : classement des tâches, roulement, GitHub, interdits. |
| La commande / skill `/orca-auto` | `C:\Users\Cahya\.claude\commands\orca-auto.md`, `C:\Users\Cahya\.agents\skills\orca-auto\SKILL.md`, `C:\Users\Cahya\.gemini\config\skills\orca-auto\SKILL.md` | La liste des étapes suivies quand tu tapes `/orca-auto`. |
| Le kit (modèle copié dans chaque projet) | `C:\Projets\mon-nouveau-projet`, sur GitHub `ralph-kit` | Tout ce qui suit, prêt à copier. |
| La boucle Ralph | `scripts/ralph.sh` dans chaque projet | Le programme qui fait les tâches une par une (ou en roulement parallèle), vérifie, écrit le journal et fait les commits. |
| Le lanceur de Ralph | `RALPH.cmd` | Double-clic ou `.\RALPH.cmd` pour lancer la boucle. |
| Le plan et le choix des modèles | `prd.json` | La liste des tâches et la règle « simple → Hydrogen, moyenne → Neon medium / Sonnet, complexe → Neon high / Opus ». |
| Le journal | `PROGRESS.md` | Une ligne par tâche : quand, quel agent, résultat. |
| La vérification | `scripts/verify.sh` | Lance les tests du projet ; une tâche n'est validée que si ça passe. |
| Les règles du projet | `RULES.md`, `CLAUDE.md`, `AGENTS.md`, `docs/PILOTE.md` | Ce que les agents ont le droit de faire ou non. |
| Les compétences des agents | `.claude/skills/` et `.agents/skills/` | Plan (`prd-architect`), exécution (`ralph-worker`), contrôle qualité (`qa-guard`), économie (`token-optimizer`). |
| La vérification sur GitHub | `.github/workflows/ci.yml` | GitHub relance les tests à chaque envoi et sur chaque PR. |

## Projet existant

1. Assure-toi qu'il n'y a pas de travail non enregistré dans le projet (`git status` vide).
2. Dans PowerShell :
   `powershell -ExecutionPolicy Bypass -File C:\Projets\mon-nouveau-projet\scripts\installer-kit.ps1 -Cible C:\chemin\du\projet`
   Le script crée la branche `chore/ralph-kit` et n'écrase aucun fichier (il signale ceux qu'il conserve).
3. Dans Orca, ajoute le dossier (+ → dossier existant), puis demande à Antigravity ou Claude : « Termine l'installation du kit Ralph et branche les tests. »

## Plusieurs agents en parallèle

- Demande au coordinateur, par exemple : « Lance deux boucles en parallèle : interface et logique. »
- Orca crée un *worktree* (copie de travail séparée) par branche, par exemple `feat/ui` et `feat/logic`, chacun avec son terminal Ralph ou son worker Orca. Tu les suis dans la barre latérale d'Orca ou sur ton téléphone.
- Les tâches communes (`shared`) passent en premier. Avec le roulement (`parallelRotation`), une branche démarre sur Antigravity Neon et l'autre alterne avec Claude (ou bascule sur Antigravity si Claude atteint son quota).

## Lancer Ralph toi-même

Dans un terminal Orca ouvert sur la branche (`feat/...`, `fix/...` ou `chore/...`) :
- `.\RALPH.cmd` : 3 tâches au maximum, puis envoi sur GitHub et PR.
- `.\RALPH.cmd -n 1` : une seule tâche.
- `.\RALPH.cmd --rotate` : force l'alternance Antigravity / Claude tâche par tâche.
- `.\RALPH.cmd --dry-run` : affiche seulement la prochaine tâche et l'agent choisi.

## Traçabilité pour un ingénieur

- `PROGRESS.md` : une ligne par tâche (date, agent, modèle, relais, résultat, branche).
- `prd.json` : le plan, l'état de chaque tâche, le dernier agent.
- Historique GitHub : un commit par tâche, une PR par branche, vérifiée par la CI.
- `docs/INGENIEUR.md` : comment reprendre le travail. L'ingénieur travaille sur des branches `human/...`, auxquelles Ralph ne touche jamais.

## Si ça bloque

| Message | Quoi faire |
|---|---|
| `agy introuvable` | Ferme puis rouvre Orca (le chemin d'Antigravity a été corrigé le 29 novembre 2026). |
| `claude` échoue, relais vers `agy` | Lance `claude auth login` (ou laisse le relais sur Antigravity Neon continuer). |
| `tâche #N marquée "blocked"` | Lis la raison dans `PROGRESS.md`. Corrige-la, puis retire `"blocked": true` dans `prd.json` (ou demande-le à Antigravity/Claude). |
| `Aucune vérification n'existe` | Le projet n'a pas encore de tests. Demande d'ajouter une tâche qui en crée. |
| Quota atteint sur les deux agents | Attends le retour du quota. N'achète aucun crédit. |
