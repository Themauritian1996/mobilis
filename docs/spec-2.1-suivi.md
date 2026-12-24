# Mobilis 2.1 — Fiabilité du suivi, des évaluations et passage en privé

Demande (24 déc. 2026) : corriger les erreurs, améliorer l'ensemble, vérifier que les paramètres, les évaluations et les exercices sont bien suivis, puis rendre le dépôt privé en gardant l'application accessible par lien.

## Périmètre
1. **Suivi des exercices** : séance → enregistrement → historique → calendrier → progression (niveau, difficulté, douleur) → tableau de bord clinicien. Aucune donnée perdue, comptée deux fois, attribuée au mauvais jour, au mauvais côté ou au mauvais patient.
2. **Évaluations** : questionnaires (score, items manquants, sens de l'échelle, MCID), amplitude (côté, mouvement, unité, norme, comparaison), douleur, protocoles post-op, rapports et PDF, marche, recherche.
3. **Paramètres** : chaque réglage est enregistré, relu, synchronisé, respecté partout, et survit au rechargement et à la sauvegarde/restauration.
4. **Interface** : parcours patient et clinicien, téléphone et ordinateur, clair et sombre, 6 langues ; aucune erreur de console.
5. **Hébergement** : le site, les liens de programme déjà envoyés, la connexion Google de l'APK et le téléchargement de l'APK fonctionnent sans GitHub Pages ni Releases publiques.

## Hors périmètre
Décisions cliniques ouvertes (docs/audit-v2.md n° 6, 7, 27) : au physiatre de trancher. Ne changer aucun seuil, norme ou contenu clinique ; signaler plutôt les doutes. Pas de nouvelle fonction majeure, pas de migration d'architecture (n° 13).

## Règles
- Tout bogue corrigé a un test qui échoue sans le correctif. Aucun test affaibli.
- Données existantes des utilisateurs toujours lisibles (compatibilité ascendante).
- Textes visibles en 6 langues, français simple.
- Aucun secret dans le dépôt. Pas de push sur `main` : branche + pull request.

## Réussite
`scripts/verify.sh`, `test:legacy`, règles Firestore et e2e (dist) verts ; parcours visuel revu ; liste claire de ce qui n'a pas été vérifié en conditions réelles.
