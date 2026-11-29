# ADR 0009 — Dossier patient : persistance, synchronisation et partage patient → clinicien

* Statut : proposée — 2026-11-23 ; révisée 2026-11-29 (audit v2 #10 : demande de transmission acceptée par le
  clinicien). Règles Firestore **non publiées**, testées sur l'émulateur en CI (job `rules`).
* Contexte : spec v2 §7, §8, §10.11 ; brief `docs/v2-features-brief.md` (volet « patients »)

## Contexte
Les volets v2 (marche, prothèses, traitement, recherche) écrivent leurs documents par `getRecordsDb()`
(`DatabasePort`, collections `patients`, `assessments`, `plans`, `studies`, `interventions`, `annotations`,
`followups`). Il faut : un fonctionnement hors ligne, une synchronisation pour un compte connecté, et la transmission
au clinicien des données d'un patient avec compte, avec création automatique du dossier chez le clinicien.

## Décision
### Persistance locale d'abord
* `services/db/local/records-kv.ts` : IndexedDB (`mobilis-v2`), repli localStorage, mémoire en test. Clés
  `mobilis.v2.<uid|local|anon>.<collection>.<id>` (une entrée par document), `…~<collection>.<propriétaire>.<id>`
  pour les documents partagés par un autre compte (lecture seule), `….​_meta` pour l'état de synchronisation.
* Une entrée garde le document et son état (`dirty`, `deleted` = suppression en attente, `synced`, `sharedWith`).
  Format de stockage versionné (`f: 1`) ; une valeur nue (format 0) est reprise comme document modifié.
* Migrations de schéma par collection (`local/record-schemas.ts`, chaîne 0 → 1 testée) ; un document d'une version
  plus récente que l'app est conservé tel quel et masqué des lectures.
* `routes.ts` du volet installe la base au démarrage (`installRecordsDb()` → `setRecordsDb()`), une façade stable qui
  suit le compte courant (`store.onUserChange`).

### Synchronisation (`services/db/sync/records-sync.ts`)
* Déclenchée à la connexion, au retour en ligne, à l'ouverture des écrans du dossier et 1,5 s après une écriture ;
  **seulement si le drapeau `gait` est actif** et pour un compte en ligne (compte local : appareil seulement).
* Conflit simple : `updatedAt` le plus récent gagne (égalité : version locale). Un document déjà envoyé puis absent en
  ligne a été supprimé ailleurs → supprimé localement ; une suppression locale est envoyée puis oubliée.
* Erreur réseau : rien n'est perdu, les modifications restent marquées et repartent plus tard.
* Firestore refuse les tableaux imbriqués (courbes `number[][]`) : encodage réversible `{ __arr: [...] }`.

### Modèle Firestore et droits
* Collections de **premier niveau** (`patients`, `assessments`, …), id Firestore `<ownerUid>_<id>` : pas de collision
  entre la fiche du patient (`id = uid`) et le dossier du clinicien pour ce patient (même `id`, autre propriétaire).
  Pas de `collectionGroup` : le SDK local (www/vendor/firebase.js) ne l'exporte pas.
* **Champ `sharedWith: [uidClinicien]` + `sharedVia: <code rx>`** (choisi plutôt qu'une sous-collection par
  clinicien) : le patient reste seul propriétaire et seul à écrire ; le clinicien lit par
  `where('sharedWith', 'array-contains', uid)`. Aucune écriture d'un compte dans l'espace d'un autre.
* Écriture : propriétaire seulement (`ownerUid == auth.uid`, id cohérent, `schemaVersion` entier ≥ 1, dates,
  `videoRetained == false` pour les évaluations). Lecture : propriétaire, ou destinataire du partage.
* Partage valide seulement si : un seul destinataire, différent de soi, qui a **accepté la demande de transmission**
  du patient pour le programme cité (`rx/{sharedVia}/links/{uid}` : `status == 'approved'`, `by` = destinataire =
  `rx/{sharedVia}.by` actuel) ; `sharedVia` = code `^[A-Z0-9]{1,32}$` ; collection `patients` (fiche dont `id = uid`),
  `assessments`, `annotations` ou `followups` ; document qui concerne l'auteur (`patientId = uid`).
  `plans`, `studies`, `interventions` : jamais partagés.

### Demande de transmission (audit v2 #10)
Avant cette révision, connaître un code de programme (il circule sur papier ou par QR ; `rx/{code}` et son `by` sont
lisibles par tous, comme l'exige la v1.15) suffisait pour écrire des documents `sharedWith: [by]` et déclencher la
création automatique d'un dossier chez ce clinicien. Désormais il faut une preuve d'adhésion en deux temps :
* **Le patient demande** : `rx/{code}/links/{uidPatient}` = `{ by, status: 'pending', requestedAt, displayName? }`,
  créé par le patient lui-même (`uidPatient == auth.uid`), seulement s'il a importé ce programme et accepté le
  partage (`shareProgress`) ; `by` doit être l'auteur actuel du programme ; aucun autre champ ; pas de modification
  ensuite (il peut la supprimer). La création se fait à la synchronisation (`sync/links.ts`, `resolveShareTarget`).
* **Le clinicien accepte ou refuse** : écran `#/patients`, bloc « Demandes de transmission » (nom donné par le
  patient ou celui de son suivi v1). Seul `by` peut changer `status` (`approved` / `refused`) et `decidedAt`.
* Lecture : le patient lit sa demande (même absente), le clinicien les siennes (`where('by', '==', uid)`, par
  programme : pas de `collectionGroup`). Suppression : le patient, ou le clinicien lié.
* Code supprimé puis recréé par un autre compte : l'ancienne demande reste liée à l'ancien clinicien, le partage
  vers le nouvel auteur est refusé, et l'app n'envoie pas de nouvelle demande quand `link.by != rx.by`.
* Choix écartés : un lien créé par le patient seul (n'importe quel détenteur du code peut le créer) ; l'acceptation
  depuis le suivi v1 `rx/{code}/progress` (même faiblesse, et forme v1.15 à ne pas changer).
* La v1.15 n'utilise pas `links` : ses règles et formes de documents (`users`, `rx`, `progress`) sont inchangées.

### Transmission patient → clinicien
* Lien : `profile.rxCode` du patient (programme importé) → `rx/{code}.by` = uid du clinicien auteur, **et** demande
  `rx/{code}/links/{uid}` acceptée par lui. **Consentement** : la demande n'est créée, et le partage n'a lieu, que si le
  patient a activé « Partager avec mon clinicien » (`profile.shareProgress`, même interrupteur que le suivi v1) —
  Loi 25. Retrait du consentement : la demande est supprimée et la synchronisation renvoie les documents avec
  `sharedWith: []` ; changement de programme : l'ancienne demande est supprimée (code mémorisé dans
  `mobilis.v2link.<uid>`). Demande en attente ou refusée : rien n'est partagé (« Mon dossier » l'indique). Lien
  inconnu (hors ligne) : partage inchangé.
* Création automatique : à sa synchronisation, le clinicien lit les fiches et documents partagés **par les patients
  dont il a accepté la demande** (contrôle redondant avec les règles ; inconnu hors ligne → aucune création) ; s'il n'a pas de
  dossier `patients/<uidPatient>`, il en crée un **dans son espace** (même id, nom affiché, année de naissance, taille,
  sexe, côté, poids si fournis). La chronologie se relie par `patientId`.
* Le clinicien qui supprime ce dossier le voit recréé seulement si le patient transmet une donnée plus récente
  (mémo par appareil `_meta.dismissed`).

### Suppression (Loi 25)
* Patient : « Mon dossier » → supprimer ses données v2 (appareil + en ligne, y compris sa demande de transmission ;
  échec réseau → rien n'est effacé).
* « Supprimer mes données en ligne » : les dossiers v2 sont supprimés d'abord ; si cela échoue pour une autre raison
  que le réseau (permission refusée…), l'utilisateur en est **averti** et rien d'autre n'est effacé, pour qu'il puisse
  réessayer (audit #11 ; avant, l'échec était seulement journalisé).
* « Effacer l'appareil » : tous les dossiers v2 de l'appareil (toutes portées : comptes, `local`, `anon`), les notes
  d'étude `mobilis.research.notes.*` et la demande mémorisée (audit #24).
* Clinicien : suppression d'un dossier possédé + tout ce qu'il y a enregistré, retrait des études ; les données du
  patient restent dans le compte du patient. Suppression d'un programme ou du compte (code TypeScript v2) : les
  demandes de transmission qui lui sont adressées sont supprimées aussi (la v1.15 ne le fait pas : demandes
  orphelines, illisibles par un nouvel auteur du code).

## Cas testés sur l'émulateur (`tests/rules/firestore.rules.test.ts`, job CI `rules`)
`npm run test:rules:emulator` (firebase-tools `emulators:exec`, projet `demo-mobilis`, Java 21) ; `npm run test:rules`
seul exige un émulateur déjà lancé et n'est pas inclus dans `npm test`. Les tests Vitest
(`src/services/db/sync/records-sync.test.ts`, `links.test.ts`) exercent la logique avec un faux Firestore qui applique
les mêmes contrôles. Cas couverts :
1. Propriétaire : créer/lire/modifier/supprimer `patients/{uid}_{id}` → permis ; `ownerUid` d'un autre → refusé.
2. Id incohérent (`docId != ownerUid + '_' + id`) → refusé ; `schemaVersion` absent ou non entier → refusé.
3. Changer `ownerUid` à la mise à jour → refusé ; modifier/supprimer le document d'un autre → refusé.
4. `assessments` avec `videoRetained: true` ou absent → refusé.
5. Partage vers l'auteur de `rx/{code}` qui a accepté la demande → permis ; vers un autre uid, vers soi, deux destinataires, `sharedVia`
   absent ou programme inexistant → refusé.
6. Partage d'une évaluation dont `patientId != auth.uid` → refusé ; partage d'un `plans`/`studies`/`interventions` → refusé ;
   partage d'une fiche `patients` dont `id != auth.uid` → refusé.
7. Clinicien destinataire : `get` et requête `where('sharedWith','array-contains', uid)` → permis ; écriture → refusée.
8. Requête sans filtre, ou `where('ownerUid','==', autre)` → refusée ; utilisateur non connecté → tout refusé.
9. Après retrait (`sharedWith: []`), le clinicien ne peut plus lire le document.
10. Règles v1 (`users`, `rx`, `progress`) inchangées : bloc « v1.15 — non-régression » (chaque appel Firestore de
    `www/js/store.js` de `main`, formes de documents comprises, permis ; accès interdits en v1.15 toujours refusés).
11. Audit #10 : code connu sans demande, demande en attente ou refusée, auto-acceptation, demande pour un autre,
    vers un autre que l'auteur, champs en trop, code réattribué, `sharedVia` malformé → refusés ; acceptation par
    l'auteur → partage permis.

## Conséquences
* Les autres volets n'ont rien à changer : `getRecordsDb()` devient persistant dès l'import de `features/index.ts`.
* Publication des règles : à faire par l'utilisateur (`firebase deploy --only firestore:rules`), job `rules` vert.
* Un patient qui partageait déjà (avant cette révision) doit être accepté par son clinicien : rien n'était publié,
  donc aucune donnée en ligne n'est concernée.
* Limites : conflit au niveau du document (pas de fusion champ par champ) ; un dossier créé à la main puis un dossier
  créé automatiquement pour le même patient restent distincts (fusion manuelle à prévoir) ; le mémo « dossier supprimé »
  est par appareil.
