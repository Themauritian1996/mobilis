# RÈGLES MAÎTRES UNIVERSELLES (TOUT PROJET)

## 1. Coût & Authentification
- Utiliser exclusivement les sessions CLI authentifiées localement (Claude Pro/Max via `claude`, Google AI Pro via Antigravity `agy`) ou des modèles locaux gratuits.
- Ne jamais introduire de clés API payantes codées en dur ni modifier les fichiers d'authentification.

## 2. Coexistence Agents + Ingénieur Humain
- Ne jamais pousser directement sur `main` sans passer par une branche dédiée (`feat/...`, `fix/...`, `chore/...`) et une Pull Request / vérification CI.
- Respecter le travail manuel d'un ingénieur : ne jamais écraser ou réécrire (`git reset --hard`, `git push --force`) l'historique ou des modifications existantes.
- Faire des commits atomiques, ciblés et décrits clairement.

## 3. Qualité, Sécurité & Accessibilité
- Vérifier que le build, le lint ou les tests passent avant de marquer `"passes": true` dans `prd.json`.
- Interface moderne, responsive (mobile et desktop) et accessible (contraste clair, cibles tactiles >= 44px).
- Ne jamais exposer de secrets, clés ou données sensibles dans le dépôt.

## 4. Traçabilité & Relais Automatique (Ralph Loop)
- Sélectionner l'agent et le modèle selon la `complexity` (`low`, `medium`, `high`) définie dans `prd.json`.
- En cas de limite de quota ou d'échec de l'agent principal, basculer automatiquement sur l'agent de secours (`fallback`) et l'indiquer dans `PROGRESS.md`.
- Dans la boucle `scripts/ralph.sh` : l'agent modifie le code seulement. Le script vérifie, met à jour `prd.json` et `PROGRESS.md`, puis fait le commit.
- Hors boucle (travail manuel avec un agent) : même vérification avant de cocher une tâche.
- Aucune vérification disponible = « non vérifiée », jamais « réussie ».

## 5. Économie de jetons
- Chercher avant de lire, lire de façon ciblée, utiliser le modèle minimal suffisant.
