# Dépôt privé, application accessible par lien

| Quoi | Adresse |
|---|---|
| Site (lien à donner aux patients) | https://mobilis-96a.pages.dev |
| APK Android | https://mobilis-96a.pages.dev/Mobilis.apk |
| Relais IA | https://mobilis-96a.pages.dev/api/coach |

« Privé » veut dire : le **code** n'est plus visible et le site n'est pas proposé aux moteurs de recherche (`noindex`). Toute personne qui a le lien peut ouvrir l'application. Les données restent protégées par les comptes et les règles Firestore.

## Ordre à respecter
1. Fusionner la version 2.1 dans `main` et vérifier https://mobilis-96a.pages.dev.
2. **Connexion Google** : console Firebase → projet `mobilis-6828b` → Authentication → Paramètres → Domaines autorisés → Ajouter `mobilis-96a.pages.dev`. Si la clé API web est restreinte par site dans Google Cloud, y ajouter `https://mobilis-96a.pages.dev/*`.
3. **Clé de signature de l'APK (une seule fois)** : dans Git Bash, à la racine du dépôt, `bash scripts/cle-android.sh`. Conserver le dossier créé dans un endroit sûr.
   Jusqu'à la version 2.0.3, chaque APK était signé avec une clé temporaire différente : Android refuse alors la mise à jour. Pour passer à 2.1, il faut donc **une dernière fois** : Profil → sauvegarder (si l'app est utilisée sans compte), désinstaller, installer la nouvelle version, restaurer. Les suivantes s'installeront par-dessus.
   **Attention :** la sauvegarde des versions 2.0.x ne contient pas les dossiers cliniques (marche, plans, études). Un clinicien qui utilise l'APK **sans compte** les perdrait en désinstallant : se connecter à un compte ou exporter ces dossiers avant.
4. **Téléchargement de l'APK** : GitHub → Settings → Developer settings → Fine-grained tokens → dépôt `mobilis` seulement, permission **Contents : Read-only**. Le coller dans Cloudflare → projet mobilis → Settings → Variables and secrets → type Secret, nom `GITHUB_APK_TOKEN`, puis redéployer. Le jeton expire : noter la date et le renouveler.
5. Publier l'étiquette `v2.1.0` (crée la Release et l'APK), puis vérifier le lien de l'APK.
6. Rendre le dépôt privé. GitHub Pages et les anciens liens de Release cessent de fonctionner.
7. **Anciens liens des patients** (facultatif mais conseillé) : créer un dépôt **public** nommé `themauritian1996.github.io` contenant seulement le contenu de `tools/ancienne-adresse/`, avec GitHub Pages activé. Les liens `https://themauritian1996.github.io/mobilis/#/rx/CODE` et la connexion Google des APK déjà installés mèneront à la nouvelle adresse, et les données enregistrées dans le navigateur seront proposées au transfert.

## Vérifié automatiquement
`src/platform/hosting.test.ts` (en-têtes, APK) et `tests/hosting.e2e.mjs` (redirection, transfert, hors ligne, CSP).
