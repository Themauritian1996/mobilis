# ADR 0010 — Angles articulaires robustes à l'inclinaison hors plan

* Statut : proposée — 2026-11-29
* Contexte : signalement du physiatre (angles calculés dans le plan de l'image) ; spec v2 §4 (marche), goniométrie
  (`src/vision/goniometry.ts`), suivi des exercices (`src/vision/rep-tracker.ts`), aides techniques
  (`src/domains/treatment/devices.ts`).

## Contexte
Tous les angles étaient mesurés dans le plan de l'image. Un segment incliné de τ hors de ce plan paraît raccourci
(l = L · cos τ) : l'angle projeté change alors que l'articulation n'a pas bougé (patient qui tourne le tronc, bras qui
sort du plan, marche oblique vers la caméra). Exemple mesuré sur le générateur synthétique : coude à 90°, bras élevé
à 45°, corps tourné de 30° → l'angle 2D lit 82,8° (−7,2°) ; à 45° → −19,4°. Hanche à 60° : −10° à 30° de rotation.

Données disponibles : MediaPipe Pose fournit, en plus des 33 repères normalisés (x, y ; z = profondeur relative au
milieu des hanches), 33 `worldLandmarks` « en mètres, origine au milieu des hanches » (documentation MediaPipe Pose
Landmarker). Ils viennent du modèle BlazePose GHUM (Grishchenko et al. 2022) : la profondeur est inférée d'une seule
image, donc bruitée (aucune précision chiffrée publiée pour z dans les sources relues → `to_verify`).

## Décision
### Trois estimations, une fusion avec zone morte (`src/vision/out-of-plane.ts`)
1. **3D « monde »** : angle entre les vecteurs des `worldLandmarks` (indépendant de l'orientation par rapport à la
   caméra). Hypothèse : axes x/y alignés sur l'image (c'est ce que le code existant supposait déjà pour la rotation
   d'épaule et la rotation cervicale) — `to_verify`.
2. **2D corrigé par raccourcissement apparent** (Taylor 2000) : longueur vraie L de chaque segment, |dz| = √(L² − l²),
   signe de dz par le z relatif MediaPipe (ou z « monde »), puis angle 3D.
   * Longueurs vraies : **calibration debout** (`SegmentCalibrator`) — un segment qui pend à la verticale (bras le long
     du corps, jambes tendues) est perpendiculaire à l'axe de la caméra quelle que soit la rotation du patient autour
     de la verticale ; rapport au tronc du **même côté** (la perspective agrandit le côté proche). Repli : proportions
     de Winter 2009 (`WINTER_TO_TRUNK`, `to_verify`, variabilité individuelle ± 5–10 %, déconseillé pour détecter
     l'inclinaison).
   * Échelle courante : borne de Taylor s = max_j (l_j / ρ_j) sur les autres segments du même côté (hors segments
     mesurés), ramenée à la profondeur des hanches par le z MediaPipe et une focale supposée
     (`FOCAL_RATIO = 0,73` du grand côté, objectif ≈ 26 mm équivalent ; `to_verify`).
3. **2D brut** (historique).

**Indicateur** : inclinaison par segment = asin(|z| / |v|) des `worldLandmarks` s'ils existent, sinon
acos(l / L) ; articulation = segment le plus incliné.

**Règle par défaut** (`OUT_OF_PLANE_DEFAULTS`, configurable : `RomFrame.oop`, `Frame.oop`, `ElbowFrame.oop`) :
| τ | valeur rendue |
|---|---|
| < 10° (`deadZoneDeg`) | angle 2D brut, **exactement** (non-régression ; sous 10° l'erreur de projection est < 1–2,5° et le bruit de z dominerait) |
| 10–20° (`blendDeg` = 10) | fondu linéaire 2D → 3D (pas de saut) |
| > 20° | 3D : 0,7 × monde + 0,3 × corrigé (`worldWeight`), ou la seule source disponible |
| > 25° (`warnDeg`) | `outOfPlane: true`, confiance × (1 − 0,7 (τ − 25)/(60 − 25)), plancher 0,3 ; consigne |
| monde et corrigé en désaccord > 15° (`agreeDeg`) | confiance × 0,7 |

Pourquoi 0,7 / 0,3 et pas « la meilleure » : sans bruit, le 3D monde est exact ; le 2D corrigé sous-corrige en
perspective décentrée (un segment qui vient vers la caméra est agrandi ; la composante de cisaillement (X/Z)·dZ
n'est pas récupérable) et ne voit pas une inclinaison de < 15–20° dans ces cas. Avec bruit (z monde ± 2 cm, image
± 0,15 %), le monde seul a 3–4,6° d'erreur, le corrigé 1,7–7°, la fusion ≤ 4° dans tous les cas testés : la fusion
pondérée est la plus stable. Le 2D corrigé sert seul quand les `worldLandmarks` manquent.

### Amendement (2026-11-29) — épaule dans le plan anatomique, consigne d'orientation, plan de l'angle
Cas réel (APK 2.0.2, « Épaule — abduction », de face, rejeu `tools/replay`) : bras le long du corps lu 25–35°,
« Fais face à la caméra » affiché en permanence alors que le patient était de face, essais jamais validés. Causes :
(1) branche fixe = ligne épaule → hanche du même côté, penchée vers le dedans de 7–10° (hanches plus étroites que les
épaules) ; (2) l'angle 3D « intérieur » tronc–bras est l'élévation totale : un bras au repos à 15–30° en avant du tronc
le gonfle d'autant, et le signal `outOfPlane` (inclinaison du BRAS) était présenté comme un défaut d'orientation du
TRONC, sans jamais être effacé.
* **Convention clinique** (Norkin & White, *Measurement of Joint Motion*, 5e éd., 2016 — `to_verify` (page) ;
  guide OT CC BY-NC « Shoulder ROM » — `verified`) : abduction = branche fixe parallèle au sternum (ligne médiane du
  tronc), branche mobile le long de l'humérus, plan frontal, 0° = bras le long du corps ; flexion = branche fixe le
  long de la ligne médiane latérale du tronc, plan sagittal. Abduction : référence = milieu des épaules → milieu des
  hanches (repli : épaule → hanche du même côté si une hanche manque).
* **Plan anatomique** (`goniometry.ts`, `planarShoulder`) : le bras est projeté dans le plan frontal (abduction) ou
  sagittal (flexion) d'un repère du tronc tiré des `worldLandmarks` (bas = milieu des épaules → milieu des hanches,
  latéral = axe des épaules orthogonalisé, normale orientée vers le nez : indépendant du miroir). Tronc tourné de
  < 12° autour de son axe (`PLANE_TH.trunkDeadDeg`, rotation mesurée par l'axe des épaules ; l'inclinaison du tronc en
  profondeur, 10–15° sur les données réelles quand le téléphone n'est pas à hauteur de poitrine, ne compte pas) :
  l'image EST le plan anatomique, angle 2D exact ; fondu vers la projection 3D sur 15° ; > 30° : `trunkOff`.
  Bras sorti du plan de plus de 35° alors qu'il est élevé de ≥ 25° : `limbOff`. `outOfPlane = trunkOff || limbOff`.
* **Autres tests** (coude, genou, hanche, cheville) : inchangés, mais `measure()` classe `outOfPlane` en `trunkOff`
  (rotation du tronc > 30°) ou `limbOff` ; et le fondu 2D → 3D tient compte de l'inclinaison du **plan de l'angle**
  (deux segments presque verticaux restent dans le plan de l'image quand le corps pivote mais l'angle est projeté de
  travers : coude 140°, corps tourné de 35° → +6° corrigé à < 0,5°). Ce terme ne touche pas au signalement.
* **Consigne** (`rom.ts`, `PlaneCue`) : « Fais face à la caméra » / « Tourne-toi de côté » seulement si le tronc est
  mal orienté ; membre hors plan → « Lève le bras sur le côté, dans le plan du corps » (abduction), « Lève le bras
  droit devant toi… » (flexion), consigne générique sinon ; affichée après 0,5 s de condition vraie, effacée après
  0,5 s de condition fausse ; une seule à la fois (tronc avant membre).
* **Maintien** (`HoldDetector`) : bande ± 2·tol, valeurs aberrantes isolées tolérées, valeur = médiane de la moitié
  récente de la fenêtre (maximum stable) ; un plateau plus haut au cours du même aller (sans retour au repos) met à
  jour l'essai (`upgrade`) au lieu d'en créer un autre. Course minimale épaule 25 → 20°.
* Limite connue : près de l'extension complète (coude, genou), le bruit de profondeur biaise l'angle 3D vers la
  flexion (+4–10° avec z ± 3 cm synthétique) dès que le fondu s'active ; non corrigé ici.

### Marche (vue latérale, `src/domains/gait/out-of-plane.ts`)
Les segments se déplacent dans le plan sagittal (vertical). Si ce plan fait un angle θ avec l'image, la composante
avant est réduite d'un facteur c = cos(θ + β) / cos β (β = atan(X/Z), direction de visée ; c = 1 quand la marche est
parallèle, quelle que soit la position dans l'image). Correction : composante avant ÷ c avant le calcul des angles
(`rawSagittal(…, fwd)` ; aussi `measureCustomAngle`). θ estimé :
1. **monde** : axe principal des composantes horizontales (x, z) des cuisses, jambes et pieds des `worldLandmarks`
   (fenêtre ± 0,5 s ; indéfini si la dispersion est isotrope, station debout) ;
2. sinon **trajectoire du bassin** : profondeur relative par la longueur du tronc (vertical, donc non raccourci),
   position latérale (x − centre) / focale × profondeur, axe sur ± 0,6 s ;
3. **raccourcissement apparent** des cuisses et jambes (longueurs de la station debout) : **contrôle croisé
   seulement** (`lengthsDeg`). Constat : en marche, les longueurs 2D des segments varient de 2–4 % même sans bruit
   (repères, perspective) ; comme F² = (kL)² − dy² est petit pour des segments proches de la verticale, c² est biaisé
   de ~ 20° à 0° d'inclinaison : inutilisable comme correcteur.
Zone morte |θ| lissé (1 s) < 10° → aucun changement. Cycle **oblique** si |θ| moyen ou obliquité de la trajectoire
> 25° : marqué (`analysis.outOfPlane.cycles[].oblique`), avertissement, confiance des métriques angulaires × (1 − 0,5 ×
part de cycles obliques) ; exclu si `options.outOfPlane.excludeOblique`. Pendant la capture, une trajectoire oblique
déclenche la consigne existante « Le patient doit marcher parallèlement à la caméra ».

## Précision (générateur synthétique perspective, `src/vision/testing/synthetic-pose.ts`, `gait/testing/synthetic.ts`)
Erreur absolue moyenne (°) ; « bruit » = 30 tirages, z monde σ 2 cm, xy monde σ 1 cm, image σ 0,15 %.

| Cas (vérité) | τ / rotation | 2D brut | 3D monde | 2D corrigé | **Retenu** | brut (bruit) | **retenu (bruit)** |
|---|---|---|---|---|---|---|---|
| Coude 90°, corps qui pivote | 0° | 0,0 | 0,0 | 0,0 | **0,0** | 1,3 | **1,3** |
| | 20° | 2,5 | 1,5 | 1,4 | **1,5** | 2,9 | **2,5** |
| | 30° | 7,2 | 0,0 | 0,1 | **0,0** | 7,4 | **2,9** |
| | 45° | 19,4 | 0,0 | 0,0 | **0,0** | 19,7 | **3,3** |
| Coude 90°, avant-bras hors plan (dérive 2D faible : le bruit 3D coûte ici ≈ 1°) | 30° | 1,8 | 0,0 | 1,5 | **0,5** | 2,4 | **3,5** |
| | 45° | 3,2 | 0,0 | 2,1 | **0,6** | 3,7 | **4,0** |
| Genou 30°, pivot + rapprochement 4 → 2 m, décentré | 30° | 2,6 | 1,4 | 2,6 | **1,8** | 3,0 | **2,6** |
| | 45° | 6,2 | 0,0 | 6,2 | **1,9** | 6,5 | **3,5** |
| Hanche 60°, corps qui pivote | 20° | 5,8 | 1,4 | 5,8 | **2,6** | 5,8 | **2,8** |
| | 30° | 10,1 | 0,2 | 7,6 | **2,0** | 10,1 | **2,3** |
| | 45° | 18,8 | 0,2 | 8,8 | **2,5** | 18,9 | **2,6** |

Marche (60 i/s, 5 cycles, worldLandmarks bruités), erreur de la courbe moyenne du cycle / erreur au pic, côté proche :

| Trajectoire | genou brut | genou monde | genou trajectoire | cheville brut | cheville monde |
|---|---|---|---|---|---|
| 0° | 1,5 / 0,1 | 1,5 / 0,1 (identique) | 1,5 / 0,1 | 0,9 / 0,7 | 0,9 / 0,7 |
| 20° | 2,4 / 2,1 | 2,0 / 1,5 | 1,9 / 1,3 | 2,3 / 0,0 | 2,0 / 0,8 |
| 30° | 3,5 / 6,1 | 2,3 / 3,6 | 2,1 / 3,5 | 4,0 / 1,4 | 2,7 / 0,6 |
| 35° | 9,4 / 20,0 | 2,9 / 5,8 | 3,1 / 6,5 | 10,5 / 11,5 | 4,2 / 1,3 |

Inclinaison du plan estimée : 0,3 / 10,4 / 20,5 / 30,5 / 35,5° (monde) et 0,2 / 10,0 / 20,1 / 30,1 / 35,3°
(trajectoire, focale connue) pour 0 / 10 / 20 / 30 / 35° vrais.

Critère d'acceptation tenu (tests `src/vision/out-of-plane.test.ts`, `src/domains/gait/out-of-plane.test.ts`) :
angle retenu à ± 5° jusqu'à 30° d'inclinaison (avec et sans bruit), 2D brut qui dérive ; à 0°, résultats identiques
au calcul historique (tests legacy, ROM, superposition, marche inchangés).

## Conséquences
* Les calculs restent **strictement 2D** quand aucune source 3D n'est fournie (tests v1.15 et parité inchangés).
* La capture conserve les `worldLandmarks` : marche (déjà), ROM (déjà), séance d'exercices et aides techniques
  (`pose.ts` : `lastWorldLandmarks()`, `depthFor()`).
* Consignes : séance et ROM « Tourne-toi de côté » / « Fais face à la caméra » (clés existantes `turnSide`,
  `pl_turnSide`, `turnFront`) ; aides techniques « Restez parallèle à la caméra : bras bien de profil. » (mesure non
  retenue) ; marche « Le patient doit marcher parallèlement à la caméra » (trajectoire oblique).
* Limites : validation sur données synthétiques seulement (aucune comparaison à un système optoélectronique) ; le z
  MediaPipe réel peut être plus bruité que le modèle de bruit retenu (Menychtas 2023 rapporte des erreurs importantes
  de MediaPipe à la hanche et à la cheville en marche, avec inversions gauche/droite) ; focale supposée ; axes du
  repère « monde » supposés alignés sur la caméra ; poignet, rotation d'épaule et cervicale non modifiés ; en marche,
  longueur de pas et vitesse ne sont pas corrigées de l'obliquité (hors du périmètre « angles ») ; vue frontale non
  traitée.

## Références
* Grishchenko I, Bazarevsky V, Zanfir A, et al. BlazePose GHUM Holistic: Real-time 3D Human Landmarks and Pose
  Estimation. arXiv:2206.11678, 2022 — `verified` (métadonnées ; le résumé ne chiffre pas la précision de z).
* Google. MediaPipe Pose Landmarker — guide : `worldLandmarks` en mètres, origine au milieu des hanches ; z normalisé
  = profondeur relative au milieu des hanches — `verified` (documentation en ligne, 2026-11-29).
* Taylor CJ. Reconstruction of articulated objects from point correspondences in a single uncalibrated image.
  Computer Vision and Image Understanding, 2000 (version CVPR 2000) — `verified` (titre, auteur, revue, année ; volume et pages `to_verify`).
* Stenum J, Rossi C, Roemmich RT. Two-dimensional video-based analysis of human gait using pose estimation. PLoS
  Comput Biol 2021;17(4):e1008935 — déjà référencé (`stenum2021`, erreurs 2D hanche 4,0°, genou 5,6°, cheville 7,4°).
* Menychtas D, Petrou N, Kansizoglou I, et al. Gait analysis comparison between manual marking, 2D pose estimation
  algorithms, and 3D marker-based system. Front Rehabil Sci 2023;4:1238134 — `verified` (MediaPipe moins précis
  qu'OpenPose ; pas de comparaison 2D/3D ni d'effet de l'orientation).
* Winter DA. Biomechanics and Motor Control of Human Movement, 4e éd., 2009, fig. 4.1 — `to_verify` (page non relue,
  comme `calibration.ts`).
* Validation 2D vs 3D de MediaPipe en fonction de l'orientation de la caméra : aucune étude relue — `to_verify`.
