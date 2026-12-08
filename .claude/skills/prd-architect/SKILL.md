---
name: prd-architect
description: Découpe une idée, une fonctionnalité ou un bug complexe en tâches atomiques dans prd.json avec contrats partagés. À utiliser avant tout nouveau développement touchant plusieurs fichiers ou plusieurs agents.
---
# PRD Architect
1. Lis RULES.md puis la structure actuelle de prd.json. Conserve les champs existants (dont routingPolicy) ; ne renomme rien sans accord.
2. Si une ambiguïté change l'architecture, pose au maximum 3 questions. Sinon, avance et note tes hypothèses.
3. Écris d'abord les contrats partagés (routes, schémas, types, noms d'événements, formats d'erreur) dans prd.json sous `contracts`, ou dans le fichier de contrats déjà prévu par le projet.
4. Découpe en tâches atomiques : un seul résultat vérifiable, réalisable en un contexte frais. Chaque tâche contient : id unique, titre, `complexity` (low|medium|high), `passes` (false), `track` (ui|logic|shared), `dependsOn`, `files` (fichiers autorisés), `acceptance` (critères testables), statut.
5. Les tâches `shared` (contrats, configuration, dépendances) sont faites et fusionnées dans main AVANT la création des worktrees parallèles.
6. Classe `complexity` sans demander : `low` = 1 ou 2 fichiers, aucune dépendance ni logique métier nouvelle (tests, types, textes, docs, UI isolée) ; `medium` = 3 à 6 fichiers dans une zone, logique métier ; `high` = plusieurs zones ou contrats, sécurité, connexion, paiement, données personnelles ou de santé, migration, architecture. En cas de doute, monte d'un niveau.
7. Deux tâches parallèles ne modifient jamais le même fichier de code.
8. Antigravity Pro (avec Gemini 4 Neon) et Claude étant tout aussi performants, prévois un **roulement** en parallèle (`antigravity` `gemini-4-neon-*` / `gemini-4-hydrogen-medium` et `claude` `sonnet`/`opus`/`haiku` selon les quotas) ou privilégie Antigravity Neon. Montre le tableau (tâche, track, complexité, agent, modèle) et attends l'accord avant toute exécution.
