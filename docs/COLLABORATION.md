# Collaboration Ingénieur Humain & Agents (Orca + Ralph)

- **Ingénieur humain :** Crée une branche (`git checkout -b feat/ajuste-ui`), travaille manuellement, met à jour `PROGRESS.md` si besoin et pousse sa branche (`git push -u origin feat/ajuste-ui`).
- **Boucle Ralph :** S'exécute dans un worktree dédié (`bash scripts/ralph.sh -n 3`), choisit l'agent selon `complexity` (`low` / `medium` / `high`), bascule automatiquement sur `fallback` si nécessaire et trace chaque étape dans `prd.json` et `PROGRESS.md`.
- **Fusion dans `main` :** Passe par une Pull Request une fois les vérifications GitHub vertes.