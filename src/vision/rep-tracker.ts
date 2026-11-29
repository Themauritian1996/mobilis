// Métriques biomécaniques (angles, distances, mesures de la main) calculées sur les points de pose, et compteur de
// répétitions / maintien (Tracker). Fonctions pures et machine à états : aucune dépendance au navigateur.
import { BODY_INDEX, type BodyKey, type BodyPx, type PxPoint } from './pose.ts';
import {
  interiorOf,
  robustAngle,
  segmentOf,
  withOutOfPlane,
  type DepthSources,
  type OutOfPlaneConfig,
  type RobustAngle,
  type TrueLengths,
  type V3,
} from './out-of-plane.ts';
import {
  handFrame3,
  handFrame3FromAxes,
  handFraming,
  handMotion,
  handSize2D,
  knuckleRatio2D,
  palmSide2D,
  thumbGaps,
  tipReach,
  touchedFingers,
  towardCamera,
  type HandFrame3,
  type V3 as V3n,
} from './hand-kinematics.ts';
import { MoveMatcher, type MatchExercise } from './movematch.ts';

const isNil = (x: unknown): x is null | undefined => x === null || x === undefined;

/** Côté gauche / droit (côté du patient, pas de l'image). */
export type Side = 'L' | 'R';
type SideArg = Side | null;

/** Point de la main (2D en pixels, ou 3D « monde » en mètres quand `z` est fourni). */
export interface HandPt {
  x: number;
  y: number;
  z?: number;
}

interface HandData {
  /** 21 points 2D en pixels de l'image. */
  hand?: readonly HandPt[] | null;
  /** 21 points 3D « monde » en mètres (worldLandmarks), si disponibles. */
  hand3?: readonly HandPt[] | null;
  /** Taille (pixels) de l'image analysée : cadrage de la main vérifié avant la calibration (main entière, avec marge). */
  view?: { readonly w: number; readonly h: number } | null;
  /** Étiquette gauche / droite donnée par le modèle pour cette image (chiralité ; peut alterner par erreur). */
  label?: 'L' | 'R' | null;
}

/** Sources 3D facultatives du corps (ADR 0010) : sans elles, toutes les mesures restent strictement 2D. */
export interface BodyDepth {
  /** 33 worldLandmarks MediaPipe (mètres, centrés sur les hanches). */
  world?: readonly (V3 | null | undefined)[] | null;
  /** z normalisé MediaPipe des 33 repères (signe de la profondeur). */
  lmz?: readonly (number | null | undefined)[] | null;
  /** Longueurs vraies des segments (pixels) : calibration debout (SegmentCalibrator + trueLengths). */
  seg?: TrueLengths | null;
  /** Seuils de la correction hors plan. */
  oop?: Partial<OutOfPlaneConfig> | null;
}

/** Image analysée : points du corps en pixels, plus la main pour les exercices de la main. */
export type Frame = BodyPx & HandData & BodyDepth;
/** Pour les exercices de la main, seuls les points de la main sont fournis. */
export type HandOnlyFrame = HandData & { hand: readonly HandPt[] };
export type PoseInput = Frame | HandOnlyFrame;

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Ctx {
  sh: PxPoint;
  hip: PxPoint;
  ear: PxPoint;
  torso: number;
  facing: number;
  legLen: number;
  shW: number;
}

/** Options de calcul d'une métrique. */
export interface MetricOpts {
  both?: boolean | undefined;
  legLen0?: number | undefined;
}

type PartName = 'sh' | 'el' | 'wr' | 'hip' | 'kn' | 'an' | 'ft' | 'heel';
type MetricFn = (p: Frame, s: SideArg, c: Ctx, o?: MetricOpts) => number;

/** Contrôle de qualité d'un exercice (erreur détectée → consigne `cue`). */
export interface CheckSpec {
  readonly m: string;
  readonly rel?: boolean;
  readonly abs?: boolean;
  readonly max?: number;
  readonly min?: number;
  readonly cue: string;
  /** Limite au-delà de laquelle la compensation change la nature du mouvement : la répétition n'est pas comptée
   *  (au lieu d'une simple faute). Par défaut : 2 × `max` pour un contrôle relatif (« doit rester immobile »). */
  readonly reject?: number;
}

/** Famille de cinématique de la main (critères de validité d'une répétition, voir VALID_DEFAULTS). */
export type HandKind = 'wristFE' | 'wristDev' | 'pronSup' | 'thumbOpp' | 'thumbAbd' | 'grip';

/** Critères de validité d'une répétition (une répétition hors critères n'est pas comptée). */
export interface ValidSpec {
  /** Famille de cinématique de la main (déduite de la métrique si absente). */
  readonly hand?: HandKind;
  /** Rotation hors du plan du mouvement (°, 3D) tolérée… */
  readonly offAxisMax?: number;
  /** …et seulement si elle reste inférieure à cette part du mouvement voulu. */
  readonly offAxisShare?: number;
  /** Rotation de l'avant-bras (pronation-supination, °, 3D) tolérée pendant un mouvement du poignet. */
  readonly twistMax?: number;
  /** Changement de direction de l'axe de la main (°, 3D) toléré pendant la pronation-supination. */
  readonly swingMax?: number;
  /** Changement d'orientation de la paume (°, 3D) toléré (opposition, pouce, poing). */
  readonly turnMax?: number;
  /** Variation de fermeture des doigts tolérée (|Δ hClose|, fraction de la paume). */
  readonly closeMax?: number;
  /** Déplacement du poignet dans l'image toléré (fraction de la taille de la main) : avant-bras immobile. */
  readonly wristMoveMax?: number;
  /** 2D seule : variation du rapport largeur des jointures / paume tolérée (rotation de l'avant-bras). */
  readonly rollMax2D?: number;
  /** 2D seule : rapport largeur des jointures / paume minimal, en part de celui du départ (main qui se tourne). */
  readonly rollMin2D?: number;
  /** Orientation (3D) : |cos| minimal entre l'axe du mouvement et l'axe de la caméra (mouvement vu dans le plan de l'image). */
  readonly axisCamMin?: number;
  /** Orientation (3D) : |cos| minimal entre la normale à la paume et l'axe de la caméra (paume face à la caméra). */
  readonly facingMin?: number;
  /** Opposition : distance pouce–pulpe maximale pour un contact (fraction de la paume, 3D). */
  readonly contactMax?: number;
  /** Opposition : doigts successifs (jamais deux contacts de suite avec le même doigt). */
  readonly successive?: boolean;
  /** Poing : fermeture minimale de chaque doigt, en part de la fermeture moyenne (tous les doigts ensemble). */
  readonly evenMin?: number;
  /** Durée minimale (s) d'une répétition ; par défaut 0,35 × minRepSec. */
  readonly minSec?: number;
  /** Durée maximale (s) d'une répétition (mouvement qui traîne : pas une répétition). */
  readonly maxSec?: number;
  /** Corps : contrôle de la forme du mouvement par rapport à la démonstration (movematch). Par défaut : oui. */
  readonly shape?: boolean;
}

/** Valeurs par défaut des critères par famille de la main (tableau exercice → critères : src/domains/rehab/rep-criteria.ts).
 *  Seuils choisis sur la vraie main enregistrée (tests/fixtures/thumb_opp_real.json : contacts réels 0,09–0,28 paume,
 *  paume qui pivote jusqu'à ~45° pendant l'opposition) et sur le générateur 3D (src/vision/testing/synthetic-hand.ts) ;
 *  non validés cliniquement (`to_verify`). */
export const VALID_DEFAULTS: Readonly<Record<HandKind, ValidSpec>> = {
  wristFE: {
    offAxisMax: 20,
    offAxisShare: 0.7,
    twistMax: 25,
    // ténodèse : en extension complète, les doigts détendus se plient passivement (Δ fermeture ≈ 0,2–0,3 sur le
    // générateur, jusqu'à 0,45–0,5 sur des mains réelles) ; un geste de saisie ou un poing ferme la main de 0,6–0,8 paume
    closeMax: 0.5,
    // déplacement du poignet pendant la répétition (depuis le repos qui la précède) : le point « poignet » du modèle
    // bouge de 0,4–0,7 taille de main quand le poignet s'étend sur des mains réelles ; avant-bras qui glisse ≥ 0,8–1
    wristMoveMax: 0.75,
    rollMax2D: 0.35,
    axisCamMin: 0.5,
  },
  wristDev: {
    offAxisMax: 20,
    offAxisShare: 0.7,
    twistMax: 25,
    closeMax: 0.3,
    wristMoveMax: 0.75,
    rollMax2D: 0.35,
    axisCamMin: 0.5,
  },
  pronSup: { swingMax: 35, closeMax: 0.3, wristMoveMax: 0.6, axisCamMin: 0.5 },
  thumbOpp: { contactMax: 0.35, successive: true, facingMin: 0.45, turnMax: 55, rollMin2D: 0.55 },
  thumbAbd: { closeMax: 0.25, facingMin: 0.45, turnMax: 45, rollMin2D: 0.55 },
  grip: { evenMin: 0.35, facingMin: 0.3, turnMax: 50 },
};
const KIND_OF_METRIC: Readonly<Record<string, HandKind>> = {
  hAxis: 'wristFE',
  hRoll: 'pronSup',
  hPinch: 'thumbOpp',
  hThumbAbd: 'thumbAbd',
  hClose: 'grip',
};
/** Critères de validité effectifs d'un plan de suivi (famille par défaut + surcharges de l'exercice). */
export function validFor(spec: TrackSpec): ValidSpec & { hand?: HandKind } {
  const v = spec.valid || {};
  const kind = v.hand ?? KIND_OF_METRIC[spec.metric];
  return kind ? { ...VALID_DEFAULTS[kind], ...v, hand: kind } : { ...v };
}

/** Condition de départ à respecter (« guard »). */
export interface GuardSpec {
  readonly m: string;
  readonly min?: number;
  readonly max?: number;
  /** Consigne affichée quand la condition n'est pas respectée. */
  readonly cue?: string;
}

/** Suivi caméra d'un exercice dans un plan (voir domains/rehab/data : TrackPlane). */
export interface TrackSpec {
  readonly metric: string;
  readonly rel?: boolean;
  readonly delta?: number;
  readonly holdTop?: number;
  readonly checks?: readonly CheckSpec[];
  readonly abs?: boolean;
  readonly from?: number;
  readonly to?: number;
  readonly both?: boolean;
  readonly side?: string;
  readonly angular?: boolean;
  readonly absRel?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly minRepSec?: number;
  readonly guard?: GuardSpec;
  readonly again?: number;
  readonly smooth?: number;
  readonly calibTol?: number;
  readonly partialMin?: number;
  /** Critères de validité d'une répétition (voir ValidSpec). */
  readonly valid?: ValidSpec;
}

/** Exercice suivi par caméra. */
export interface TrackedExercise {
  /** Schéma de la démonstration (contrôle de la forme du mouvement, movematch). */
  readonly fig?: unknown;
  readonly track: {
    readonly mode: 'reps' | 'hold';
    readonly planes: Readonly<Record<string, TrackSpec>>;
  };
}

const deg = (r: number): number => (r * 180) / Math.PI;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: PxPoint, b: PxPoint): PxPoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v, b.v) });
function angle(a: PxPoint, b: PxPoint, c: PxPoint): number {
  const v1 = { x: a.x - b.x, y: a.y - b.y },
    v2 = { x: c.x - b.x, y: c.y - b.y };
  const d = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1;
  return deg(Math.acos(Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / d))));
}

// ---------- Angles robustes à l'inclinaison hors plan (ADR 0010) ----------
const depthOf = (p: Frame): DepthSources | null =>
  p.world || p.seg ? { world: p.world ?? null, z: p.lmz ?? null, lengths: p.seg ?? null } : null;
const keyOf = (side: SideArg, name: PartName): BodyKey => `${name}${side}` as BodyKey;
/** Angle intérieur a–b–c (sommet b) robuste, ou null sans sources 3D. */
function robustJoint(p: Frame, s: SideArg, an: PartName, bn: PartName, cn: PartName): RobustAngle | null {
  const src = depthOf(p);
  if (!src) return null;
  const ka = keyOf(s, an),
    kb = keyOf(s, bn),
    kc = keyOf(s, cn);
  const a = p[ka],
    b = p[kb],
    c = p[kc];
  const ia = BODY_INDEX[ka],
    ib = BODY_INDEX[kb],
    ic = BODY_INDEX[kc];
  return robustAngle(
    [segmentOf({ x: a.x - b.x, y: a.y - b.y }, ib, ia, src), segmentOf({ x: c.x - b.x, y: c.y - b.y }, ib, ic, src)],
    interiorOf,
    withOutOfPlane(p.oop),
  );
}
/** Angle intérieur : 2D historique, ou corrigé hors plan quand des sources 3D sont fournies et l'inclinaison notable. */
function jointAngle(p: Frame, s: SideArg, an: PartName, bn: PartName, cn: PartName): number {
  const r = robustJoint(p, s, an, bn, cn);
  return r && r.method !== 'raw' ? r.deg : angle(S(p, s, an), S(p, s, bn), S(p, s, cn));
}
const JOINTS: Readonly<Record<string, readonly [PartName, PartName, PartName]>> = {
  knee: ['hip', 'kn', 'an'],
  hip: ['sh', 'hip', 'kn'],
  elbow: ['sh', 'el', 'wr'],
  ankle: ['kn', 'an', 'ft'],
  bodyLine: ['sh', 'hip', 'an'],
  armElev: ['hip', 'sh', 'el'],
};
/** Qualité hors plan de la mesure articulaire `name` (null : mesure non angulaire ou sans sources 3D). */
export function metricOutOfPlane(name: string, input: PoseInput, side?: SideArg): RobustAngle | null {
  const j = JOINTS[name];
  const p = input as Frame;
  if (!j || p.hand || !depthOf(p)) return null;
  return robustJoint(p, side ?? visibleSide(p), j[0], j[1], j[2]);
}

function ctx(p: Frame): Ctx {
  const sh = mid(p.shL, p.shR),
    hip = mid(p.hipL, p.hipR),
    ear = mid(p.earL, p.earR);
  const torso = dist(sh, hip) || 1;
  const facing = Math.sign(p.nose.x - ear.x) || 1; // +1 = tourné vers la droite de l'image
  const legLen = (dist(p.hipL, p.anL) + dist(p.hipR, p.anR)) / 2 || 1;
  const shW = dist(p.shL, p.shR) || 1;
  return { sh, hip, ear, torso, facing, legLen, shW };
}
const S = (p: Frame, side: SideArg, name: PartName): PxPoint => p[`${name}${side}` as BodyKey];
const other = (s: Side): Side => (s === 'L' ? 'R' : 'L');

// ---------- Mesures de la main ----------
const hp = (h: readonly HandPt[], k: number): HandPt => h[k] as HandPt;
// points de la main utilisés pour les distances : 3D (mètres) si disponibles, sinon 2D (pixels ; le z relatif du modèle 2D est ignoré)
const H3 = (p: Frame): readonly HandPt[] => (p.hand3 || p.hand) as readonly HandPt[];
const sub3 = (a: HandPt, b: HandPt, z = 1): Vec3 => ({
  x: a.x - b.x,
  y: a.y - b.y,
  z: z ? (a.z || 0) - (b.z || 0) : 0,
});
const d3 = (a: HandPt, b: HandPt): number => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
const D3 = (p: Frame): ((a: HandPt, b: HandPt) => number) => (p.hand3 ? d3 : dist);
const unit3 = (v: Vec3): Vec3 => {
  const n = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / n, y: v.y / n, z: v.z / n };
};
function angle3(a: Vec3, b: Vec3): number {
  const d = Math.hypot(a.x, a.y, a.z) * Math.hypot(b.x, b.y, b.z) || 1;
  return deg(Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y + a.z * b.z) / d))));
}
const handOf = (p: Frame): readonly HandPt[] => p.hand as readonly HandPt[];

// Mesures des doigts et du pouce : contacts ou fermetures enchaînés, souvent sans rouvrir complètement la main (voir Tracker)
const FINGER_METRICS = new Set(['hPinch', 'hClose', 'hThumbAbd']);

// ---------- Métriques ----------
const M = {
  knee: (p: Frame, s: SideArg): number => jointAngle(p, s, 'hip', 'kn', 'an'),
  hip: (p: Frame, s: SideArg): number => jointAngle(p, s, 'sh', 'hip', 'kn'),
  hipMax: (p: Frame): number => Math.max(M.hip(p, 'L'), M.hip(p, 'R')),
  elbow: (p: Frame, s: SideArg): number => jointAngle(p, s, 'sh', 'el', 'wr'),
  ankle: (p: Frame, s: SideArg): number => jointAngle(p, s, 'kn', 'an', 'ft'),
  bodyLine: (p: Frame, s: SideArg): number => jointAngle(p, s, 'sh', 'hip', 'an'),
  armElev: (p: Frame, s: SideArg): number => jointAngle(p, s, 'hip', 'sh', 'el'),
  shFlex: (p: Frame, s: SideArg, c: Ctx): number => {
    const sh = S(p, s, 'sh'),
      hip = S(p, s, 'hip'),
      el = S(p, s, 'el');
    const v1 = { x: hip.x - sh.x, y: hip.y - sh.y },
      v2 = { x: el.x - sh.x, y: el.y - sh.y };
    return -c.facing * deg(Math.atan2(v1.x * v2.y - v1.y * v2.x, v1.x * v2.x + v1.y * v2.y));
  },
  trunkLean: (_p: Frame, _s: SideArg, c: Ctx): number =>
    c.facing * deg(Math.atan2(c.sh.x - c.hip.x, -(c.sh.y - c.hip.y))),
  trunkTilt: (_p: Frame, _s: SideArg, c: Ctx): number =>
    deg(Math.atan2(-(c.sh.y - c.hip.y), Math.abs(c.sh.x - c.hip.x))),
  shinLean: (p: Frame, s: SideArg, c: Ctx): number =>
    c.facing * deg(Math.atan2(S(p, s, 'kn').x - S(p, s, 'an').x, -(S(p, s, 'kn').y - S(p, s, 'an').y))),
  // oreilles et épaules des deux côtés (moyenne) : moins de tremblement que le seul côté visible
  neckFwd: (_p: Frame, _s: SideArg, c: Ctx): number => (c.facing * (c.ear.x - c.sh.x)) / c.torso,
  wristUp: (p: Frame, s: SideArg, c: Ctx): number => (S(p, s, 'sh').y - S(p, s, 'wr').y) / c.torso,
  heelRise: (p: Frame, s: SideArg, c: Ctx): number => -S(p, s, 'heel').y / c.legLen,
  hipY: (p: Frame, _s: SideArg, c: Ctx): number => (mid(p.anL, p.anR).y - c.hip.y) / (dist(p.hipL, p.hipR) || 1),
  armSym: (p: Frame): number => Math.abs(M.armElev(p, 'L') - M.armElev(p, 'R')),
  kneeSym: (p: Frame): number => Math.abs(M.knee(p, 'L') - M.knee(p, 'R')),
  trunkSide: (_p: Frame, _s: SideArg, c: Ctx): number => deg(Math.atan2(c.sh.x - c.hip.x, -(c.sh.y - c.hip.y))),
  pelvisDrop: (p: Frame): number => deg(Math.atan2(p.hipL.y - p.hipR.y, Math.abs(p.hipL.x - p.hipR.x) || 1)),
  shrug: (p: Frame, _s: SideArg, c: Ctx): number => (p.earL.y - p.shL.y + (p.earR.y - p.shR.y)) / 2 / c.shW,
  headTilt: (p: Frame): number => deg(Math.atan2(p.earL.y - p.earR.y, Math.abs(p.earL.x - p.earR.x) || 1)),
  headRot: (p: Frame): number => (p.nose.x - mid(p.earL, p.earR).x) / (dist(p.earL, p.earR) || 1),
  kneeValgus: (p: Frame, s: SideArg, c: Ctx): number => {
    const one = (sd: Side): number => {
      const hip = S(p, sd, 'hip'),
        kn = S(p, sd, 'kn'),
        an = S(p, sd, 'an');
      const t = (kn.y - hip.y) / (an.y - hip.y || 1);
      const lineX = hip.x + (an.x - hip.x) * t;
      const medial = Math.sign(S(p, other(sd), 'hip').x - hip.x) || 1;
      return ((kn.x - lineX) * medial) / c.legLen;
    };
    return s ? one(s) : Math.max(one('L'), one('R'));
  },
  erFront: (p: Frame, s: SideArg): number => {
    const lat = Math.sign(S(p, s, 'sh').x - S(p, other(s as Side), 'sh').x) || 1;
    return ((S(p, s, 'wr').x - S(p, s, 'el').x) * lat) / (dist(S(p, s, 'sh'), S(p, s, 'el')) || 1);
  },
  elbowAway: (p: Frame, s: SideArg): number =>
    Math.abs(S(p, s, 'el').x - S(p, s, 'sh').x) / (dist(S(p, s, 'sh'), S(p, s, 'el')) || 1),
  hipAbd: (p: Frame, s: SideArg): number => {
    const h = S(p, s, 'hip'),
      k = S(p, s, 'kn');
    return deg(Math.atan2(Math.abs(k.x - h.x), k.y - h.y));
  },
  kneeGap: (p: Frame, _s: SideArg, c: Ctx): number => angle(p.knL, c.hip, p.knR),
  footLift: (p: Frame, _s: SideArg, c: Ctx): number => Math.abs(p.anL.y - p.anR.y) / c.legLen,
  hipLow: (_p: Frame, _s: SideArg, c: Ctx): number => c.hip.y / c.shW,
  // descente du bassin (vue de face) en fraction de la longueur de jambe mesurée au départ : plus stable que la largeur d'épaules
  hipDrop: (_p: Frame, _s: SideArg, c: Ctx, o: MetricOpts = {}): number => c.hip.y / (o.legLen0 || c.legLen),
  legLen: (_p: Frame, _s: SideArg, c: Ctx): number => c.legLen,
  // ---- Main (21 points MediaPipe Hands) ----
  // p.hand  : points 2D en pixels de l'image ;
  // p.hand3 : points 3D « monde » en mètres (worldLandmarks), si disponibles.
  // Poignet et rotation de l'avant-bras : direction dans l'image par rapport au départ (l'avant-bras ne bouge pas) ;
  // le Tracker corrige l'effet d'une main filmée de biais grâce aux points 3D (voir tilt3).
  // direction de la main (poignet → tête du 3e métacarpien) dans l'image ; avant-bras immobile → variation = mouvement du poignet
  hAxis: (p: Frame): number => {
    const h = handOf(p);
    return deg(Math.atan2(hp(h, 9).x - hp(h, 0).x, -(hp(h, 9).y - hp(h, 0).y)));
  },
  // rotation de l'avant-bras vu dans son axe : orientation de la ligne des jointures (index → auriculaire)
  hRoll: (p: Frame): number => {
    const h = handOf(p);
    return deg(Math.atan2(hp(h, 17).x - hp(h, 5).x, -(hp(h, 17).y - hp(h, 5).y)));
  },
  // Doigts et pouce : distances et angles mesurés en 3D quand c'est possible → identiques quelle que soit
  // l'orientation de la main face à la caméra (en 2D, une main tournée de 30° « raccourcit » les doigts).
  // pouce → pulpe du doigt le plus proche (fraction de la longueur de la paume, négatif : plus proche de 0 = contact)
  hPinch: (p: Frame): number => {
    const h = H3(p),
      d = D3(p),
      palm = d(hp(h, 0), hp(h, 9)) || 1;
    return -Math.min(...[8, 12, 16, 20].map((k) => d(hp(h, 4), hp(h, k)))) / palm;
  },
  // fermeture de la main : distance moyenne bout des doigts → poignet (fraction de la paume ; ≈ 1,8 main ouverte, ≈ 1 poing)
  hClose: (p: Frame): number => {
    const h = H3(p),
      d = D3(p),
      palm = d(hp(h, 0), hp(h, 9)) || 1;
    return [8, 12, 16, 20].reduce((a, k) => a + d(hp(h, k), hp(h, 0)), 0) / 4 / palm;
  },
  // ouverture du pouce (abduction / « C ») : angle entre le pouce (2 → 4) et le 2e métacarpien (0 → 5)
  hThumbAbd: (p: Frame): number => {
    const h = H3(p),
      z = p.hand3 ? 1 : 0;
    return angle3(sub3(hp(h, 4), hp(h, 2), z), sub3(hp(h, 5), hp(h, 0), z));
  },
} satisfies Record<string, MetricFn>;

// Segment 3D dont la direction décrit le mouvement des mesures angulaires de la main
const HAND_DIR3: Readonly<Record<string, readonly [number, number]>> = { hAxis: [0, 9], hRoll: [5, 17] };
/** Direction 3D (vecteur unitaire) du segment d'une mesure angulaire de la main, ou null (pas de points 3D). */
export function handDir3(name: string, p: PoseInput): Vec3 | null {
  const seg = HAND_DIR3[name],
    h = p.hand3;
  if (!seg || !h) return null;
  return unit3(sub3(hp(h, seg[1]), hp(h, seg[0])));
}
/** Main filmée de biais : l'angle vu dans l'image (d2, degrés) sous-estime l'angle réel. On le corrige avec l'angle 3D
 *  entre la direction de départ et la direction actuelle (a3), sans jamais réduire d2 et au plus de +35 % (le z du modèle
 *  est moins précis que x, y) ; rien sous 4° (au repos, le bruit 3D ne doit pas créer de mouvement). */
export function tiltCorrect(d2: number, a3?: number | null): number {
  const a = Math.abs(d2);
  if (isNil(a3) || !(a3 > 0) || a < 4) return d2;
  return d2 * Math.max(1, Math.min(1.35, a3 / a));
}
export const HAND_METRICS: ReadonlySet<string> = new Set(['hAxis', 'hRoll', 'hPinch', 'hClose', 'hThumbAbd']);
// Sens anatomique de chaque mesure (envoyé à l'IA pour qu'elle interprète des chiffres valides)
export const METRIC_INFO = {
  knee: 'knee joint angle in degrees (180 = fully straight, smaller = more bent)',
  hip: 'hip angle between trunk and thigh in degrees (180 = straight, smaller = more flexed)',
  hipMax: 'largest hip angle of both sides (degrees)',
  elbow: 'elbow angle in degrees (180 = straight)',
  ankle: 'ankle angle between shin and foot in degrees (smaller = more dorsiflexion)',
  bodyLine: 'shoulder-hip-ankle alignment in degrees (180 = straight body line)',
  armElev: 'arm elevation from the side of the trunk in degrees (0 = arm down)',
  shFlex:
    'shoulder flexion in degrees (0 = arm along the body, 90 = forward horizontal, negative = arm behind the body)',
  trunkLean: 'trunk forward lean from vertical in degrees (positive = leaning forward)',
  trunkTilt: 'trunk elevation from horizontal in degrees (prone press-up)',
  shinLean: 'shin forward lean from vertical in degrees (knee travelling over toes)',
  neckFwd: 'forward head position (ear ahead of shoulder, fraction of torso length)',
  wristUp: 'wrist height above shoulder (fraction of torso length)',
  heelRise: 'heel height relative to standing (fraction of leg length)',
  hipY: 'hip height above ankles (bridge height, relative to pelvis width)',
  armSym: 'left/right arm elevation difference in degrees',
  kneeSym: 'left/right knee angle difference in degrees',
  trunkSide: 'trunk side lean in degrees (front view)',
  pelvisDrop: 'pelvic tilt left/right in degrees (front view, 0 = level)',
  shrug: 'shoulder elevation toward the ears (smaller = more shrugged)',
  headTilt: 'head side tilt in degrees',
  headRot: 'head rotation (nose offset between ears)',
  kneeValgus: 'medial knee shift relative to the hip-ankle line, fraction of leg length (> 0.1 = knee caving inward)',
  erFront: 'forearm outward rotation (wrist lateral to elbow, fraction of upper arm)',
  elbowAway: 'elbow distance from the trunk (fraction of upper arm length)',
  hipAbd: 'hip abduction angle in degrees (leg out to the side)',
  kneeGap: 'angle between the knees from the pelvis (clamshell opening)',
  footLift: 'foot lifted off the floor (fraction of leg length)',
  hipLow: 'hip height drop relative to shoulder width (squat depth in front view)',
  hipDrop: 'pelvis drop from the start position, as a fraction of leg length (front view)',
  hAxis: 'wrist movement: change of the hand direction from the start position in degrees (forearm resting still)',
  hRoll: 'forearm rotation (pronation/supination) from the start position, in degrees',
  hPinch: 'thumb tip to nearest fingertip distance (negative fraction of palm length; close to 0 = tips touching)',
  hClose:
    'mean fingertip-to-wrist distance (fraction of palm length, measured in 3D; about 1.8 open hand, about 1.0 closed fist)',
  hThumbAbd: 'thumb opening angle from the index metacarpal, in degrees',
} as const satisfies Readonly<Record<string, string>>;
const SIDED: ReadonlySet<string> = new Set([
  'knee',
  'hip',
  'elbow',
  'ankle',
  'bodyLine',
  'armElev',
  'shFlex',
  'shinLean',
  'neckFwd',
  'wristUp',
  'heelRise',
  'erFront',
  'elbowAway',
  'hipAbd',
  'kneeValgus',
]);

function visibleSide(p: Frame): Side {
  const names: PartName[] = ['sh', 'el', 'wr', 'hip', 'kn', 'an'];
  const sc = (s: Side): number => names.reduce((a, n) => a + S(p, s, n).v, 0);
  return sc('L') >= sc('R') ? 'L' : 'R';
}

export function metric(name: string, input: PoseInput, side?: SideArg, opts: MetricOpts = {}): number {
  const p = input as Frame;
  const fn = (M as Readonly<Record<string, MetricFn>>)[name] as MetricFn;
  if (HAND_METRICS.has(name)) return p.hand ? fn(p, null, ctxNone) : NaN;
  const c = ctx(p);
  if (opts.both && SIDED.has(name)) return (fn(p, 'L', c) + fn(p, 'R', c)) / 2;
  return fn(p, SIDED.has(name) ? (side ?? null) : null, c, opts);
}
/** Les mesures de la main n'utilisent pas le contexte du corps (absent des images « main seule »). */
const ctxNone = null as unknown as Ctx;

// Orientation : la personne est-elle de face ou de côté par rapport à la caméra ?
export function detectPlane(input: PoseInput): 'front' | 'side' | 'between' | null {
  const p = input as Frame;
  const c = ctx(p);
  const r = c.shW / c.torso;
  if (Math.abs(M.trunkLean(p, null, c)) > 50) return null; // couché / quadrupédie : on ne devine pas
  if (r > 0.42) return 'front';
  if (r < 0.24) return 'side';
  return 'between';
}

export function bodyVisible(p: PoseInput): boolean {
  const f = p as Frame;
  const need: BodyKey[] = ['shL', 'shR', 'hipL', 'hipR'];
  return need.every((k) => f[k].v > 0.5);
}

// ---------- Compteur de répétitions / maintien ----------
// Haut du mouvement : 85 % de la cible (la cible tient déjà compte du niveau du patient)
const TOP = 0.85;
// Répétition partielle : compte dès 35 % de la cible (marquée « partielle »). countPartial = false → ancien seuil de 60 %.
export const PARTIAL_MIN = 0.35,
  FULL_MIN = 0.6;
/** fn(ex) → false : exiger l'amplitude quasi complète pour cet exercice ; true / undefined : compter les partielles. */
export type PartialPolicy = (ex: TrackedExercise) => boolean | undefined;
let partialPolicy: PartialPolicy | null = null;
export const setPartialPolicy = (fn: PartialPolicy | null | undefined): void => {
  partialPolicy = typeof fn === 'function' ? fn : null;
};
export function partialMinFor(ex: TrackedExercise, spec: TrackSpec | undefined, opt?: number | boolean | null): number {
  if (typeof opt === 'number') return Math.max(0.25, Math.min(FULL_MIN, opt));
  if (opt === false) return FULL_MIN;
  let on = true;
  try {
    if (partialPolicy && partialPolicy(ex) === false) on = false;
  } catch {
    /* règle défaillante : on compte les partielles */
  }
  return on ? Math.max(0.25, Math.min(FULL_MIN, spec?.partialMin ?? PARTIAL_MIN)) : FULL_MIN;
}
const AGAIN_DROP = 0.55,
  AGAIN_RISE = 0.22;

/** Lecture d'un contrôle de qualité. */
export interface CheckReading {
  cue: string;
  metric: string;
  value: number;
  limit: number | undefined;
  kind: 'max' | 'min';
  relative: boolean;
  bad?: boolean;
}

/** Une répétition comptée. */
export interface RepRecord {
  n: number;
  full: boolean;
  dur: number;
  faults: string[];
  quality: number;
  peak: number;
  meas: {
    metric: string;
    peakValue: number;
    targetValue: number;
    romPct: number;
    minRepSec: number;
    checks: CheckReading[];
  };
}

/** État renvoyé à chaque image. */
export interface TrackStatus {
  phase: string;
  progress: number;
  reps?: number;
  holdSec?: number;
  guard?: boolean;
  value?: number;
  target?: number;
  side?: Side;
  faults?: string[];
  checks?: CheckReading[];
  range?: readonly [number | undefined, number | undefined];
  /** Segment mesuré trop incliné hors du plan de la caméra (ADR 0010) : consigne « Tournez-vous bien de profil ». */
  outOfPlane?: boolean;
  /** Inclinaison hors plan estimée (°). */
  tiltDeg?: number | null;
  /** Écarts à la cinématique de l'exercice constatés sur cette image (clés de consigne). */
  issues?: string[];
  /** Dernier mouvement non valide (non compté), pendant 2 s : clé de consigne. */
  rejected?: string;
  /** Nombre de mouvements non valides depuis le début de la série. */
  invalid?: number;
  /** Main : cadrage à corriger avant la calibration (clé de consigne : « handInView », « pl_handFarther ») ; tant qu'il
   *  est présent, le « zéro » n'est pas pris. */
  place?: string;
}

/** Mouvement assez ample pour être une répétition, mais qui ne respecte pas la cinématique de l'exercice : non compté. */
export interface RejectRecord {
  /** Raison = clé de consigne (CUES) : ce qu'il faut corriger. */
  reason: string;
  /** Toutes les raisons constatées. */
  reasons: string[];
  dur: number;
  peak: number;
}

export interface TrackSummary {
  mode: 'reps' | 'hold';
  reps: number;
  full: number;
  partial: number;
  /** Mouvements non valides (non comptés). */
  invalid: number;
  /** Nombre de mouvements non valides par raison. */
  rejected: Record<string, number>;
  holdSec: number;
  /** Qualité moyenne, les mouvements non valides comptant pour 0 : reflète la proportion de répétitions valides. */
  quality: number | null;
  faults: Record<string, number>;
  reps_detail: RepRecord[];
  rejects_detail: RejectRecord[];
}

export interface TrackerOptions {
  romFactor?: number;
  holdTarget?: number;
  onRep?: (rep: RepRecord) => void;
  /** Mouvement non valide (non compté) : la consigne `rec.reason` est aussi envoyée par onCue. */
  onReject?: (rec: RejectRecord) => void;
  onCue?: (cue: string) => void;
  side?: Side | null;
  partialMin?: number | boolean | undefined;
}

interface Snap {
  t: number;
  L: number;
  R: number;
  checks: Record<string, number>;
  leg?: number;
  v3?: Vec3 | null;
  /** Main : poignet (pixels), taille apparente, étiquette du modèle, face vue (palmSide2D). */
  w?: { x: number; y: number };
  sz?: number;
  lab?: 'L' | 'R' | null;
  ps?: number;
}

interface Base {
  L: number;
  R: number;
  checks: Record<string, number>;
}

interface Prog {
  pr: number;
  from: number;
  to: number;
  d?: number;
}

const noop = (): void => undefined;

/** Fermeture des doigts (hClose : 3D si disponible). */
const closeOf = (p: Frame): number => metric('hClose', p, null);

/** Main au départ (références des critères de validité). */
interface HandBase {
  f3: HandFrame3 | null;
  close: number;
  wrist: { x: number; y: number };
  size: number;
  kr: number;
  reach: number[];
  /** Face de la main vue au départ (signe de palmSide2D ; 0 = indéterminée, main de profil). */
  side2D?: number;
  /** Étiquette gauche / droite majoritaire au départ. */
  label?: 'L' | 'R' | null;
}
/** Image de la répétition la plus proche du contact (opposition) ou de la fermeture maximale (poing). */
interface HandPeak {
  gap: number;
  /** Opposition : temps (s) de contact avec chaque doigt (index → auriculaire). */
  touchT: number[];
  closeDrop: number;
  reach: number[];
}

// Une raison de non-validité est retenue si elle est constatée pendant ≥ 30 % du mouvement (et ≥ 0,2 s) : un point qui
// saute ou une image floue ne suffit pas ; une compensation qui accompagne tout le mouvement, si.
const ISSUE_SHARE = 0.3,
  ISSUE_MIN_S = 0.2;

// Main : départ (« zéro ») pris seulement main posée et immobile dans l'image : poignet qui bouge de moins de 12 % de la
// taille de la main et taille apparente stable (écart max − min ≤ 25 %) sur la fenêtre de calibration (une main qui entre dans le cadre,
// ou qui s'en approche, ne donne pas de zéro). Trou de détection > 0,7 s pendant la calibration (une ou deux images manquées sur un téléphone lent : toléré) : fenêtre reprise.
const CALIB_POS = 0.12,
  CALIB_SIZE = 0.25,
  CALIB_GAP_MS = 700,
  CALIB_HAND_MS = 800,
  CALIB_HAND_LATE_MS = 3000;
// Face de la main (paume / dos) vue dans l'image : décidée en 2D (palmSide2D, indépendant de la profondeur et de
// l'étiquette du modèle), avec hystérésis : un changement de face n'est retenu qu'après 0,3 s ; une image isolée de
// face opposée (alternance gauche / droite du modèle : les points sont alors placés en miroir) est du bruit.
const FACE_MIN = 0.3,
  FACE_HOLD_MS = 300;
// Main au repos : immobile ≥ 0,8 s (variation de la mesure ≤ 25 % de l'amplitude visée : tremblement des points réels) → nouveau zéro (dérive de
// posture, zéro pris un peu de travers) ; faux départ (immobile ≥ 1 s sans jamais atteindre l'amplitude minimale) :
// retour au repos sans verdict.
const STILL_MS = 800,
  STILL_FALSE_MS = 1000,
  STILL_TOL = 0.25;
// Mesure en valeur absolue (poignet) : main immobile ≥ 3 s (+ 1 s par seconde de tenue prescrite) loin du zéro = c'est sa
// position de repos (zéro pris pendant une extension tenue) → nouveau zéro, sans verdict.
const STILL_LONG_MS = 3000;
const LOST_MS = 1500;

export class Tracker {
  forceSide: Side | null;
  ex: TrackedExercise;
  mode: 'reps' | 'hold';
  spec: TrackSpec;
  rom: number;
  holdTarget: number;
  pMin: number;
  partialRun: number;
  onRep: (rep: RepRecord) => void;
  onCue: (cue: string) => void;
  calib: Snap[];
  base: Base | null;
  side: Side | null;
  reps: number;
  full: number;
  partial: number;
  repLog: RepRecord[];
  state: string;
  peak: number;
  p: number;
  topSince: number;
  repStart: number;
  repFaults: Set<string>;
  violation: Record<string, number>;
  holdSec: number;
  lastT: number;
  worstFrame: unknown;
  faultCount: Record<string, number>;
  lastChecks: CheckReading[];
  repWorst: Record<string, CheckReading>;
  peakVal: number | null;
  ckHist: Record<string, number[]>;
  // état interne, initialisé au fil du mouvement
  calibBest: { sd: number; win: Snap[] } | null = null;
  calibT0 = 0;
  guardMs = 0;
  guardT: number | null = null;
  legLen0: number | undefined = undefined;
  noiseP = 0;
  base3: Vec3 | null = null;
  tilt3: number | null = null;
  u = 0;
  lowT = 0;
  q: number | null = null;
  lowAcc = 0;
  lowQ: number | null = null;
  p0: number | null = null;
  restT = 0;
  floor: number | null = null;
  peakU = 0;
  moveStart = 0;
  highMs = 0;
  topOk = false;
  lowStart = 0;
  lowPts: [number, number][] = [];
  lowMid = 0;
  voided = 0;
  // validité de la répétition (cinématique propre à l'exercice)
  planeKey: string;
  valid: ValidSpec & { hand?: HandKind };
  onReject: (rec: RejectRecord) => void;
  mm: MoveMatcher | null = null;
  hb: HandBase | null = null;
  rv: Record<string, number> = {};
  rvT = 0;
  hPeak: HandPeak | null = null;
  lastFinger: number | null = null;
  rejectLog: RejectRecord[] = [];
  invalid = 0;
  rejectedCount: Record<string, number> = {};
  lastReject: { reason: string; t: number } | null = null;
  holdBad = 0;
  lastRepT = -1e9;
  issuesNow: string[] = [];
  ckRest: Record<string, number> = {};
  badPostureT = -1e9;
  restBad: Record<string, number> = {};
  // main : face vue (hystérésis), image dont l'orientation est fiable, références du repos et de la répétition en cours
  facing = { turned: false, ms: 0, ok: true };
  restWrist: { x: number; y: number } | null = null;
  repWrist: { x: number; y: number } | null = null;
  restClose: number | null = null;
  repClose: number | null = null;
  /** Main au repos : [t, écart signé brut au zéro] des ~1,2 dernières secondes (immobilité). */
  stillPts: [number, number][] = [];
  /** Cadrage de la main à corriger avant la calibration. */
  place: string | undefined = undefined;

  constructor(
    ex: TrackedExercise,
    planeKey: string,
    {
      romFactor = 1,
      holdTarget = 0,
      onRep = noop,
      onReject = noop,
      onCue = noop,
      side = null,
      partialMin,
    }: TrackerOptions = {},
  ) {
    this.forceSide = side; // 'L' | 'R' : côté travaillé choisi par le patient
    this.ex = ex;
    this.mode = ex.track.mode;
    this.spec = ex.track.planes[planeKey] as TrackSpec;
    this.planeKey = planeKey;
    this.valid = validFor(this.spec);
    this.onReject = onReject;
    // forme du mouvement comparée à la démonstration (corps, vue du schéma = vue suivie)
    const fig = ex.fig as { view?: string; frames?: unknown } | null | undefined;
    if (fig?.frames && (planeKey === 'side' || planeKey === 'front') && (fig.view || 'side') === planeKey) {
      if (this.valid.shape !== false) {
        try {
          const m = new MoveMatcher(ex as unknown as MatchExercise);
          this.mm = m.usable ? m : null;
        } catch {
          this.mm = null; // schéma incomplet : pas de contrôle de forme
        }
      }
    }
    this.rom = romFactor;
    this.holdTarget = holdTarget;
    this.pMin = partialMinFor(ex, this.spec, partialMin);
    this.partialRun = 0;
    this.onRep = onRep;
    this.onCue = onCue;
    this.calib = [];
    this.base = null;
    this.side = null;
    this.reps = 0;
    this.full = 0;
    this.partial = 0;
    this.repLog = [];
    this.state = 'rest';
    this.peak = 0;
    this.p = 0;
    this.topSince = 0;
    this.repStart = 0;
    this.repFaults = new Set();
    this.violation = {};
    this.holdSec = 0;
    this.lastT = 0;
    this.worstFrame = null;
    this.faultCount = {};
    this.lastChecks = [];
    this.repWorst = {};
    this.peakVal = null;
    this.ckHist = {};
  }

  get calibrated(): boolean {
    return !!this.base;
  }

  valueFor(p: PoseInput, side: SideArg): number {
    const s = this.spec;
    let v = metric(s.metric, p, side, { both: s.both, legLen0: this.legLen0 });
    if (s.abs) v = Math.abs(v);
    return v;
  }

  /** Analyse une image ; avec des sources 3D (worldLandmarks, longueurs calibrées), signale l'inclinaison hors plan. */
  update(input: PoseInput, t: number): TrackStatus {
    this.issuesNow = [];
    let st = this.step(input, t);
    if (this.issuesNow.length) st = { ...st, issues: this.issuesNow };
    if (this.invalid) st = { ...st, invalid: this.invalid };
    if (this.lastReject && t - this.lastReject.t < 2000) st = { ...st, rejected: this.lastReject.reason };
    if (this.place && !this.base) st = { ...st, place: this.place };
    const q = metricOutOfPlane(this.spec.metric, input, this.side);
    return q && q.tiltDeg !== null ? { ...st, outOfPlane: q.outOfPlane, tiltDeg: q.tiltDeg } : st;
  }

  // ---------- Validité de la répétition ----------
  /** Main de référence (départ) pour les critères de validité. */
  private handBase(p: Frame): HandBase | null {
    const h = p.hand;
    if (!h) return null;
    const use3 = !!p.hand3;
    return {
      f3: p.hand3 ? handFrame3(p.hand3) : null,
      close: closeOf(p),
      wrist: { x: (h[0] as HandPt).x, y: (h[0] as HandPt).y },
      size: handSize2D(h),
      kr: knuckleRatio2D(h),
      reach: tipReach(p.hand3 || h, use3),
    };
  }

  /** Face de la main vue (paume / dos) par rapport au départ, avec hystérésis, et fiabilité de l'orientation de cette
   *  image : étiquette du modèle différente de celle du départ, face 2D qui contredit l'état retenu (image isolée), ou
   *  repère 3D dont la normale contredit la face vue en 2D → image non fiable pour les critères d'orientation. */
  private updateFacing(p: Frame, dt: number): void {
    const hb = this.hb,
      h = p.hand;
    const F = this.facing;
    if (!hb || !h) return;
    const ps = palmSide2D(h);
    // face lisible en 2D : ligne des jointures assez large dans l'image (sinon main de profil : direction bruitée)
    const clear = Math.abs(ps) >= FACE_MIN && knuckleRatio2D(h) >= 0.3;
    const labelOk = !(p.label && hb.label && p.label !== hb.label);
    let ok = labelOk;
    if (hb.side2D && clear) {
      const flipped = ps * hb.side2D < 0;
      if (labelOk) {
        if (flipped !== F.turned) {
          F.ms += dt * 1000;
          if (F.ms >= FACE_HOLD_MS) {
            F.turned = flipped;
            F.ms = 0;
          }
        } else F.ms = 0;
      }
      if (flipped !== F.turned) ok = false;
    }
    if (ok && clear && p.hand3) {
      const f3 = handFrame3(p.hand3);
      if (f3.ok && Math.abs(f3.n.z) > 0.3 && Math.sign(f3.n.z) !== Math.sign(ps)) ok = false;
    }
    F.ok = ok;
  }

  /** Écarts à la cinématique de l'exercice sur l'image `p` (clés de consigne ; vide = image conforme). */
  frameIssues(input: PoseInput, side: Side): string[] {
    const p = input as Frame;
    const V = this.valid;
    const out: string[] = [];
    const add = (k: string): void => {
      if (!out.includes(k)) out.push(k);
    };
    if (p.hand) {
      const hb = this.hb;
      if (!hb) return out;
      const h = p.hand;
      // Avant-bras immobile : déplacement du poignet PENDANT la répétition, mesuré depuis la position de repos qui la
      // précède (pas depuis la calibration : la main dérive lentement au fil de la série, ce n'est pas une faute)
      const wRef = (this.state === 'moving' && this.repWrist) || hb.wrist;
      if (!isNil(V.wristMoveMax) && dist(h[0] as HandPt, wRef) / hb.size > V.wristMoveMax) add('forearmStill');
      // 2D : la projection d'une main qui sort du plan de l'image change les distances apparentes → tolérance × 1,5 ;
      // main vue dans l'axe (pronation-supination) : fermeture non mesurable en 2D, critère seulement en 3D
      const closeTol = p.hand3 ? V.closeMax : V.hand === 'pronSup' ? undefined : (V.closeMax ?? 0) * 1.5;
      const cRef = this.state === 'moving' && this.repClose !== null ? this.repClose : hb.close;
      if (!isNil(V.closeMax) && !isNil(closeTol) && Math.abs(closeOf(p) - cRef) > closeTol)
        add(V.hand === 'wristFE' || V.hand === 'wristDev' ? 'fingersRelax' : 'fingersStill');
      // main retournée (dos vers la caméra au lieu de la paume, ou l'inverse), décidé en 2D avec hystérésis
      if (this.facing.turned && !isNil(V.facingMin)) add('palmToCam');
      // image dont l'orientation n'est pas fiable (chiralité qui alterne, points 3D en miroir de l'image) : aucun
      // critère d'orientation 3D sur cette image (ni faute, ni conformité)
      const f3 = p.hand3 && this.facing.ok ? handFrame3(p.hand3) : null;
      if (f3?.ok && hb.f3?.ok) {
        const m = handMotion(hb.f3, f3);
        const share = V.offAxisShare ?? 0.7;
        if (V.hand === 'wristFE' && !isNil(V.offAxisMax) && Math.abs(m.dev) > V.offAxisMax)
          if (Math.abs(m.dev) > share * Math.abs(m.flex)) add('wristFlexOnly');
        if (V.hand === 'wristDev' && !isNil(V.offAxisMax) && Math.abs(m.flex) > V.offAxisMax)
          if (Math.abs(m.flex) > share * Math.abs(m.dev)) add('wristDevOnly');
        if (!isNil(V.twistMax) && Math.abs(m.twist) > V.twistMax) add('forearmStill');
        if (!isNil(V.swingMax) && m.swing > V.swingMax) add('rotateOnly');
        if (!isNil(V.turnMax) && m.turn > V.turnMax) add('palmToCam');
        if (!isNil(V.axisCamMin)) {
          // le mouvement doit se faire dans le plan de l'image : son axe de rotation pointe vers la caméra
          const axis = V.hand === 'wristFE' ? f3.w : V.hand === 'wristDev' ? f3.n : f3.u;
          if (towardCamera(axis) < V.axisCamMin)
            add(V.hand === 'pronSup' ? 'fistToCam' : V.hand === 'wristDev' ? 'handFlatToCam' : 'handSideOn');
        }
        if (!isNil(V.facingMin) && towardCamera(f3.n) < V.facingMin) add('palmToCam');
      } else if (this.facing.ok && !p.hand3) {
        // 2D seule : rotation de la main estimée par la largeur apparente des jointures (points 3D présents mais
        // dégénérés : image non jugée sur l'orientation, la largeur 2D des jointures dépend alors de la vue)
        const kr = knuckleRatio2D(h);
        if (!isNil(V.rollMax2D) && Math.abs(kr - hb.kr) > V.rollMax2D) add('forearmStill');
        if (!isNil(V.rollMin2D) && hb.kr > 0.2 && kr < V.rollMin2D * hb.kr) add('palmToCam');
        // poignet filmé à plat (vu du dessus) au lieu de côté : la flexion se fait vers la caméra, l'angle 2D est faux
        if (V.hand === 'wristFE' && hb.kr > 0.6) add('handSideOn');
      }
      return out;
    }
    // Corps : orientation demandée (profil / face) et mesure fiable (inclinaison hors plan, ADR 0010)
    const pk = this.planeKey;
    if (pk === 'side' || pk === 'front') {
      const dp = detectPlane(p);
      if (pk === 'side' && dp === 'front') add('turnSide');
      if (pk === 'front' && dp === 'side') add('turnFront');
      const q = metricOutOfPlane(this.spec.metric, p, side);
      if (q?.outOfPlane) add(pk === 'front' ? 'turnFront' : 'turnSide');
    }
    return out;
  }

  /** Raisons pour lesquelles la répétition qui se termine n'est pas valide (vide = valide). */
  private verdict(dur: number, t: number): string[] {
    const s = this.spec,
      V = this.valid;
    const why = Object.entries(this.rv)
      .filter(([, sec]) => sec >= Math.max(ISSUE_MIN_S, ISSUE_SHARE * this.rvT))
      .sort((a, b) => b[1] - a[1])
      .map(([k]) => k);
    const minSec = V.minSec ?? (s.minRepSec ? 0.35 * s.minRepSec : 0);
    if (dur < minSec) why.push('slow');
    const maxSec = V.maxSec ?? 15 + 2.5 * (s.holdTop || 0) + 2 * (s.minRepSec || 1);
    if ((t - this.moveStart) / 1000 > maxSec) why.push('tooLong');
    const hp = this.hPeak;
    if (V.hand === 'thumbOpp' && !isNil(V.contactMax)) {
      // doigt(s) touché(s) = contact le plus long pendant la répétition (le pouce peut frôler un doigt en passant)
      const tt = hp?.touchT ?? [];
      const most = Math.max(0, ...tt);
      const touched = most > 0 ? tt.map((x, i) => (x >= 0.5 * most ? i : -1)).filter((i) => i >= 0) : [];
      if (!touched.length) why.push('touchTip');
      else {
        const last = this.lastFinger;
        const cand = V.successive && last !== null ? touched.filter((i) => i !== last) : touched;
        if (!cand.length) why.push('nextFinger');
        else {
          const pick = cand
            .slice()
            .sort((a, b) => (last === null ? tt[b]! - tt[a]! : Math.abs(a - last) - Math.abs(b - last)))[0] as number;
          this.lastFinger = pick;
        }
      }
    }
    if (V.hand === 'grip' && !isNil(V.evenMin) && hp && this.hb) {
      const drop = this.hb.reach.map((r0, i) => r0 - (hp.reach[i] ?? r0));
      const mean = drop.reduce((a, b) => a + b, 0) / drop.length;
      if (mean > 0.1 && Math.min(...drop) < V.evenMin * mean) why.push('allFingers');
    }
    return [...new Set(why)];
  }

  /** Suit, pendant le mouvement, l'image la plus proche du contact / de la fermeture maximale. */
  private trackHandPeak(p: Frame, dt: number): void {
    const h = p.hand;
    if (!h) return;
    const use3 = !!p.hand3;
    const src = p.hand3 || h;
    const V = this.valid;
    if (V.hand === 'thumbOpp') {
      const gaps = thumbGaps(src, use3);
      const hpk = (this.hPeak ??= { gap: Infinity, touchT: [0, 0, 0, 0], closeDrop: 0, reach: [] });
      hpk.gap = Math.min(hpk.gap, ...gaps);
      // une image compte au moins pour 1/30 s (première image du contact : dt peut être nul)
      for (const i of touchedFingers(gaps, V.contactMax ?? 0.35))
        hpk.touchT[i] = (hpk.touchT[i] ?? 0) + Math.max(dt, 1 / 30);
    } else if (V.hand === 'grip' && this.hb) {
      const reach = tipReach(src, use3);
      const drop = this.hb.reach.reduce((a, r0, i) => a + r0 - (reach[i] ?? r0), 0) / reach.length;
      if (!this.hPeak || drop > this.hPeak.closeDrop) this.hPeak = { gap: 0, touchT: [], closeDrop: drop, reach };
    }
  }

  /** Main : durée (ms) et moyenne de l'écart brut au zéro sur la fin de la série d'images où la mesure varie de moins de
   *  `tol` (main immobile). */
  private stillSeg(tol: number): { ms: number; mean: number } {
    const pts = this.stillPts;
    if (pts.length < 4) return { ms: 0, mean: 0 };
    const tEnd = (pts[pts.length - 1] as [number, number])[0];
    let lo = Infinity,
      hi = -Infinity,
      sum = 0,
      n = 0,
      t0 = tEnd;
    for (let i = pts.length - 1; i >= 0; i--) {
      const [ti, x] = pts[i] as [number, number];
      const nlo = Math.min(lo, x),
        nhi = Math.max(hi, x);
      if (nhi - nlo > tol) break;
      lo = nlo;
      hi = nhi;
      sum += x;
      n++;
      t0 = ti;
    }
    return n >= 4 ? { ms: tEnd - t0, mean: sum / n } : { ms: 0, mean: 0 };
  }

  /** Main immobile : nouveau zéro à la position actuelle (écart brut moyen `mean`) et nouvelle référence de la main. */
  private rezero(p: Frame, side: Side, mean: number, cur3: Vec3 | null): void {
    const s = this.spec;
    const base = this.base as Base;
    let b = base[side] + mean;
    if (s.angular) b = ((b + 540) % 360) - 180;
    base[side] = b;
    // direction 3D de départ (correction d'une main filmée de biais) : reprise seulement si le repos a nettement changé
    // (une seule image 3D est bruitée ; la direction moyenne de la calibration reste meilleure pour un petit écart)
    if (cur3 && Math.abs(mean) >= 0.2 * Math.abs(s.delta as number) * this.rom) this.base3 = cur3;
    this.stillPts = [];
    this.p = 0;
    this.u = 0;
    this.q = null;
    this.lowT = 0;
    this.lowAcc = 0;
    this.lowQ = null;
    const nb = this.handBase(p),
      hb = this.hb;
    if (nb && hb) {
      hb.wrist = nb.wrist;
      hb.close = nb.close;
      hb.kr = nb.kr;
      hb.size = nb.size;
      hb.reach = nb.reach;
      if (nb.f3?.ok && this.facing.ok && !this.facing.turned) hb.f3 = nb.f3;
      this.restWrist = { ...nb.wrist };
      this.restClose = nb.close;
    }
  }

  /** Fin d'un mouvement sans verdict (faux départ, main perdue, nouveau zéro) : retour au repos. */
  private abortMove(t: number): void {
    this.state = 'rest';
    this.peak = 0;
    this.topSince = 0;
    this.topOk = false;
    this.lowStart = 0;
    this.rv = {};
    this.rvT = 0;
    this.hPeak = null;
    this.floor = null;
    this.restT = t;
  }

  private reject(reasons: string[], dur: number): void {
    const rec: RejectRecord = {
      reason: reasons[0] as string,
      reasons,
      dur: +dur.toFixed(1),
      peak: +this.peak.toFixed(2),
    };
    this.invalid++;
    this.rejectLog.push(rec);
    for (const r of reasons) this.rejectedCount[r] = (this.rejectedCount[r] || 0) + 1;
    this.lastReject = { reason: rec.reason, t: this.lastT };
    this.onCue(rec.reason);
    this.onReject(rec);
  }

  private step(input: PoseInput, t: number): TrackStatus {
    const p = input as Frame;
    const prevT = this.lastT;
    const dt = this.lastT ? Math.min(0.2, (t - this.lastT) / 1000) : 0;
    this.lastT = t;
    const s = this.spec;
    if (!this.side) this.side = this.forceSide || (p.hand ? 'R' : visibleSide(p));
    // main perdue plus de 0,7 s : la fenêtre d'immobilité est reprise (le Tracker, lui, n'est jamais réinitialisé)
    if (p.hand && prevT && t - prevT > CALIB_GAP_MS) this.stillPts = [];

    // Forme du mouvement comparée à la démonstration : suivie dès la première image (2 s d'observation avant de conclure)
    if (this.mm && !p.hand) this.mm.update(p, t, { progressing: this.state === 'moving' || t - this.lastRepT < 10000 });

    // Calibration : ~0,6 s immobile en position de départ.
    // Fenêtres mesurées en TEMPS (et non en nombre d'images) : même comportement à 30 images/s (ordinateur) qu'à 10–18
    // analyses/s (téléphone) — avant, 18 images à 10/s faisaient attendre 1,8 s et l'arrêt entre deux répétitions n'était plus vu.
    if (!this.base) {
      // Main : pas de « zéro » tant que la main entière n'est pas dans l'image avec une marge (une main qui entre dans le
      // cadre, ou coupée par un bord, donnerait une position de départ fausse) ; trou de détection : fenêtre reprise
      if (p.hand) {
        const place = p.view ? handFraming(p.hand, p.view.w, p.view.h) : null;
        this.place = place ?? undefined;
        if (place || (prevT && t - prevT > CALIB_GAP_MS)) {
          this.calib = [];
          this.calibBest = null;
          this.calibT0 = 0;
        }
        if (place) return { phase: 'calibrating', progress: 0, reps: 0, holdSec: 0 };
      }
      // position de départ exigée (« guard », ex. main ouverte) : pas de « zéro » pris sur un poing fermé
      if (s.guard) {
        const gv = metric(s.guard.m, p, this.side);
        if ((!isNil(s.guard.min) && gv < s.guard.min) || (!isNil(s.guard.max) && gv > s.guard.max)) {
          this.calib = [];
          this.calibBest = null;
          this.calibT0 = 0;
          this.guardMs = this.guardMs + dt * 1000;
          return { phase: 'calibrating', progress: 0, reps: 0, holdSec: 0, guard: this.guardMs >= 400 };
        }
        this.guardMs = 0;
      }
      const snap: Snap = { t, L: this.valueFor(p, 'L'), R: this.valueFor(p, 'R'), checks: {} };
      if (!this.calibT0) this.calibT0 = t;
      for (const ck of s.checks || []) if (ck.rel) snap.checks[ck.m] = metric(ck.m, p, this.side);
      if (!p.hand) snap.leg = metric('legLen', p, null);
      else {
        snap.v3 = handDir3(s.metric, p); // direction 3D de départ (main filmée de biais)
        const w0 = p.hand[0] as HandPt;
        snap.w = { x: w0.x, y: w0.y };
        snap.sz = handSize2D(p.hand);
        snap.lab = p.label ?? null;
        snap.ps = palmSide2D(p.hand);
      }
      this.calib.push(snap);
      // départ immobile : les 18 dernières images doivent être stables (sinon le « zéro » serait pris en plein mouvement) ;
      // après ~4 s sans stabilité, on calibre quand même sur les dernières images
      // fenêtre glissante la plus courte qui couvre ≥ 0,54 s avec ≥ 8 mesures (= 18 images à 30 images/s, comme avant)
      // main, mesure en valeur absolue (poignet) : fenêtre de 0,8 s (une extension tenue une demi-seconde au premier
      // mouvement ne doit pas devenir le zéro : en valeur absolue, rien ne permettrait ensuite de le corriger)
      const longCalib = !!p.hand && !!s.absRel;
      const winMs = longCalib ? CALIB_HAND_MS : 540;
      while (this.calib.length > 8 && t - (this.calib[1] as Snap).t >= winMs) this.calib.shift();
      const full = this.calib.length >= 8 && t - (this.calib[0] as Snap).t >= winMs; // fenêtre pleine : ≥ 0,54 s et ≥ 8 mesures
      const late = t - this.calibT0 > (longCalib ? CALIB_HAND_LATE_MS : 1450); // ~1,5 s sans stabilité (poignet : 3 s)
      const tol =
        s.calibTol ??
        (this.mode === 'hold'
          ? Math.abs((s.max ?? 0) - (s.min ?? 0)) * 0.5 || 10
          : s.rel
            ? Math.abs(s.delta as number) * 0.22
            : Math.abs((s.to ?? 0) - (s.from ?? 0)) * 0.15 || 10);
      // stabilité = écart-type (robuste au tremblement des points, contrairement à l'écart max − min)
      const sd = (k: Side): number => {
        let v = this.calib.map((x) => x[k]).filter(Number.isFinite);
        if (!v.length) return NaN;
        if (s.angular) {
          const r = v[0] as number;
          v = v.map((x) => ((x - r + 540) % 360) - 180);
        }
        const m = v.reduce((a, b) => a + b, 0) / v.length;
        return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
      };
      // main : posée et immobile dans l'image (poignet fixe, taille apparente stable) sur toute la fenêtre
      const posOk = ((): boolean => {
        if (!p.hand) return true;
        const ws = this.calib.filter((x) => x.w && x.sz);
        if (ws.length < this.calib.length || !ws.length) return false;
        const n = ws.length;
        const mx = ws.reduce((a, x) => a + (x.w as { x: number }).x, 0) / n,
          my = ws.reduce((a, x) => a + (x.w as { y: number }).y, 0) / n,
          ms = ws.reduce((a, x) => a + (x.sz as number), 0) / n;
        const spread = Math.max(...ws.map((x) => dist(x.w as { x: number; y: number }, { x: mx, y: my })));
        const szs = ws.map((x) => x.sz as number);
        return spread <= CALIB_POS * ms && Math.max(...szs) - Math.min(...szs) <= CALIB_SIZE * ms;
      })();
      if (full && posOk) {
        const d = sd('L');
        // poignet : fenêtre de repli seulement si la mesure y était presque stable (pas un mouvement lent)
        const near = !longCalib || !Number.isFinite(d) || d * 2 <= 1.5 * tol;
        if (near && (!this.calibBest || d < this.calibBest.sd)) this.calibBest = { sd: d, win: this.calib.slice() };
      }
      const stable = full && posOk && (!Number.isFinite(sd('L')) || sd('L') * 2 <= tol);
      // sans moment parfaitement immobile : fenêtre la plus stable des ~1,5 premières secondes (le patient est en position de départ)
      if (full && !stable && late && this.calibBest) this.calib = this.calibBest.win;
      // main : jamais de « zéro » sur une fenêtre où la main bougeait dans l'image (pas de fenêtre de repli sans elle)
      if (full && (stable || (late && (!p.hand || !!this.calibBest)))) {
        const avg = (f: (x: Snap) => number): number => this.calib.reduce((a, x) => a + f(x), 0) / this.calib.length;
        // angles : moyenne circulaire (179° et −179° → 180°, pas 0°)
        const cavg = (f: (x: Snap) => number): number =>
          deg(
            Math.atan2(
              avg((x) => Math.sin(f(x) / 57.29578)),
              avg((x) => Math.cos(f(x) / 57.29578)),
            ),
          );
        const A = s.angular ? cavg : avg;
        // longueur de jambe au départ (référence d'échelle de « hipDrop ») : la base est recalculée avec cette échelle
        if (s.metric === 'hipDrop') {
          const leg0 = avg((x) => x.leg as number);
          this.legLen0 = leg0;
          this.calib = this.calib.map((x) => ({
            ...x,
            L: (x.L * (x.leg as number)) / leg0,
            R: (x.R * (x.leg as number)) / leg0,
          }));
        }
        const base: Base = { L: A((x) => x.L), R: A((x) => x.R), checks: {} };
        this.base = base;
        this.hb = this.handBase(p);
        if (this.hb) {
          // face vue au départ (paume / dos) et étiquette majoritaire du modèle : références de l'orientation
          const pss = this.calib.map((x) => x.ps ?? 0);
          const mps = pss.reduce((a, b) => a + b, 0) / (pss.length || 1);
          this.hb.side2D = Math.abs(mps) >= FACE_MIN ? Math.sign(mps) : 0;
          // étiquette de référence : la main prescrite (côté travaillé), sinon l'étiquette majoritaire du départ
          const labs = this.calib.map((x) => x.lab).filter((l): l is 'L' | 'R' => !!l);
          const nL = labs.filter((l) => l === 'L').length;
          this.hb.label =
            labs.length && this.forceSide
              ? this.forceSide
              : labs.length
                ? nL * 2 > labs.length
                  ? 'L'
                  : nL * 2 < labs.length
                    ? 'R'
                    : null
                : null;
          // repère 3D de départ pris sur une image à l'étiquette inversée : non fiable, repris au premier repos fiable
          if (p.label && this.hb.label && p.label !== this.hb.label) this.hb.f3 = null;
          this.facing = { turned: false, ms: 0, ok: true };
          this.restWrist = { ...this.hb.wrist };
          this.restClose = this.hb.close;
        }
        this.place = undefined;
        // tremblement mesuré au repos (en fraction de l'amplitude visée) : lissage adapté à la caméra et à la lumière
        const span = s.rel ? Math.abs(s.delta as number) * this.rom : Math.abs((s.to ?? 0) - (s.from ?? 0)) * this.rom;
        const sdv = sd(this.side || 'L');
        this.noiseP = span && Number.isFinite(sdv) ? sdv / span : 0;
        for (const ck of s.checks || []) if (ck.rel) base.checks[ck.m] = avg((x) => x.checks[ck.m] as number);
        const v3 = this.calib.map((x) => x.v3).filter((v): v is Vec3 => !!v);
        if (v3.length >= this.calib.length / 2)
          this.base3 = unit3({
            x: v3.reduce((a, v) => a + v.x, 0),
            y: v3.reduce((a, v) => a + v.y, 0),
            z: v3.reduce((a, v) => a + v.z, 0),
          });
      }
      return { phase: 'calibrating', progress: 0, reps: 0, holdSec: 0 };
    }

    const base = this.base;
    if (p.hand) {
      // main perdue longtemps (≥ 1,5 s : sortie du cadre, téléphone déplacé) : le mouvement en cours n'est pas jugé et les
      // références de position (poignet, taille, doigts) sont reprises sur la main retrouvée ; le compte est conservé
      if (prevT && t - prevT >= LOST_MS) {
        if (this.state === 'moving') this.abortMove(t);
        const nb = this.handBase(p);
        if (nb && this.hb) {
          this.hb.wrist = nb.wrist;
          this.hb.size = nb.size;
          this.hb.close = nb.close;
          this.hb.kr = nb.kr;
          this.restWrist = { ...nb.wrist };
          this.restClose = nb.close;
        }
      }
      this.updateFacing(p, dt);
    }
    // Choix du côté : 'auto' = côté qui bouge le plus, sinon côté le plus visible
    let side = this.side;
    let v: number;
    // main : angle 3D entre la direction de départ et la direction actuelle (corrige une main filmée de biais)
    const cur3 = this.base3 ? handDir3(s.metric, p) : null;
    const a3 = cur3 && this.base3 ? angle3(this.base3, cur3) : null;
    this.tilt3 = a3;
    const prog = (val: number, sd: Side): Prog => {
      if (s.rel && (s.angular || s.absRel)) {
        // écart à la position de départ ; angulaire : ramené entre −180 et 180 ; absRel : dans un sens ou dans l'autre
        let d = val - base[sd];
        if (s.angular) {
          d = ((d + 540) % 360) - 180;
          if (!isNil(a3)) d = tiltCorrect(d, a3);
        }
        if (s.absRel) d = Math.abs(d);
        const span = (s.absRel ? Math.abs(s.delta as number) : (s.delta as number)) * this.rom;
        return { pr: d / (span || 1), from: 0, to: span, d };
      }
      const from = s.rel ? base[sd] : (s.from as number);
      const to = s.rel
        ? base[sd] + (s.delta as number) * this.rom
        : (s.from as number) + ((s.to as number) - (s.from as number)) * this.rom;
      return { pr: (val - from) / (to - from || 1), from, to };
    };
    if (s.side === 'auto' && !this.forceSide) {
      const vL = this.valueFor(p, 'L'),
        vR = this.valueFor(p, 'R');
      const a = prog(vL, 'L').pr,
        b = prog(vR, 'R').pr;
      side = a >= b ? 'L' : 'R';
      v = side === 'L' ? vL : vR;
    } else v = this.valueFor(p, side);
    const sideNow = side as Side;

    // Contrôles de qualité
    const faults: string[] = [],
      checksNow: CheckReading[] = [],
      rejectNow: string[] = [];
    for (const ck of s.checks || []) {
      let m = metric(ck.m, p, s.both && ck.m === 'kneeValgus' ? null : sideNow);
      if (ck.rel) m -= base.checks[ck.m] ?? 0;
      const signed = m;
      if (ck.abs) m = Math.abs(m);
      // médiane glissante (5 images) : un point qui saute une image ne déclenche pas de faute
      const hist = (this.ckHist[ck.cue + ck.m] = (this.ckHist[ck.cue + ck.m] || [])
        .concat(Number.isFinite(m) ? [m] : [])
        .slice(-5));
      if (hist.length) m = hist.slice().sort((x, y) => x - y)[hist.length >> 1] as number;
      const bad = (!isNil(ck.max) && m > ck.max) || (!isNil(ck.min) && m < ck.min);
      const active = this.mode === 'hold' || this.state !== 'rest';
      // compensation majeure (contrôle avec limite `reject`) tenue ≥ 0,35 s pendant le repos qui précède la répétition
      if (!isNil(ck.reject) && this.state === 'rest' && bad) this.restBad[ck.cue] = (this.restBad[ck.cue] ?? 0) + dt;
      checksNow.push({
        cue: ck.cue,
        metric: ck.m,
        value: +m.toFixed(!isNil(ck.max) && Math.abs(ck.max) < 2 ? 3 : 1),
        limit: ck.max ?? ck.min,
        kind: !isNil(ck.max) ? 'max' : 'min',
        relative: !!ck.rel,
        bad,
      });
      if (active) {
        const w = this.repWorst[ck.cue];
        const worse = !w || (!isNil(ck.max) ? m > w.value : m < w.value);
        if (worse)
          this.repWorst[ck.cue] = {
            cue: ck.cue,
            metric: ck.m,
            value: +m.toFixed(3),
            limit: ck.max ?? ck.min,
            kind: !isNil(ck.max) ? 'max' : 'min',
            relative: !!ck.rel,
          };
      }
      this.violation[ck.cue] = bad && active ? (this.violation[ck.cue] || 0) + dt : 0;
      if ((this.violation[ck.cue] as number) >= 0.35) faults.push(ck.cue);
      // compensation qui change la nature du mouvement : la répétition ne comptera pas
      const rj = ck.reject ?? (ck.rel && !isNil(ck.max) ? 2 * ck.max : undefined);
      if (!isNil(rj) && (!isNil(ck.max) ? m > rj : m < rj)) rejectNow.push(ck.cue);
      // segment qui doit rester immobile (contrôle relatif) : son déplacement PENDANT la répétition, mesuré depuis la
      // dernière position de repos (la référence de départ peut avoir été reprise dans une autre posture)
      if (ck.rel && !isNil(ck.max) && Number.isFinite(signed)) {
        const key = ck.cue + ck.m;
        if (this.state === 'rest') this.ckRest[key] = signed;
        else if (!isNil(this.ckRest[key])) {
          const dev = signed - (this.ckRest[key] as number);
          if ((ck.abs ? Math.abs(dev) : dev) > (rj ?? 2 * ck.max)) rejectNow.push(ck.cue);
        }
      }
    }
    for (const f of faults) {
      this.repFaults.add(f);
      this.onCue(f);
    }
    this.lastChecks = checksNow;
    // Cinématique de l'exercice sur cette image : orientation, mesure fiable, compensations, forme du mouvement
    const issues = [...this.frameIssues(p, sideNow), ...rejectNow];
    if (this.mm && !p.hand && this.mm.state.status === 'wrong') issues.push('wrongMove');
    this.issuesNow = [...new Set(issues)];

    if (this.mode === 'hold') {
      if (s.rel) v = prog(v, sideNow).d ?? v - base[sideNow]; // maintien relatif : écart à la position de départ
      // position tenue hors critères (mauvaise orientation, compensation) : ce temps ne compte pas
      this.holdBad = this.issuesNow.length ? this.holdBad + dt : 0;
      const invalidHold = this.holdBad >= 0.35;
      if (invalidHold) this.onCue(this.issuesNow[0] as string);
      const ok = v >= (s.min as number) && v <= (s.max as number) && faults.length === 0 && !invalidHold;
      if (ok) this.holdSec += dt;
      else if (this.holdSec > 0.5 && !faults.length && !invalidHold) this.onCue('holdIt');
      for (const f of faults) this.faultCount[f] = (this.faultCount[f] || 0) + dt;
      return {
        phase: ok ? 'holding' : 'adjust',
        value: v,
        side: sideNow,
        progress: ok ? 1 : 0,
        holdSec: this.holdSec,
        faults,
        checks: checksNow,
        range: [s.min, s.max],
      };
    }

    // Mode répétitions
    // Condition à respecter pendant toute la répétition (« guard », ex. opposition du pouce : la main reste ouverte, hClose ≥ 1,15).
    // Un poing fermé amène le bout du pouce à côté des doigts repliés sans contact pulpe à pulpe : la mesure seule le prendrait
    // pour une opposition. Une répétition pendant laquelle (ou juste avant laquelle) la condition n'est pas respectée ne compte pas.
    if (s.guard) {
      const gv = metric(s.guard.m, p, sideNow);
      const off = (!isNil(s.guard.min) && gv < s.guard.min) || (!isNil(s.guard.max) && gv > s.guard.max);
      if (off) {
        this.guardT = t;
        this.guardMs = this.guardMs + dt * 1000;
      } else this.guardMs = 0;
    }
    // main, mesure relative : écart signé brut au zéro (avant valeur absolue), pour juger l'immobilité et reprendre le zéro
    if (p.hand && s.rel && Number.isFinite(v)) {
      let raw = v - base[sideNow];
      if (s.angular) raw = ((raw + 540) % 360) - 180;
      this.stillPts.push([t, raw]);
      while (this.stillPts.length && t - (this.stillPts[0] as [number, number])[0] > 1300) this.stillPts.shift();
    }
    const { pr, to, d: dv } = prog(v, sideNow);
    if (!isNil(dv)) v = dv; // écart à la position de départ (degrés ou fraction) : c'est ce que voient le patient et l'IA
    // lissage dans le temps (≈ 0,12 s) : le tremblement des points ne crée ni fausse répétition ni fausse amplitude
    let tau = s.smooth ?? ((s.minRepSec || 0) >= 2 || s.holdTop ? 0.16 : 0.12); // mouvements lents : lissage un peu plus fort
    if (this.noiseP > 0.12) tau = Math.min(0.35, (tau * this.noiseP) / 0.12); // points qui tremblent beaucoup : lissage plus fort
    const a = dt ? 1 - Math.exp(-dt / tau) : 0.45;
    this.p = this.p + (Math.max(-0.5, Math.min(1.25, pr)) - this.p) * a; // au-delà de 125 % : aucune information utile (et retour plus rapide)
    this.u = this.u + (Math.max(-0.5, Math.min(1.5, pr)) - this.u) * a; // même lissage, borné à 150 % (sommet réel d'un contact franc)
    const P = this.p,
      holdTop = s.holdTop || 0;
    if (s.rel && this.state === 'rest') {
      // jamais de nouveau « zéro » pris dans une posture hors critères (genoux pliés, tronc penché, main tournée…) :
      // sinon le retour à la bonne posture serait compté comme une répétition. La posture doit être conforme pendant
      // toute la 1,5 s (une posture fautive remet l'attente à zéro).
      if (this.issuesNow.length) this.badPostureT = t;
      if (P < -0.35) {
        this.lowT = Math.max(this.lowT || t, this.badPostureT);
        if (t - this.lowT > 1500) {
          base[sideNow] =
            base[sideNow] + pr * (s.absRel ? Math.abs(s.delta as number) : (s.delta as number)) * this.rom;
          if (cur3) this.base3 = cur3;
          this.p = 0;
          this.lowT = 0;
        }
      } else this.lowT = 0;
      // Doigts / pouce : « zéro » pris main à demi fermée (série lancée pendant un contact) → la main ouverte se retrouve bien
      // en dessous du départ à chaque cycle, mais jamais 1,5 s d'affilée quand les contacts s'enchaînent, et rien ne compte.
      // On cumule donc ce temps d'un cycle à l'autre (remis à zéro dès qu'une répétition compte) et on reprend le zéro à la
      // position la plus ouverte atteinte (valeur lissée, non bornée).
      if (FINGER_METRICS.has(s.metric) && !s.absRel) {
        const q: number = this.q === null ? pr : this.q + (pr - this.q) * a;
        this.q = q;
        if (P < -0.35 && q < -0.35) {
          this.lowAcc = this.lowAcc + dt * 1000;
          this.lowQ = Math.min(this.lowQ ?? 0, q);
        }
        if (this.lowAcc > 1500 && t - this.badPostureT > 1500) {
          const lowQ = this.lowQ ?? 0;
          base[sideNow] = base[sideNow] + lowQ * (s.delta as number) * this.rom;
          if (cur3) this.base3 = cur3;
          this.p = Math.max(0, Math.min(1.25, q - lowQ));
          this.q = null;
          this.lowT = 0;
          this.lowAcc = 0;
          this.lowQ = null;
        }
      }
      // Main au repos, immobile ≥ 0,8 s dans une posture conforme, mais pas exactement au zéro (zéro pris un peu de
      // travers, avant-bras qui s'est réinstallé) : le repos actuel devient le zéro. Sans cela, une mesure en valeur
      // absolue (poignet) qui ne redescend jamais sous ~10° laisse le compteur bloqué « en mouvement ».
      if (p.hand && this.floor === null && P < 0.28 && t - this.badPostureT > STILL_MS) {
        const st = this.stillSeg(STILL_TOL * Math.abs(s.delta as number) * this.rom);
        if (st.ms >= STILL_MS && Math.abs(st.mean) > 0.1 * Math.abs(s.delta as number) * this.rom)
          this.rezero(p, sideNow, st.mean, cur3);
      }
    }
    if (this.p0 === null) {
      // progression de la position de départ réelle (chaque patient part d'un angle différent)
      const b = Math.max(prog(base.L, 'L').pr, prog(base.R, 'R').pr); // 'auto' : le côté au repos fixe le plancher
      this.p0 = s.rel ? 0 : Math.max(0, Math.min(0.45, s.side === 'auto' ? b : prog(base[sideNow], sideNow).pr));
    }
    const p0 = this.p0;
    const span0 = 1 - p0;
    const startT = p0 + 0.28 * span0,
      endT = p0 + 0.14 * span0;
    if (this.state === 'rest' && P <= p0 + 0.08 * span0) this.restT = t; // dernier instant au repos
    // Doigts / pouce : répétition déjà comptée à la redescente, sans retour complet au départ (voir « again » plus bas) →
    // la suivante ne démarre que si le mouvement REPART nettement (≥ 22 % au-dessus du point le plus bas atteint) :
    // une main qui se rouvre lentement, ou qui reste à mi-chemin, ne crée pas de répétition.
    if (this.state === 'rest' && this.floor !== null) {
      if (P < endT) this.floor = null;
      else if (P < this.floor) {
        this.floor = P;
        this.restT = t;
      }
    }
    if (this.state === 'rest' && P > startT && (this.floor === null || P >= this.floor + AGAIN_RISE)) {
      this.floor = null;
      this.q = null;
      this.peakU = this.u;
      this.state = 'moving';
      this.peak = P;
      this.moveStart = t;
      this.highMs = 0;
      this.repStart = Math.max(this.restT || t, t - 4000);
      this.repFaults = new Set();
      this.topSince = 0;
      this.repWorst = {};
      this.peakVal = v;
      this.rv = {};
      this.rvT = 0;
      this.hPeak = null;
      // main : références de cette répétition = position de repos qui la précède (poignet, fermeture des doigts)
      this.repWrist = this.restWrist ? { ...this.restWrist } : null;
      this.repClose = this.restClose;
      // répétition qui part d'une posture fautive (ex. genoux pliés avant la montée sur pointes) : la faute est retenue
      for (const [cue, sec] of Object.entries(this.restBad)) if (sec >= 0.35) this.repFaults.add(cue);
      this.restBad = {};
    }
    if (this.state === 'rest' && p.hand) {
      // position de repos récente (≈ 0,25 s) : référence du poignet et des doigts pour la répétition suivante (suit la
      // main même quand le zéro de la mesure est un peu décalé : c'est le déplacement PENDANT la répétition qui compte)
      const h0 = p.hand[0] as HandPt;
      const kr = dt ? 1 - Math.exp(-dt / 0.25) : 1;
      const rw = this.restWrist ?? h0;
      this.restWrist = { x: rw.x + (h0.x - rw.x) * kr, y: rw.y + (h0.y - rw.y) * kr };
      const c = closeOf(p);
      this.restClose = (this.restClose ?? c) + (c - (this.restClose ?? c)) * kr;
    }
    if (this.state === 'rest' && this.hb && p.hand && P <= p0 + 0.1 * span0) {
      // main au repos : la référence suit lentement la posture (dérive au fil de la série), jamais pendant un mouvement
      const nb = this.handBase(p);
      if (nb) {
        const k = dt ? 1 - Math.exp(-dt / 1.5) : 0;
        const hb = this.hb;
        // repère 3D de départ dégénéré (main de profil, points 3D écrasés) : on adopte le premier repère fiable du repos
        if (!hb.f3?.ok && nb.f3?.ok && this.facing.ok && !this.facing.turned) hb.f3 = nb.f3;
        hb.wrist = { x: hb.wrist.x + (nb.wrist.x - hb.wrist.x) * k, y: hb.wrist.y + (nb.wrist.y - hb.wrist.y) * k };
        hb.close += (nb.close - hb.close) * k;
        hb.kr += (nb.kr - hb.kr) * k;
        hb.size += (nb.size - hb.size) * k;
        hb.reach = hb.reach.map((r, i) => r + ((nb.reach[i] ?? r) - r) * k);
        if (nb.f3?.ok && hb.f3?.ok) {
          const mix = (a: V3n, b: V3n): V3n => ({
            x: a.x + (b.x - a.x) * k,
            y: a.y + (b.y - a.y) * k,
            z: a.z + (b.z - a.z) * k,
          });
          const u = mix(hb.f3.u, nb.f3.u),
            kn = mix(hb.f3.w, nb.f3.w);
          hb.f3 = handFrame3FromAxes(u, kn) ?? hb.f3;
        }
      }
    }
    // Main : faux départ (immobile ≥ 1 s sans jamais avoir atteint l'amplitude minimale : zéro un peu de travers, main
    // qui s'est réinstallée) → nouveau zéro, retour au repos, sans verdict ni consigne
    if (this.state === 'moving' && p.hand && s.rel && this.peak < this.pMin && Math.max(this.peak, P) < 0.5) {
      const st = this.stillSeg(STILL_TOL * Math.abs(s.delta as number) * this.rom);
      if (st.ms >= STILL_FALSE_MS) {
        this.rezero(p, sideNow, st.mean, cur3);
        this.abortMove(t);
      }
    }
    if (this.state === 'moving' && p.hand && s.rel && s.absRel) {
      const st = this.stillSeg(STILL_TOL * Math.abs(s.delta as number) * this.rom);
      if (st.ms >= STILL_LONG_MS + 1000 * (s.holdTop || 0)) {
        this.rezero(p, sideNow, st.mean, cur3);
        this.abortMove(t);
      }
    }
    if (this.state === 'moving') {
      for (const k of this.issuesNow) this.rv[k] = (this.rv[k] || 0) + dt;
      this.rvT += dt;
      this.trackHandPeak(p, dt);
      if (P > this.peak) {
        this.peak = P;
        this.peakVal = v;
      }
      if (this.u > this.peakU) this.peakU = this.u;
      if (P >= this.pMin) this.highMs = this.highMs + dt * 1000;
      // haut du mouvement : 85 % de la cible ; maintien toléré à 80 % (petits tremblements pendant la tenue)
      if (P >= TOP) {
        if (!this.topSince) this.topSince = t;
      } else if (this.topSince && P < TOP - 0.1 && !this.topOk) {
        if (holdTop && (t - this.topSince) / 1000 < holdTop * 0.8) this.onCue('holdIt');
        this.topSince = 0;
      }
      if (this.topSince && holdTop && (t - this.topSince) / 1000 >= holdTop * 0.8) this.topOk = true; // 80 % du temps de maintien
      // retour presque au départ puis immobile ≥ 0,6 s (le patient ne revient jamais exactement à sa position initiale) :
      // la répétition est terminée et le point de départ est ajusté (dérive de posture au fil de la série)
      let settled = false;
      if (this.peak >= this.pMin && P < (this.peak >= FULL_MIN ? 0.5 : 0.65 * this.peak)) {
        if (!this.lowStart) {
          this.lowStart = t;
          this.lowPts = [];
        }
        this.lowPts.push([t, P]);
        while (this.lowPts.length && t - (this.lowPts[0] as [number, number])[0] > 700) this.lowPts.shift();
        if (t - this.lowStart > 600 && this.lowPts.length >= 4) {
          // pente (régression linéaire) : immobile = |pente| < 0,2 / s, même si les points tremblent ; une descente lente n'est pas un arrêt
          const n = this.lowPts.length,
            mt = this.lowPts.reduce((acc, q) => acc + q[0], 0) / n,
            mp = this.lowPts.reduce((acc, q) => acc + q[1], 0) / n;
          const slope =
            (this.lowPts.reduce((acc, q) => acc + (q[0] - mt) * (q[1] - mp), 0) /
              (this.lowPts.reduce((acc, q) => acc + (q[0] - mt) ** 2, 0) || 1)) *
            1000;
          if (Math.abs(slope) < 0.2) {
            settled = true;
            this.lowMid = mp;
          }
        }
        if (settled) {
          if (s.rel && !s.absRel) {
            base[sideNow] += this.lowMid * (s.delta as number) * this.rom;
            if (cur3) this.base3 = cur3;
          }
          if (s.rel && !s.absRel) this.p = 0;
          else if (p.hand && s.rel) {
            // mesure en valeur absolue (poignet) : le repos où la main s'est arrêtée devient le nouveau zéro (écart signé)
            const st = this.stillSeg(STILL_TOL * Math.abs(s.delta as number) * this.rom);
            if (st.ms >= 400) this.rezero(p, sideNow, st.mean, cur3);
          }
        }
      } else this.lowStart = 0;
      // Doigts / pouce (opposition, poing, ouverture du pouce) : le patient enchaîne les contacts en rouvrant la main plus ou
      // moins — rarement jusqu'à la position de départ exacte, et le lissage retarde encore le retour. Attendre le retour à
      // 14 % fusionnait plusieurs contacts en une seule répétition (vidéo d'un patient : 2 comptées sur 7). La répétition est
      // donc terminée dès que le mouvement est redescendu à 55 % de son sommet (nette réouverture). Sommet mesuré jusqu'à 150 % :
      // un contact franc dépasse largement la cible, et rouvrir à mi-course est déjà un nouveau départ.
      const again = s.again ?? (FINGER_METRICS.has(s.metric) ? AGAIN_DROP : 0);
      const reopened = again > 0 && this.peak >= this.pMin && P <= again * Math.max(this.peak, this.peakU);
      if (P < endT || settled || reopened) {
        this.floor = reopened && !settled && P >= endT ? P : null;
        this.lowStart = 0;
        const dur = (t - this.repStart) / 1000;
        const reachedTop = this.peak >= TOP;
        const heldOk = !holdTop || this.topOk;
        // une vraie répétition : au moins 60 % de la cible et 0,6 s (sinon : tremblement ou faux départ, ignoré)
        const guarded = this.guardT !== null && this.guardT >= this.moveStart - 300;
        if (guarded) this.voided = this.voided + 1;
        const ample =
          !guarded && this.peak >= this.pMin && this.highMs >= 150 && dur >= 0.6 && t - this.moveStart >= 450;
        // mouvement assez ample, mais hors de la cinématique de l'exercice : consigne précise, pas de répétition
        const why = ample ? this.verdict(dur, t) : [];
        if (why.length) {
          this.reject(why, dur);
          // mouvement rejeté avant le retour au départ (ex. trop long) : la suite de ce même mouvement n'est pas une
          // nouvelle répétition (il faut repasser près du départ, ou repartir nettement : voir « floor »)
          if (P >= endT) this.floor = Math.min(this.floor ?? P, P);
        }
        this.rv = {};
        this.rvT = 0;
        this.hPeak = null;
        if (ample && !why.length) {
          this.lastRepT = t;
          // ≥ 0,45 s hors de la zone de repos : pas un sursaut des points
          const full = reachedTop && heldOk;
          const fl = [...this.repFaults];
          const minSec = s.minRepSec || 1.0;
          if (dur < minSec * 0.75) {
            fl.push('slow');
            this.onCue('slow');
          }
          // « depth » : à la 1re partielle puis une sur trois (pas de harcèlement) ; l'écart au sommet remet le compteur à zéro
          if (!reachedTop) {
            if (this.partialRun++ % 3 === 0) this.onCue('depth');
          } else {
            this.partialRun = 0;
            if (!heldOk) this.onCue('holdIt');
          }
          const quality = Math.max(0, Math.min(1, 1 - 0.25 * new Set(fl).size - (full ? 0 : 0.3)));
          this.reps++;
          if (full) this.full++;
          else this.partial++;
          this.lowAcc = 0;
          this.lowQ = null;
          for (const f of fl) this.faultCount[f] = (this.faultCount[f] || 0) + 1;
          const rep: RepRecord = {
            n: this.reps,
            full,
            dur: +dur.toFixed(1),
            faults: fl,
            quality: +quality.toFixed(2),
            peak: +this.peak.toFixed(2),
            meas: {
              metric: s.metric,
              peakValue: +Number(this.peakVal).toFixed(1),
              targetValue: +to.toFixed(1),
              romPct: Math.round(this.peak * 100),
              minRepSec: s.minRepSec || 1.0,
              checks: Object.values(this.repWorst),
            },
          };
          this.repLog.push(rep);
          this.onRep(rep);
        }
        this.state = 'rest';
        this.peak = 0;
        this.topSince = 0;
        this.topOk = false;
      }
    }
    return {
      phase: this.state,
      value: v,
      target: to,
      side: sideNow,
      progress: Math.max(0, Math.min(1, P)),
      reps: this.reps,
      faults,
      guard: this.guardMs >= 400,
    };
  }

  // Répétition jugée « mauvais mouvement » par le contrôle de la démonstration : elle ne compte pas comme complète
  flagRep(fault: string): void {
    const r = this.repLog[this.repLog.length - 1];
    if (!r || r.faults.includes(fault)) return;
    r.faults.push(fault);
    this.faultCount[fault] = (this.faultCount[fault] || 0) + 1;
    if (r.full) {
      r.full = false;
      this.full--;
      this.partial++;
    }
    r.quality = Math.max(0, +(r.quality - 0.4).toFixed(2));
  }
  summary(): TrackSummary {
    const n = this.repLog.length + this.rejectLog.length;
    const q = n ? this.repLog.reduce((a, r) => a + r.quality, 0) / n : null;
    return {
      mode: this.mode,
      reps: this.reps,
      full: this.full,
      partial: this.partial,
      invalid: this.invalid,
      rejected: this.rejectedCount,
      holdSec: Math.round(this.holdSec),
      quality: q === null ? (this.mode === 'hold' && this.holdSec > 0 ? 0.85 : null) : +q.toFixed(2),
      faults: this.faultCount,
      reps_detail: this.repLog,
      rejects_detail: this.rejectLog,
    };
  }
}
