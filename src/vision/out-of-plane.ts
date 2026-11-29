// Angles articulaires robustes à l'inclinaison hors plan (ADR 0010, docs/adr/0010-angles-hors-plan.md).
//
// Problème : un angle mesuré dans le plan de l'image n'est juste que si les deux segments sont parallèles au plan de la
// caméra. Un segment incliné de τ hors plan paraît raccourci (longueur apparente l = L·cos τ) et l'angle projeté dérive
// alors que l'articulation n'a pas bougé (erreur de projection / parallaxe).
//
// Trois estimations, fusionnées selon l'inclinaison estimée :
//  1. « monde » : angle 3D vrai entre les vecteurs des worldLandmarks MediaPipe (BlazePose GHUM, mètres, origine au
//     milieu des hanches, axes orientés comme l'image : x → droite, y ↓, z > 0 = plus loin de la caméra) ;
//  2. « corrigé » : reconstruction par raccourcissement apparent (Taylor 2000) : longueur vraie L du segment (station
//     debout de calibration ou proportions anthropométriques de Winter), |dz| = √(L² − l²), signe de dz donné par le z
//     relatif des repères MediaPipe, puis angle 3D ;
//  3. « brut » : angle 2D de l'image (inchangé sous la zone morte : non-régression).
// Indicateur de qualité : inclinaison hors plan estimée par segment ; au-delà de `warnDeg` la mesure est marquée
// `outOfPlane: true` et sa confiance baisse.
//
// Fonctions pures : aucune dépendance au navigateur.

export interface V2 {
  readonly x: number;
  readonly y: number;
}
export interface V3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Paramètres (configurables) de la correction hors plan. */
export interface OutOfPlaneConfig {
  /** Inclinaison sous laquelle l'angle 2D brut est rendu tel quel (bruit de profondeur, non-régression). */
  readonly deadZoneDeg: number;
  /** Largeur du fondu 2D → 3D au-delà de la zone morte (évite un saut de valeur). */
  readonly blendDeg: number;
  /** Seuil d'alerte : au-delà, la mesure est `outOfPlane` (consigne « Tournez-vous bien de profil »). */
  readonly warnDeg: number;
  /** Écart toléré entre l'angle 3D « monde » et l'angle 2D corrigé avant de réduire la confiance. */
  readonly agreeDeg: number;
  /** Inclinaison au-delà de laquelle le segment est presque dans l'axe de la caméra : confiance minimale. */
  readonly maxTiltDeg: number;
  /** Poids de l'angle 3D « monde » dans la fusion avec l'angle 2D corrigé (0–1). */
  readonly worldWeight: number;
}

/** Valeurs par défaut (justification et précision mesurée : ADR 0010). */
export const OUT_OF_PLANE_DEFAULTS: OutOfPlaneConfig = Object.freeze({
  deadZoneDeg: 10,
  blendDeg: 10,
  warnDeg: 25,
  agreeDeg: 15,
  maxTiltDeg: 60,
  worldWeight: 0.7,
});

export const withOutOfPlane = (o: Partial<OutOfPlaneConfig> | null | undefined): OutOfPlaneConfig =>
  o ? { ...OUT_OF_PLANE_DEFAULTS, ...o } : OUT_OF_PLANE_DEFAULTS;

const DEG = 180 / Math.PI;
const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
const norm3 = (v: V3): number => Math.hypot(v.x, v.y, v.z);
const fin = (v: V3 | null | undefined): v is V3 =>
  !!v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

/** Angle non signé entre deux vecteurs 3D (0–180°). */
export function angle3(a: V3, b: V3): number {
  const c = {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
  return Math.atan2(norm3(c), a.x * b.x + a.y * b.y + a.z * b.z) * DEG;
}
export const sub3 = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

/** Un segment de l'angle (vecteur sommet → extrémité, ou référence fixe). */
export interface Segment {
  /** Vecteur dans l'image (pixels carrés, y vers le bas). */
  readonly d2: V2;
  /** Même vecteur dans les worldLandmarks (mètres), s'ils sont disponibles. */
  readonly w3?: V3 | null | undefined;
  /** Longueur vraie à l'échelle courante de l'image (mêmes unités que d2) : calibration ou anthropométrie. */
  readonly trueLen?: number | null | undefined;
  /** Signe de la profondeur de l'extrémité par rapport au sommet (z normalisé MediaPipe : + = plus loin). */
  readonly zSign?: number | undefined;
  /** Référence connue dans le plan (ex. verticale) : jamais corrigée, inclinaison nulle. */
  readonly fixed?: boolean | undefined;
}

/** Inclinaison hors plan (°) d'un segment selon chaque source (null = source absente). */
export function segmentTilt(s: Segment): { world: number | null; length: number | null } {
  if (s.fixed) return { world: 0, length: 0 };
  let world: number | null = null;
  if (fin(s.w3)) {
    const n = norm3(s.w3);
    if (n > 1e-6) world = Math.asin(clamp(Math.abs(s.w3.z) / n, 0, 1)) * DEG;
  }
  let length: number | null = null;
  const L = s.trueLen;
  if (L !== null && L !== undefined && L > 1e-6) {
    const l = Math.hypot(s.d2.x, s.d2.y);
    length = Math.acos(clamp(l / L, 0, 1)) * DEG;
  }
  return { world, length };
}

/** Composante de profondeur reconstruite par raccourcissement apparent : |dz| = √(L² − l²) (0 si l ≥ L). */
export function depthFromLength(l: number, L: number): number {
  return Math.sqrt(Math.max(0, L * L - l * l));
}

/** Vecteurs 3D reconstruits d'un segment : « monde » (worldLandmarks) et « corrigé » (longueur vraie). */
export function reconstruct(s: Segment): { world: V3 | null; corrected: V3 | null } {
  const flat = { x: s.d2.x, y: s.d2.y, z: 0 };
  if (s.fixed) return { world: flat, corrected: flat };
  const world = fin(s.w3) && norm3(s.w3) > 1e-6 ? s.w3 : null;
  let corrected: V3 | null = null;
  const L = s.trueLen;
  if (L !== null && L !== undefined && L > 1e-6) {
    const dz = depthFromLength(Math.hypot(s.d2.x, s.d2.y), L);
    // signe : z « monde » s'il est net, sinon z relatif des repères normalisés, sinon + (ambigu, sans effet si dz ≈ 0)
    const wz = world && Math.abs(world.z) > 0.05 * norm3(world) ? Math.sign(world.z) : 0;
    const sg = wz || Math.sign(s.zSign ?? 0) || 1;
    corrected = { x: s.d2.x, y: s.d2.y, z: sg * dz };
  }
  return { world, corrected };
}

/** Inclinaison (°) du plan formé par deux vecteurs 3D (ou un vecteur et la verticale) par rapport au plan de l'image ;
 *  null si les vecteurs sont presque alignés (plan mal défini : angle < 20° ou > 160°). */
function planeTilt(v: readonly (V3 | null)[]): number | null {
  const a = v[0];
  const b = v.length > 1 ? v[1] : { x: 0, y: -1, z: 0 };
  if (!a || !b) return null;
  const c = { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
  const nc = norm3(c),
    na = norm3(a),
    nb = norm3(b);
  if (na < 1e-9 || nb < 1e-9 || nc / (na * nb) < Math.sin((20 * Math.PI) / 180)) return null;
  return Math.acos(clamp(Math.abs(c.z) / nc, 0, 1)) * DEG;
}

/** Fonction d'angle appliquée aux vecteurs des segments (même ordre que `segs`). */
export type AngleOf = (v: readonly V3[]) => number;

export type AngleMethod = 'raw' | 'world' | 'corrected' | 'fused';

/** Angle robuste : valeur retenue, estimations, inclinaison et qualité. */
export interface RobustAngle {
  /** Valeur retenue (°). */
  readonly deg: number;
  /** Angle 2D brut de l'image. */
  readonly raw: number;
  /** Angle 3D des worldLandmarks (null si absents). */
  readonly world: number | null;
  /** Angle 3D reconstruit par raccourcissement apparent (null sans longueurs vraies). */
  readonly corrected: number | null;
  /** Inclinaison hors plan estimée (max des segments, °) ; null = inconnue. */
  readonly tiltDeg: number | null;
  /** Inclinaison au-delà du seuil d'alerte : la mesure est peu fiable. */
  readonly outOfPlane: boolean;
  /** Facteur de qualité 0–1 (1 = segment dans le plan). */
  readonly confidence: number;
  readonly method: AngleMethod;
}

/**
 * Angle robuste à l'inclinaison hors plan. `angleOf` reçoit les vecteurs 3D des segments (z = 0 pour l'angle brut).
 * Règle : inclinaison τ < zone morte → angle brut ; au-delà, fondu linéaire sur `blendDeg` vers l'estimation 3D
 * (moyenne pondérée monde / corrigé, `worldWeight`, quand les deux existent) ; τ > `warnDeg` → `outOfPlane`, confiance réduite.
 */
export function robustAngle(
  segs: readonly Segment[],
  angleOf: AngleOf,
  cfg: OutOfPlaneConfig = OUT_OF_PLANE_DEFAULTS,
): RobustAngle {
  const raw = angleOf(segs.map((s) => ({ x: s.d2.x, y: s.d2.y, z: 0 })));
  const rec = segs.map(reconstruct);
  const tilts = segs.map(segmentTilt);
  const world = rec.every((r) => r.world) ? angleOf(rec.map((r) => r.world as V3)) : null;
  const corrected = rec.every((r) => r.corrected) ? angleOf(rec.map((r) => r.corrected as V3)) : null;
  // inclinaison par segment : « monde » s'il existe (non biaisé), sinon longueur (sous-estimée en perspective
  // décentrée) ; articulation : segment le plus incliné
  let tiltDeg: number | null = null;
  for (const t of tilts) {
    const m = t.world ?? t.length;
    if (m === null) continue;
    tiltDeg = tiltDeg === null ? m : Math.max(tiltDeg, m);
  }
  const ok = (x: number | null): x is number => x !== null && Number.isFinite(x);
  if (tiltDeg === null || (!ok(world) && !ok(corrected)))
    return { deg: raw, raw, world, corrected, tiltDeg, outOfPlane: false, confidence: 1, method: 'raw' };
  let est: number;
  let agree = 1;
  let method: AngleMethod;
  if (ok(world) && ok(corrected)) {
    const k = clamp(cfg.worldWeight, 0, 1);
    est = k * world + (1 - k) * corrected;
    method = 'fused';
    if (Math.abs(world - corrected) > cfg.agreeDeg) agree = 0.7;
  } else if (ok(world)) {
    est = world;
    method = 'world';
  } else {
    est = corrected as number;
    method = 'corrected';
  }
  // Le fondu tient compte aussi de l'inclinaison du PLAN de l'angle : deux segments presque verticaux restent chacun
  // dans le plan de l'image quand le corps pivote, mais l'angle qu'ils forment est projeté de travers (cas réel
  // vérifié : coude à 140°, corps tourné de 35° → +6° sans ce terme). N'influe pas sur le signalement `outOfPlane`.
  const pt = planeTilt(rec.map((r) => r.world ?? r.corrected));
  const blendTilt = pt === null ? tiltDeg : Math.max(tiltDeg, pt);
  const a = clamp((blendTilt - cfg.deadZoneDeg) / Math.max(1e-6, cfg.blendDeg), 0, 1);
  const deg = a === 0 ? raw : raw + a * (est - raw);
  const span = Math.max(1e-6, cfg.maxTiltDeg - cfg.warnDeg);
  const tq = tiltDeg <= cfg.warnDeg ? 1 : clamp(1 - (0.7 * (tiltDeg - cfg.warnDeg)) / span, 0.3, 1);
  return {
    deg,
    raw,
    world,
    corrected,
    tiltDeg,
    outOfPlane: tiltDeg > cfg.warnDeg,
    confidence: Math.round(tq * agree * 1000) / 1000,
    method: a === 0 ? 'raw' : method,
  };
}

// ---------- Fonctions d'angle courantes ----------
/** Angle intérieur entre deux segments issus du même sommet (180° = segment droit). */
export const interiorOf: AngleOf = (v) => angle3(v[0] as V3, v[1] as V3);
/** Angle d'un segment par rapport à la verticale ascendante (0° = vertical). */
export const fromUpOf: AngleOf = (v) => angle3(v[0] as V3, { x: 0, y: -1, z: 0 });

// ---------- Longueurs vraies des segments ----------
/** Repère normalisé MediaPipe (x, y, z relatif, visibilité). */
export interface NLandmark {
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
  readonly visibility?: number | undefined;
}

/** Segments des membres (indices MediaPipe Pose : proximal → distal). */
export const SEGMENTS = Object.freeze({
  trunkL: [11, 23],
  trunkR: [12, 24],
  upperArmL: [11, 13],
  upperArmR: [12, 14],
  forearmL: [13, 15],
  forearmR: [14, 16],
  thighL: [23, 25],
  thighR: [24, 26],
  shankL: [25, 27],
  shankR: [26, 28],
} as const satisfies Readonly<Record<string, readonly [number, number]>>);
export type SegmentId = keyof typeof SEGMENTS;
const SEG_IDS = Object.keys(SEGMENTS) as SegmentId[];

/** Segment vertical du même membre dont la rectitude confirme la station debout (articulation intermédiaire). */
const STRAIGHT_WITH: Readonly<Partial<Record<SegmentId, SegmentId>>> = {
  upperArmL: 'forearmL',
  upperArmR: 'forearmR',
  forearmL: 'upperArmL',
  forearmR: 'upperArmR',
  thighL: 'shankL',
  thighR: 'shankR',
  shankL: 'thighL',
  shankR: 'thighR',
};

/**
 * Proportions anthropométriques rapportées au tronc (acromion → grand trochanter = 0,818 − 0,530 = 0,288 H) :
 * bras 0,186 H, avant-bras 0,146 H, cuisse 0,245 H, jambe 0,246 H (Winter 2009, fig. 4.1, d'après Drillis & Contini ;
 * statut `to_verify`, comme calibration.ts du moteur de marche). Variabilité individuelle ≈ ± 5–10 % : utilisées
 * seulement en repli (la calibration debout est préférée).
 */
export const WINTER_TO_TRUNK: Readonly<Record<SegmentId, number>> = Object.freeze({
  trunkL: 1,
  trunkR: 1,
  upperArmL: 0.186 / 0.288,
  upperArmR: 0.186 / 0.288,
  forearmL: 0.146 / 0.288,
  forearmR: 0.146 / 0.288,
  thighL: 0.245 / 0.288,
  thighR: 0.245 / 0.288,
  shankL: 0.246 / 0.288,
  shankR: 0.246 / 0.288,
});

/**
 * Focale supposée, en fraction du grand côté de l'image : 0,73 ≈ objectif principal d'un téléphone (≈ 26 mm équivalent
 * 24 × 36, champ ≈ 69° sur le grand côté). Hypothèse `to_verify` : ne sert qu'à la petite correction de perspective
 * des longueurs (segment plus proche = plus grand).
 */
export const FOCAL_RATIO = 0.73;

/** Longueurs vraies des segments en pixels (à l'échelle de l'image courante). */
export type TrueLengths = Readonly<Partial<Record<SegmentId, number>>>;

const px = (lm: readonly NLandmark[], i: number, w: number, h: number): (V2 & { v: number }) | null => {
  const l = lm[i];
  return l && Number.isFinite(l.x) && Number.isFinite(l.y) ? { x: l.x * w, y: l.y * h, v: l.visibility ?? 1 } : null;
};
const segVec = (lm: readonly NLandmark[], id: SegmentId, w: number, h: number): (V2 & { v: number }) | null => {
  const [a, b] = SEGMENTS[id];
  const A = px(lm, a, w, h),
    B = px(lm, b, w, h);
  return A && B ? { x: B.x - A.x, y: B.y - A.y, v: Math.min(A.v, B.v) } : null;
};
const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? (s[(n - 1) / 2] as number) : ((s[n / 2 - 1] as number) + (s[n / 2] as number)) / 2;
};

const sideOf = (id: SegmentId): 'L' | 'R' => (id.endsWith('L') ? 'L' : 'R');

/**
 * Grandissement de perspective d'un segment : un segment plus proche de la caméra paraît plus grand. Profondeur
 * relative (pixels) du milieu du segment d'après le z normalisé MediaPipe (même échelle que x) ; grandissement
 * f / (f + δ) avec f = focale (pixels). Sans z (ou focalRatio null) : 1.
 */
function magnifier(
  lm: readonly NLandmark[],
  w: number,
  h: number,
  focalRatio: number | null,
): (id: SegmentId) => number {
  const f = focalRatio ? focalRatio * Math.max(w, h) : 0;
  return (id) => {
    if (!f) return 1;
    const [a, b] = SEGMENTS[id];
    const za = lm[a]?.z,
      zb = lm[b]?.z;
    const d = typeof za === 'number' && typeof zb === 'number' && Number.isFinite(za + zb) ? ((za + zb) / 2) * w : 0;
    return f / Math.max(0.2 * f, f + d);
  };
}
const trunkOf = (id: SegmentId): SegmentId => (sideOf(id) === 'L' ? 'trunkL' : 'trunkR');

/**
 * Calibration des longueurs vraies par la station debout (bras le long du corps, jambes tendues). Un segment qui
 * pend à la verticale est perpendiculaire à l'axe de la caméra quelle que soit l'orientation du patient (rotation
 * autour de la verticale) : sa longueur apparente est sa longueur vraie. Chaque segment est retenu sur les images où
 * il est vertical (± `maxFromVerticalDeg`) et droit avec son voisin ; on garde le rapport à la longueur du tronc du
 * MÊME côté (même profondeur : la perspective agrandit le côté proche de la caméra), médiane des 60 % les plus longs.
 */
export class SegmentCalibrator {
  private readonly samples = new Map<SegmentId, number[]>();
  readonly maxFromVerticalDeg: number;
  readonly minVis: number;
  readonly minSamples: number;
  readonly focalRatio: number | null;
  constructor(maxFromVerticalDeg = 15, minVis = 0.5, minSamples = 8, focalRatio: number | null = FOCAL_RATIO) {
    this.maxFromVerticalDeg = maxFromVerticalDeg;
    this.minVis = minVis;
    this.minSamples = minSamples;
    this.focalRatio = focalRatio;
  }
  reset(): void {
    this.samples.clear();
  }
  /** Ajoute une image ; renvoie le nombre de segments acceptés. */
  add(lm: readonly NLandmark[] | null | undefined, w: number, h: number): number {
    if (!lm) return 0;
    const vert = (v: V2): boolean => Math.atan2(Math.abs(v.x), v.y) * DEG <= this.maxFromVerticalDeg;
    const mag = magnifier(lm, w, h, this.focalRatio);
    let n = 0;
    for (const id of SEG_IDS) {
      if (id.startsWith('trunk')) continue;
      const tr = segVec(lm, trunkOf(id), w, h);
      if (!tr || tr.v < this.minVis || !vert(tr)) continue;
      const trunk = Math.hypot(tr.x, tr.y) / mag(trunkOf(id));
      if (trunk < 1e-6) continue;
      const v = segVec(lm, id, w, h);
      if (!v || v.v < this.minVis || !vert(v)) continue;
      const nb = STRAIGHT_WITH[id];
      if (nb) {
        const u = segVec(lm, nb, w, h);
        if (!u || !vert(u)) continue;
      }
      const r = Math.hypot(v.x, v.y) / mag(id) / trunk;
      // garde-fou : un segment dirigé vers la caméra paraît court (moins de 70 % de la proportion de Winter)
      if (r < 0.7 * WINTER_TO_TRUNK[id]) continue;
      const arr = this.samples.get(id) ?? [];
      arr.push(r);
      if (arr.length > 120) arr.shift();
      this.samples.set(id, arr);
      n++;
    }
    return n;
  }
  /** Rapports longueur / tronc du même côté (segments ayant assez d'images ; le tronc vaut 1). */
  ratios(): Readonly<Partial<Record<SegmentId, number>>> {
    const out: Partial<Record<SegmentId, number>> = {};
    for (const [id, arr] of this.samples) {
      if (arr.length < this.minSamples) continue;
      const s = [...arr].sort((a, b) => b - a).slice(0, Math.max(1, Math.ceil(arr.length * 0.6)));
      out[id] = median(s);
      out[trunkOf(id)] = 1;
    }
    return out;
  }
  get ready(): boolean {
    return Object.keys(this.ratios()).length > 0;
  }
}

/**
 * Longueurs vraies (pixels) des segments à l'image courante, à partir des rapports au tronc du même côté (calibrés ou
 * anthropométriques) et de la borne d'échelle de Taylor (2000) : pour le segment i, s = max_j (l_j / ρ_j) sur les
 * autres segments visibles du MÊME côté (même profondeur), hors i et son voisin d'articulation (un segment qui
 * s'approche de la caméra paraît plus grand et fausserait l'échelle) ; L_i = ρ_i · s. Au moins un de ces segments
 * doit être à peu près dans le plan (tronc debout, jambe d'appui…). Null si aucun segment n'est visible.
 */
export function trueLengths(
  lm: readonly NLandmark[] | null | undefined,
  w: number,
  h: number,
  ratios: Readonly<Partial<Record<SegmentId, number>>>,
  opts: { minVis?: number; focalRatio?: number | null } = {},
): TrueLengths | null {
  if (!lm) return null;
  const minVis = opts.minVis ?? 0.5;
  const mag = magnifier(lm, w, h, opts.focalRatio === undefined ? FOCAL_RATIO : opts.focalRatio);
  const len = new Map<SegmentId, number>();
  for (const id of SEG_IDS) {
    const v = segVec(lm, id, w, h);
    if (v && v.v >= minVis) len.set(id, Math.hypot(v.x, v.y));
  }
  const out: Partial<Record<SegmentId, number>> = {};
  for (const id of SEG_IDS) {
    const r = ratios[id];
    if (!r) continue;
    let s = 0; // échelle ramenée à la profondeur des hanches
    for (const j of SEG_IDS) {
      if (j === id || j === STRAIGHT_WITH[id] || sideOf(j) !== sideOf(id)) continue;
      const rj = ratios[j],
        lj = len.get(j);
      if (rj && lj !== undefined) s = Math.max(s, lj / rj / mag(j));
    }
    if (s > 0) out[id] = r * s * mag(id);
  }
  return Object.keys(out).length ? out : null;
}

/** Identifiant du segment (proximal → distal) entre deux repères, s'il est connu. */
export function segmentIdOf(a: number, b: number): { id: SegmentId; reversed: boolean } | null {
  for (const id of SEG_IDS) {
    const [p, d] = SEGMENTS[id];
    if (p === a && d === b) return { id, reversed: false };
    if (p === b && d === a) return { id, reversed: true };
  }
  return null;
}

/** Sources 3D facultatives d'une image : worldLandmarks, z normalisés, longueurs vraies. */
export interface DepthSources {
  readonly world?: readonly (V3 | null | undefined)[] | null | undefined;
  /** z normalisé MediaPipe par repère (même échelle que x × largeur si multiplié par w). */
  readonly z?: readonly (number | null | undefined)[] | null | undefined;
  readonly lengths?: TrueLengths | null | undefined;
}

/**
 * Segment du repère `from` vers le repère `to` (indices MediaPipe), avec ses sources 3D.
 * `d2` : vecteur image (pixels carrés).
 */
export function segmentOf(d2: V2, from: number, to: number, src: DepthSources | null | undefined): Segment {
  if (!src) return { d2 };
  const W = src.world;
  const a = W?.[from],
    b = W?.[to];
  const w3 = fin(a) && fin(b) ? sub3(b, a) : null;
  const za = src.z?.[from],
    zb = src.z?.[to];
  const zSign =
    typeof za === 'number' && typeof zb === 'number' && Number.isFinite(za) && Number.isFinite(zb)
      ? Math.sign(zb - za)
      : 0;
  const sid = segmentIdOf(from, to);
  const trueLen = sid ? (src.lengths?.[sid.id] ?? null) : null;
  return { d2, w3, trueLen, zSign };
}

/** Interrupteur : sources 3D présentes (sinon tout calcul reste strictement 2D). */
export const hasDepth = (src: DepthSources | null | undefined): boolean => !!src && (!!src.world || !!src.lengths);
