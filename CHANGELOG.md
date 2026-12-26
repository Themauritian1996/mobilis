# Journal des modifications

Toutes les modifications notables de Mobilis sont consignées dans ce fichier.

Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le versionnement suit [SemVer](https://semver.org/lang/fr/).

## [2.1.0] — 2026-12-24

### Corrigé — données et suivi
- Hors ligne : l'écran ne reste plus bloqué à l'enregistrement ; séances, journal et niveaux saisis sans réseau sont gardés et envoyés au retour du réseau, y compris ceux faits avec la 2.0.
- Changement de compte : les données de deux comptes ne peuvent plus se mélanger. Un réglage retiré ne revient plus.
- Progression : une seule hausse ou baisse par jour et par exercice ; niveau maximal du clinicien toujours respecté ; une seule phase par semaine.
- Mise à jour du programme par le clinicien : seul ce qu'il a changé est remplacé, la progression du patient est gardée ailleurs.
- Exercice interrompu puis repris : les séries déjà faites sont conservées. Limite de douleur post-opératoire appliquée partout.
- Semaines, assiduité, moyennes et rappels exacts (doublons, minuit, changement d'heure).
- Douleur et difficulté ne sont plus préremplies : le patient choisit.

### Corrigé — évaluations et rapports
- Rapport et amplitudes envoyés au clinicien ne sont plus effacés par la synchronisation ; « Envoyé » s'affiche seulement si l'envoi a réussi.
- Une même mesure ne remplit plus « Avant » et « Après » ; mesures du soir ou en retard rattachées à la bonne échéance ; questionnaires « à J+n » demandés à la date prévue ; double appui sans effet.
- Comparaison de marche : « données insuffisantes » n'est plus affiché comme une amélioration ; nombre de cycles mémorisé par patient.
- PDF, rapport texte et exports : périodes, dates locales, unités, côté travaillé, DMCI.

### Ajouté
- Sauvegarde complète : réglages et dossiers cliniques inclus.
- Historique : difficulté modifiable, valeurs hors limites signalées, côté affiché.
- Recherche, plans de traitement et aides techniques en six langues.
- Hébergement par lien avec un dépôt privé (`docs/hebergement-prive.md`) : APK servi par le site, transfert des données depuis l'ancienne adresse, mode hors ligne réparé sur Cloudflare, signature stable de l'APK.
- CI : règles Firestore et tests de bout en bout (vrais modèles de vision) sur chaque pull request.

## [2.0.3] — 2026-11-29

### Corrigé (à partir des vidéos réelles du physiatre, rejouées image par image)
- Coach Gemini : voix active par défaut dès qu'une clé ou un accès partagé existe (angles seulement sans consentement image) ; voix Android avec repli fr-CA → fr-FR → fr ; pastille « Coach IA : actif / inactif — raison » ; bouton « Tester la voix du coach » dans le Profil.
- Amplitude : angle mesuré depuis la ligne médiane du tronc et projeté dans le plan du mouvement (repos ~10° au lieu de ~25°) ; « Fais face à la caméra » seulement si le tronc est tourné, consigne propre si le membre sort du plan, effacée dès que la position est correcte ; maintien robuste et mise à jour de l'essai sur un plateau plus haut.
- Comptage : zéro pris seulement quand la main entière est stable dans le cadre ; référence glissante de l'avant-bras ; recalibration douce du repos ; tolérance aux pertes de détection ; orientation de la main robuste à la confusion gauche/droite ; une seule consigne à la fois (priorités, pas de message positif pendant une faute).

## [2.0.2] — 2026-11-29

### Corrigé
- Séance : l'indicateur « Préparation de la caméra » ne reste plus affiché ; une seule boucle d'images (plus d'image qui « recule » au début de la série) ; modèles préchargés et préchauffés avant le décompte ; bouton « Annuler » pendant le décompte.
- Comptage : une répétition qui ne respecte pas la cinématique de l'exercice n'est plus comptée ni félicitée (critères par exercice : plan, axe, segments immobiles, orientation, forme, durée, hors plan) ; consigne précise à la place ; mouvements non valides affichés dans le résumé.
- Coach Gemini : contexte exact de l'exercice et données réelles de chaque répétition ; filtrage des commentaires hors sujet ; ne félicite jamais une répétition rejetée ; image encodée en arrière-plan.

### Ajouté
- Coach vocal pendant les mesures d'amplitude (départ, mouvement, résultat comparé à la mesure précédente, à la première et à la norme).

## [2.0.1] — 2026-11-29

### Ajouté
- Marche — diagnostics différentiels affichés avec signes pour / contre : chez l'amputé, pied tombant « possible » du côté sain avec vaulting observé → (a) vaulting compensatoire (appui sain : talon précoce, flexion plantaire en mi-appui ; prothèse trop longue, genou prothétique, suspension) vs (b) vrai pied tombant (oscillation : dorsiflexion absente, contact à plat). Le statut du défaut n'est pas modifié.
- Hip hiking : exige un signe d'accompagnement (genou raide, flexion de hanche insuffisante, dorsiflexion absente, vaulting ou membre trop long, circumduction) ; sinon statut « doute », jamais retenu.

## [2.0.0] — 2026-11-29

### Ajouté

- Architecture v2 en couches (TypeScript, ports et adaptateurs) préparée par la migration « strangler » ; voir `docs/architecture.md` et `docs/adr/`.
- Décisions d'architecture 0001 à 0008 et plan de migration en trois tranches (`docs/MIGRATION.md`).
- Spécification v2 (`docs/spec-v2.md`) : analyse de la marche, amputés et prothèses, plans de traitement, recherche malléable, hébergement et confidentialité.
- Documentation de compagnie : `LICENSE` (propriétaire), `NOTICE` (licences tierces), `CONTRIBUTING.md`, `SECURITY.md`, `CODEOWNERS`.
- Squelettes réglementaires (`docs/regulatory/`) et vie privée Loi 25 (`docs/privacy/`). Ces documents sont des brouillons et ne sont pas des avis juridiques ou réglementaires.
- Workflow d'intégration continue pour `dev-v2` (`.github/workflows/ci-v2.yml`) : lint, types, tests, construction web et APK de test, sans secret.

### Modifié

- Pré-cache du service worker étendu aux modules v2 ; contrat des exports v1.15 vérifié pour la parité.
- Version du paquet : `2.0.0`.

## [1.15] — branche `main`

Version de référence. Fonctions principales :

- Suivi de la pose corporelle en 2D sur l'appareil (MediaPipe), avec comptage des répétitions et analyse du mouvement.
- Suivi de la main pour les exercices du poignet, de la main et du pouce.
- Coach vocal : consignes instantanées et commentaire de fin de série par Gemini, avec option de coach en direct.
- Mesure de l'amplitude articulaire, questionnaires (PROMs) et retour du patient écrit ou dicté.
- Programmes personnalisés par niveau, règle de surveillance de la douleur et check-in du lendemain.
- Espace clinicien : programmes partagés, suivi des patients, rapport PDF généré localement (jsPDF).
- Fonctionnement hors ligne et APK Android (Capacitor).
- Corrections d'audit : accès IA partagé par le clinicien, usage hors ligne, consentement à l'envoi d'images, règles Firestore de suppression.
