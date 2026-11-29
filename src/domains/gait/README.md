# Moteur d'analyse de la marche (`src/domains/gait`)

> Outil d'évaluation clinique — **non homologué Santé Canada**. Toutes les sorties sont des hypothèses fondées sur la
> littérature (`requiresClinicianValidation: true`), jamais un diagnostic. Spécification : `docs/spec-v2.md` §4, §5, §7.

Moteur **pur** en TypeScript strict : aucune interface, caméra ni DOM. Entrée : trames MediaPipe Pose (33 repères
normalisés, visibilité, repères « monde » facultatifs, horodatage). Sortie : objets sérialisables (JSON).

## API publique (`index.ts`)

| Fonction | Rôle |
|---|---|
| `analyzeGait({ frames, view, patient, options? }): GaitAnalysis` | Une vue : qualité, échelle, événements, cycles, métriques, courbes. `patient.heightCm` obligatoire. |
| `assessGait(analyses[], config?): GaitAssessment` | Plusieurs vues fusionnées : défauts (`findings`, avec `differentials` quand un défaut peut être une compensation), 6 déterminants, articulations × phases, `limitingFactor`. |
| `compareAssessments(a[], b[], config?): GaitComparison` | Avant/après (ex. ajustement de canne ou de prothèse) : deltas, marge d'erreur, significativité, changements de statut. |
| `prepareRecording(input)` + `measureCustomAngle(prep, def)` | Mesure personnalisée (module recherche) : angle de 3 repères à une phase de Perry ou à un % du cycle. |
| `evaluateFindings(defs, analyses, config, sides)` | Moteur de règles générique (utilisé par `prosthetics`). |
| `DEFAULT_GAIT_CONFIG` / `withConfig()` | Paramètres cliniques (voir ci-dessous). |
| `prosthetics/assessProstheticGait(analyses, { level, side })` | Toutes les déviations prothétiques du niveau (audience : clinicien) + `soundSideDifferentials` (défauts du côté sain avec diagnostics différentiels). |

Vues : `sagittal-left` (caméra du côté gauche du patient), `sagittal-right`, `frontal` (marche vers la caméra),
`posterior` (s'éloigne).

## Chaîne de traitement

1. **Prétraitement** (`preprocess.ts`) : coordonnées converties en « hauteurs d'image » (x × largeur/hauteur, y) pour
   des distances isotropes ; repères de visibilité < 0,5 masqués ; trous ≤ 0,2 s interpolés linéairement ; filtre de
   **Butterworth passe-bas d'ordre 2 appliqué aller-retour** (phase nulle), coupure 6 Hz corrigée du double passage
   (÷ (√2 − 1)^¼ ≈ 0,802), d'après Winter 2009 (`winter2009`). Les signaux d'événements utilisent une coupure de 12 Hz
   (un filtre à 6 Hz arrondit l'arrêt du talon et décale l'extremum d'environ 25–30 ms).
2. **Qualité** : visibilité moyenne des pieds, % de trames utilisables, % de repères reconstruits, fréquence d'images
   (≥ 30 i/s recommandé, idéalement 60 : `hii2023`), durée.
3. **Calibration par la taille** (`calibration.ts`, spec §4.2) : échelle m/unité = 0,818 × H / (sol → épaules) en
   station debout (1re seconde) ; mise à jour par la longueur des segments (cuisse + jambe = 0,491 H en vue latérale ;
   tronc = 0,288 H en vue frontale/postérieure, qui compense l'approche de la caméra). Proportions de **Winter 2009,
   fig. 4.1 (Drillis & Contini)**, statut `to_verify` (page non relue). Objet d'échelle facultatif (prioritaire, l'écart
   avec la taille est rapporté). Incertitude relative = √(3 %² [variabilité des proportions, proposition] + CV des
   segments² + (écart entre méthodes / 2)²) ; confiance = 1 − 5 × incertitude.
4. **Événements** (`events.ts`) — vue latérale : **Zeni 2008** (`zeni2008`) : contact initial = maximum de
   (talon − bassin) dans le sens de marche (détecté par la vitesse médiane du bassin), décollement = minimum de
   (orteil − bassin). Vues frontale/postérieure (adaptation non validée, confiance plus basse) : la caméra étant fixe,
   un pied en appui est immobile dans l'image ; plages d'immobilité (vitesse < 30 % du 90e centile, en longueurs de tronc
   par seconde) : début de plage du talon = contact, fin de plage de l'orteil = décollement. Nettoyage : alternance
   IC/TO par pied, distance minimale de 0,6 période (période par autocorrélation).
5. **Cycles** (`cycles.ts`) : contact → contact du même pied ; rejet des cycles aberrants (durée hors médiane ±
   max(3 × 1,4826 × MAD, 15 %), appui hors 40–85 %, décollement absent, > 30 % de trames reconstruites) ;
   normalisation 0–100 % sur **101 points** ; **phases de Perry** recalées sur les événements (fin de LR = décollement
   controlatéral, fin de TSt = contact controlatéral, fin de PSw = décollement ; MSt/TSt et tiers de l'oscillation
   selon les proportions de `norms.json > phases`).
6. **Angles** (`kinematics.ts`) : composante avant corrigée de l'inclinaison du plan de marche au-delà de 10°
   (`out-of-plane.ts`, voir « Précision ») ; flexion +, dorsiflexion + ; **hanche = cuisse–verticale (Perry)** ; genou = cuisse −
   jambe ; cheville = angle du pied (talon → orteil) − angle de la jambe ; tronc = hanches → épaules vs verticale.
   **Zéro = station debout** (moyenne de la 1re seconde soustraite). Plan frontal (estimations) : obliquité pelvienne,
   inclinaison latérale du tronc, FPPA du genou (signe valgus = genou médial à la ligne hanche–cheville, Willson & Davis
   2008), alignement du talon (postérieur), position latérale de la cheville et du bassin.
7. **Métriques** (`metrics.ts`) : cadence (120 / durée de foulée), temps de pas/foulée/appui/simple appui, longueur de
   pas (distance talon–talon au contact × échelle), longueur de foulée, vitesse (foulée / durée), % appui/oscillation,
   double appui, indices de symétrie |G − D| / moyenne × 100, CV ; valeurs aux phases clés (cheville au contact, en
   réponse à la charge, en oscillation moyenne, dorsiflexion maximale en appui ; genou en réponse à la charge, minimum
   en appui, au décollement, pic en oscillation et son instant ; hanche au contact, extension maximale, flexion maximale
   en oscillation, amplitude) ; décollement du talon, pied à plat, vitesses angulaires ; frontal : chute pelvienne
   controlatérale, obliquité en oscillation (hip hiking), inclinaison du tronc vers l'appui, FPPA, arc latéral du pied,
   largeur de base, déplacement latéral du bassin (mesures prises au pic de la **courbe moyenne** des cycles, plus
   robuste au bruit de repères proches) ; rotation pelvienne transverse seulement avec les repères « monde » (estimation,
   confiance 0,15), sinon `value: null`. Chaque métrique : valeur, ET, n, valeurs par cycle, unité, vue, `confidence`
   (vue × visibilité × min(1, n/3) × 0,6 si estimation), `estimate`, comparaison à la norme (z si ET publiée, % de la
   moyenne).

## Normes (`data/norms.ts`, copie de `docs/gait-literature/norms.json`)

Sélection (décisions cliniques) : vitesse **Bohannon 1997** (< 70 ans, avec ET → z et % de la norme), **Hollman 2011**
de 70 à 79 ans (et autres paramètres ≥ 70 ans), **Bohannon & Andrews 2011 seul** de 80 à 99 ans (sans ET) ; cadence et
longueur de pas Oberg 1993 ; angles Oberg 1994 ; pas de normes pédiatriques. Sexe ou âge inconnus : mélange à poids
égaux des lignes. Normes vides (`to_verify`) : chute pelvienne, inclinaison du tronc, FPPA à la marche, largeur de base
< 70 ans, ratio pas/taille → aucune comparaison. Les amputés sont comparés à la norme générale.

## Moteur de règles (`rules.ts`, `data/findings.ts`, `prosthetics/deviations.ts`)

Chaque critère a un seuil d'**anomalie** et un seuil **« confiant »** ; entre les deux : **« doute »**. Pied tombant :
cheville en oscillation moyenne < 0° = anomalie, < −5° = confiant (configurable). Ailleurs, la bande de doute est l'erreur
2D de Stenum 2021 (hanche 4,0°, genou 5,6°, cheville 7,4° ; frontal 3°, proposition) ou un demi-seuil. Rôles :
`primary`, `required`, `supporting`, `compensation` (signes compensatoires sagittaux ET frontaux/postérieurs : steppage,
circumduction, hip hiking, vaulting), `contrary`. **Règle des 2/3 stricte** (décision du 23 nov. 2026) : ≥ 3 cycles
valides par côté ; un critère n'est retenu que s'il est présent dans au moins ⌈`minCycleAgreement` × cycles valides⌉
cycles (2/3 par défaut, configurable : 4 sur 6, 2 sur 3) ; sinon il est « absent » (plus de rétrogradation vers « doute »).
**Corroboration obligatoire** (`FindingDefinition.doubtNeeds`) pour les défauts dont la bande « doute » est plus étroite
que l'erreur 2D publiée : si le critère principal n'est qu'en « doute », il faut au moins un critère d'un rôle donné, sinon
le défaut est « absent ». Pied tombant : « possible » seulement si cheville < 0° ET au moins une compensation observée
(steppage hanche/genou, circumduction, hip hiking, vaulting) ; « confiant » (< −5°) retenu sans compensation. Même exigence
(signe d'accompagnement `supporting`) pour l'équin dynamique (bande −5/−10° < 7,4°) et le genu recurvatum (0/−5° < 5,6°).
**Hip hiking : signe d'accompagnement exigé** (décision du 29 nov. 2026, `FindingDefinition.companionRequired`, rôle
`companion` ; voir « Hip hiking » ci-dessous). Statut : `probable`, `possible`, `doubt`, `absent`, `insufficient_data`,
`observe`.
Score du défaut (0–1, pas un score global) = 0,6 (confiant) ou 0,35 (doute) + 0,1 par signe d'appui (max 0,3) − 0,15 par
signe contraire, pondéré par la part d'estimations. Chaque résultat : `why` (critères remplis avec valeur, seuils,
concordance, type de seuil), causes, diagnostics différentiels, **suggestions orientées vers la restauration du/des
déterminant(s) altéré(s)** puis prise en charge de la littérature, références, `determinants`, `unvalidatedThresholds`
(`proposed_heuristic` / `to_verify`), `requiresClinicianValidation: true`, `audience`.

### Hip hiking : signe d'accompagnement exigé (statut `doubt`)

L'élévation de l'hémibassin oscillant (`pelvic_obliquity_swing` < −1,5° = anomalie, < −3° = « confiant » ; mesure
frontale = **estimation**, aucune validation 2D) **n'est retenue que si au moins un signe d'accompagnement** du déficit de
dégagement qu'elle compense est observé (même règle des 2/3 des cycles que les autres critères) :

| Signe (rôle `companion`) | Critère | Seuil (anomalie / confiant) |
|---|---|---|
| Genou raide | `companion_stiff_knee` | flexion maximale du genou en oscillation < moyenne − 2 ET (Oberg 1994) ; confiant au-delà de 5,6° |
| Flexion hanche-genou insuffisante | `companion_low_hip_flexion` | flexion de hanche en oscillation < 24° / < 20° |
| Dorsiflexion absente | `companion_no_dorsiflexion` | cheville en oscillation moyenne < 0° / < −5° (config `footDrop`) |
| Membre fonctionnellement trop long (prothèse, orthèse) | `companion_long_limb_vaulting` | décollement du talon controlatéral < 31 % / < 25 % du cycle (vaulting) |
| Circumduction | `companion_circumduction` | arc latéral du pied en oscillation > 3 cm / > 5 cm |

* Signe présent → `possible` (mesure frontale dans la bande de doute) ou `probable` (mesure « confiante », score ≥ 0,45).
* Signe absent alors que la mesure frontale dépasse le seuil → **`doubt` (incertain)** : `uncertainReason:
  'companion_missing'`, score 0,1, affiché avec une note, **jamais retenu** (ni déterminant « affecté » par ce défaut, ni
  facteur limitant, ni « retenu » dans le rapport prothétique : `DeviationState` `doubt`). Mesure frontale sous le seuil :
  `absent`. S'applique au défaut `hip_hiking` et à la déviation `prosthetic_hip_hiking` (mêmes signes, via
  `hipHikingCompanions`).
* Sources : **Kerrigan DC et al. (2000)** *Hip hiking and circumduction: quantitative definitions*, Am J Phys Med Rehabil
  79(3):247-252 (`kerrigan2000`, métadonnées vérifiées ; l'abstract ne donne pas de seuils chiffrés) ; **Stanhope VA et
  al. (2014)** *Frontal plane compensatory strategies associated with self-selected walking speed in individuals
  post-stroke*, Clin Biomech (`stanhope2014`, résumé consulté : le pelvic hiking et la circumduction compensent une flexion
  du genou et une dorsiflexion réduites en oscillation ; volume, pages et DOI **`to_verify`**) ; **Burris**, *Prosthetic
  Gait Deviations* (`burris_prosthetic_gait`, secondaire : prothèse trop longue → vaulting, circumduction, hip hiking) ;
  `physiopedia_amputee_gait` (secondaire : prothèse trop longue comme cause de vaulting et de circumduction). Les **seuils**
  sont `proposed_heuristic` (aucun seuil publié) ; le texte de Kerrigan 2000 n'a pas été relu en intégralité : `to_verify`.

### Diagnostics différentiels structurés (`FindingResult.differentials`, `data/differentials.ts`)

Un défaut qui peut être la **compensation d'un autre** (ou un mimétisme) porte `differentials` : liste **ordonnée** de
`DifferentialResult` (`rank`, `kind` `compensation` | `primary`, `lean`, `supports` = signes pour, `against` = signes
contre, `causes`, `refs`). Les signes sont des critères évalués comme ceux de `why` (valeur, seuils, statut, estimation).
`lean` = `favoured` (premier, écart ≥ 1 avec le suivant), `less_likely`, `plausible` ou `undetermined` (aucun signe) ; poids
« confiant » = 1, « doute » = 0,5. **Le statut du défaut n'est jamais modifié** : on garde le résultat et on l'explique.
L'ancien champ texte (noms simples du catalogue) devient `differentialNotes` ; les évaluations déjà enregistrées avec
`differentials: string[]` restent lisibles. `applyDifferentials` / `withDifferentials` (appelé par `assessGait`) évalue des
`DifferentialRule` ; `assessProstheticGait` ajoute `soundSideDifferentials` (défauts du côté sain avec diagnostics
différentiels) pour le rapport prothétique.

**Règle 1 — pied tombant du côté sain chez l'amputé** (`prosthesis` déclarée à la capture, défaut `probable` ou `possible`
du côté opposé à la prothèse, **vaulting observé** = décollement précoce du talon sain < 31 % du cycle sur ≥ 2/3 des cycles,
ou compensation `comp_vaulting` retenue par le moteur) :

1. **Vaulting compensatoire** : le côté sain monte sur la pointe EN APPUI pour laisser passer la prothèse en oscillation.
   Pour : `ddx_sound_heel_rise_early` (talon sain < 31 %), `ddx_sound_ankle_pf_midstance` (cheville saine < 0° en mi-appui),
   `ddx_prosthetic_knee_swing_low` (flexion du genou prothétique en oscillation < moyenne − 2 ET), `ddx_prosthetic_pelvis_high`
   (hémibassin prothétique plus haut en oscillation). Causes à vérifier : prothèse trop longue, flexion insuffisante du genou
   prothétique (résistance), suspension lâche.
2. **Vrai pied tombant du côté sain** : le défaut se voit en OSCILLATION. Pour : `ddx_sound_no_swing_dorsiflexion`
   (cheville < 0° en oscillation moyenne), `ddx_sound_flat_forefoot_contact` (cheville < −5° au contact : contact à plat ou
   par l'avant-pied), `ddx_sound_steppage_knee`, `ddx_sound_circumduction`.

Les signes de chaque hypothèse sont les signes CONTRE de l'autre. Discriminant : le **moment du cycle** (appui sain =
vaulting ; oscillation saine = pied tombant). Sources : Physiopedia, *Gait Deviations in Individuals with Lower Limb
Amputations* (`physiopedia_amputee_gait`, secondaire, page relue le 29 nov. 2026 : vaulting = « s'élève sur l'orteil du
membre sain pendant l'oscillation du membre prothétique » ; causes prothèse trop longue, résistance du genou, suspension
lâche) ; `burris_prosthetic_gait` (secondaire) ; Esquenazi 2014 (`esquenazi2014`, texte intégral non consulté) ; Perry 2010
et De Gheldere (`degheldere_normal_gait`) pour les signes du pied tombant. **`to_verify`** : la page Physiopedia ne décrit
pas la mesure en appui (talon précoce, flexion plantaire en mi-appui) — c'est l'opérationnalisation du moteur ; les seuils
sont `proposed_heuristic`. Textes affichés en 6 langues (clés `ddx_*`, `crit_*` des `strings.ts` de `gait` et
`prosthetics`).

Prothèses : toutes les déviations du niveau (TT, TF ; désarticulation du genou → TF, Syme/Chopart → TT, `to_verify`) ;
fouets médial/latéral, pistonnage, rotation du pied et hyperlordose = `observe` (estimation, à observer cliniquement) ;
`audience: 'clinician'`.

## Les six déterminants de la marche (`determinant-ids.ts`, `determinants.ts`)

Cadre d'interprétation : « se rapprocher le plus possible d'une marche normale », selon **Saunders JB, Inman VT,
Eberhart HD (1953) The major determinants in normal and pathological gait. J Bone Joint Surg Am 35-A(3):543-558**
(métadonnées recoupées par des sources secondaires) : 1) rotation pelvienne (transverse : **non mesurable de façon
fiable en 2D**, toujours `uncertain`), 2) bascule pelvienne frontale (≈ 5°), 3) flexion du genou en appui (≈ 15–20°),
4) mécanismes pied–cheville (bascules du talon, de la cheville, de l'avant-pied), 5) interaction genou–cheville,
6) déplacement latéral du bassin. **Pas de score global** : chaque déterminant et chaque articulation × phase reçoit
`affected | preserved | uncertain` avec une explication (ce qui est affecté, préservé, incertain, défauts liés). La
correspondance défaut → déterminants est une **proposition à valider**.

Critique moderne (références vérifiées) : le rôle des déterminants dans la réduction de l'excursion verticale du centre
de masse est discuté — Della Croce U, Riley PO, Lelas JL, Kerrigan DC (2001) *A refined view of the determinants of
gait*, Gait Posture 14:79-84 (le décollement du talon contribue davantage que la flexion du genou en appui) ; Gard SA,
Childress DS (1997) *The effect of pelvic list on the vertical displacement of the trunk during normal walking*, Gait
Posture 5(3):233-238 (effet faible de la bascule pelvienne) ; Kuo AD (2007) *The six determinants of gait and the
inverted pendulum analogy: a dynamic walking perspective*, Hum Mov Sci 26(4):617-656 (aplatir la trajectoire du centre
de masse coûterait plus d'énergie qu'il n'en économise). Les déterminants servent donc ici de **grille de lecture
clinique**, pas de modèle énergétique.

## Comparaison A/B

Pour chaque métrique : delta = B − A ; marge = max(MDC connu, précision 2D, IC95 % de la différence entre cycles) ;
vitesse 0,10 m/s (Stenum 2021 ; MDC 0,08 m/s post-fracture de hanche, `perera2006` à vérifier), longueur de pas 1,8 cm,
temps 0,01 s, angles 4,0/5,6/7,4°, frontal 3° (proposition) ; `towardNorm` ; changements de statut des défauts et
des déterminants.

## Précision attendue et limites de la 2D

* Littérature (`norms.json > camera2dAccuracy`) : OpenPose sagittal, adultes sains (**Stenum 2021**) : temps
  0,01–0,02 s, longueur de pas 4,9 cm par pas (1,8 cm en moyenne par participant), vitesse < 0,10 m/s, hanche 4,0°,
  genou 5,6°, cheville 7,4° (erreur absolue moyenne). MediaPipe : événements 20–30 ms à 25 i/s, double appui mal mesuré
  (**Hii 2023**) ; MediaPipe moins précis à la cheville et à la hanche, inversions G/D (**Menychtas 2023**). Erreurs
  probablement plus grandes chez les patients (aides techniques, prothèses, vêtements amples).
* **Plan frontal non validé** : aucune étude retrouvée pour la chute pelvienne, l'inclinaison du tronc, le FPPA ou la
  largeur de base à la marche avec une caméra → `estimate: true`, `limitingFactor` seulement si liées à un défaut ou à un
  déterminant affecté.
* Perspective et parallaxe : caméra non perpendiculaire, repères à des profondeurs différentes (hanche plus large que
  le genou), rotations hors plan projetées en flexion/valgus ; la calibration debout doit se faire au centre de l'image.
* **Inclinaison hors plan** (`out-of-plane.ts`, ADR `docs/adr/0010-angles-hors-plan.md`) : en vue latérale, si le plan
  de marche fait un angle θ avec l'image (trajectoire oblique, patient qui se rapproche), la composante avant des
  segments est réduite d'un facteur c = cos(θ + β) / cos β (β = direction de visée). θ est estimé par l'axe principal
  des segments des membres inférieurs dans les `worldLandmarks`, sinon par la trajectoire du bassin (rapprochement
  mesuré par la longueur du tronc, focale supposée `focalRatio` = 0,73 du grand côté, `to_verify`) ; le
  raccourcissement apparent des cuisses/jambes sert de contrôle croisé (`lengthsDeg`, peu fiable sous ~25°). Zone morte
  |θ| < 10° → angles strictement inchangés ; au-delà, composante avant ÷ c (`rawSagittal(…, fwd)`, aussi
  `measureCustomAngle`). Cycles obliques (> 25°, plan ou trajectoire) : marqués dans `analysis.outOfPlane.cycles`,
  avertissement « Trajectoire oblique … », confiance des métriques angulaires × (1 − 0,5 × part oblique), exclus si
  `options.outOfPlane.excludeOblique`. Précision (synthétique, 60 i/s, `worldLandmarks` bruités z σ 2 cm) : courbe
  moyenne du genou 2,3° (pic 3,6°) à 30° contre 3,5° (6,1°) en 2D brut ; à 35° : 2,9° (5,8°) contre 9,4° (20°) ; θ
  estimé à ± 0,5° (monde) et ± 0,3° (trajectoire, focale connue). Non corrigés : longueur de pas et vitesse, vue
  frontale.
* Résultats sur squelettes **synthétiques** (`testing/synthetic.ts`, tests `*.test.ts`) : événements Zeni à ±1 trame à
  30 i/s (≥ 90 % à ±1 et tous à ±2 trames à 60 i/s) ; vues frontale/postérieure ≥ 75 % à ±2 trames ; longueur de pas
  et vitesse à ±5 % (taille ou objet d'échelle) ; angles : erreur moyenne < 2° et pics/valeur au contact à ±2° (référence
  filtrée de la même façon, 60 i/s, membres dans un plan parasagittal) ; chaque variante pathologique (pied tombant,
  Trendelenburg, genou raide, circumduction, asymétrie prothétique) déclenche le bon défaut et aucun autre défaut
  principal. Ces chiffres valident le code, **pas** la précision clinique.

## Éléments à faire valider par le clinicien

Seuils `proposed_heuristic` (listés dans chaque résultat), bandes « doute », correspondance défauts → déterminants,
cibles des déterminants sans norme (chute pelvienne ≈ 5°, déplacement latéral 4–5 cm, rotation 4°), signes
d'accompagnement du hip hiking et leurs seuils, opérationnalisation du vaulting en appui sain et pondération des signes
pour / contre des diagnostics différentiels, règle « 2/3 des cycles », interprétation de la circumduction (arc par rapport à la ligne d'appui), variabilité 10 % pour l'ataxie,
choix des normes chez l'aîné, extrapolation des niveaux d'amputation.
