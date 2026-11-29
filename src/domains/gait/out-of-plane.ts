/**
 * Marche en vue latérale : correction de l'inclinaison du plan de marche par rapport au plan de la caméra (ADR 0010).
 *
 * En vue latérale, hanche, genou, cheville et tronc se déplacent dans le plan sagittal (vertical, contenant le sens de
 * marche). Si ce plan fait un angle ψ avec le plan de l'image (trajectoire oblique, patient qui se rapproche de la
 * caméra, tronc tourné), la composante AVANT de chaque segment est raccourcie dans l'image alors que la composante
 * verticale est conservée : l'angle d'un segment par rapport à la verticale est sous-estimé
 * (tan θ_image = c · tan θ_vrai). En perspective, un déplacement F dans la direction d'axe θ (plan X–Z de la caméra),
 * vu sous l'angle β = atan(X/Z), se projette en F · cos(θ + β) / cos β : c = cos(θ + β) / cos β (= 1 quand la marche
 * est parallèle au plan de l'image, quelle que soit la position dans l'image).
 *
 * Correction : composante avant de chaque segment divisée par c (trame par trame) avant le calcul des angles. Le
 * facteur c est estimé :
 *  1. « monde » : axe principal des composantes horizontales (x, z) des segments des membres inférieurs dans les
 *     worldLandmarks (cuisse, jambe, pied ; fenêtre glissante), qui sont dans le plan sagittal ; β d'après la position
 *     du bassin dans l'image et la focale supposée ;
 *  2. « longueurs » (raccourcissement apparent, repli et contrôle croisé) : longueurs des cuisses et jambes mesurées en
 *     station debout (verticales, donc vraies quelle que soit l'orientation), échelle courante par le tronc (vertical) ;
 *     pour chaque segment l² = c²·F² + dy² et F² = (k·L)² − dy² → c² ajusté par moindres carrés sur la fenêtre.
 * Zone morte : |ψ| < `deadZoneDeg` → c = 1 (angles 2D inchangés : non-régression). Au-delà de `warnDeg`, les cycles sont
 * marqués obliques (exclus sur demande). La trajectoire (rapprochement de la caméra) est aussi estimée par cycle.
 *
 * Fonctions pures, sans dépendance au DOM.
 */
import { LM } from './landmarks.ts';
import { mid, pt, type Track } from './preprocess.ts';
import { median } from './signal.ts';
import type {
  CycleObliquity,
  GaitCycle,
  GaitOutOfPlaneOptions,
  GaitPoseFrame,
  GaitView,
  OutOfPlaneReport,
  Side,
} from './types.ts';

const DEG = 180 / Math.PI;
const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));

export const GAIT_OOP_DEFAULTS = Object.freeze({
  deadZoneDeg: 10,
  warnDeg: 25,
  excludeOblique: false,
  focalRatio: 0.73,
  correct: true,
});

export interface OutOfPlaneEstimate {
  /** Facteur de raccourcissement de la composante avant, trame par trame (1 = aucun). */
  readonly c: readonly number[];
  /** Inclinaison du plan de marche |θ| (°) trame par trame, lissée sur 1 s (NaN = inconnue). */
  readonly planeDeg: readonly number[];
  readonly method: OutOfPlaneReport['method'];
  readonly crossCheckDeg: number | null;
  readonly lengthsDeg: number | null;
}

const SEGS: readonly (readonly [number, number])[] = [
  [LM.leftHip, LM.leftKnee],
  [LM.leftKnee, LM.leftAnkle],
  [LM.rightHip, LM.rightKnee],
  [LM.rightKnee, LM.rightAnkle],
  [LM.leftHeel, LM.leftFootIndex],
  [LM.rightHeel, LM.rightFootIndex],
];

/** Rapport minimal des valeurs propres (axe de marche / axe transverse) pour définir l'axe du plan de marche. */
const ANISOTROPY = 4;
/** Déplacement minimal du bassin sur la fenêtre (en distances caméra) pour définir l'axe de la trajectoire. */
const MIN_PATH = 0.05;

const movingMedian = (x: readonly number[], half: number): number[] =>
  x.map((_, i) => {
    const w = x.slice(Math.max(0, i - half), i + half + 1).filter(Number.isFinite);
    return w.length ? median(w) : NaN;
  });

/** Axe (°, −90…90] du plan de marche dans le plan horizontal de la caméra, d'après les worldLandmarks, par trame. */
export function worldPlaneAxis(frames: readonly GaitPoseFrame[], fps: number): number[] {
  const half = Math.max(2, Math.round(fps * 0.5));
  const n = frames.length;
  const sxx: number[] = [],
    sxz: number[] = [],
    szz: number[] = [];
  for (const f of frames) {
    let a = 0,
      b = 0,
      c = 0;
    const W = f.worldLandmarks;
    if (W)
      for (const [p, q] of SEGS) {
        const P = W[p],
          Q = W[q];
        if (!P || !Q) continue;
        const dx = Q.x - P.x,
          dz = Q.z - P.z;
        if (!Number.isFinite(dx + dz)) continue;
        a += dx * dx;
        b += dx * dz;
        c += dz * dz;
      }
    sxx.push(W ? a : NaN);
    sxz.push(W ? b : NaN);
    szz.push(W ? c : NaN);
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let a = 0,
      b = 0,
      c = 0,
      k = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) {
      if (!Number.isFinite(sxx[j]!)) continue;
      a += sxx[j]!;
      b += sxz[j]!;
      c += szz[j]!;
      k++;
    }
    // axe principal (vecteurs non centrés : un segment et son opposé décrivent le même axe) ; indéfini si la dispersion
    // horizontale est isotrope (station debout : segments verticaux, seul le bruit est horizontal)
    const tr = a + c,
      det = a * c - b * b;
    const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
    const l1 = tr / 2 + disc,
      l2 = tr / 2 - disc;
    out.push(k && tr > 1e-9 && l1 >= ANISOTROPY * Math.max(l2, 1e-12) ? 0.5 * Math.atan2(2 * b, a - c) * DEG : NaN);
  }
  return out;
}

/** Longueur image d'un segment à une trame. */
const segLen = (track: Track, a: number, b: number, i: number): number => {
  const A = pt(track, a, i),
    B = pt(track, b, i);
  return Math.hypot(B.x - A.x, B.y - A.y);
};
const trunkLen = (track: Track, i: number): number => {
  const s = mid(track, LM.leftShoulder, LM.rightShoulder, i);
  const h = mid(track, LM.leftHip, LM.rightHip, i);
  return Math.hypot(s.x - h.x, s.y - h.y);
};

/**
 * Facteur c² par raccourcissement apparent (moindres carrés sur une fenêtre glissante de ± 0,5 s) : segments cuisse et
 * jambe du côté proche (meilleure visibilité), longueurs vraies de la station debout, échelle courante par le tronc.
 */
export function lengthFactor(track: Track, standing: readonly number[], view: GaitView): number[] {
  const n = track.t.length;
  const near: Side = view === 'sagittal-right' ? 'R' : 'L';
  const segs: readonly (readonly [number, number])[] =
    near === 'L'
      ? [
          [LM.leftHip, LM.leftKnee],
          [LM.leftKnee, LM.leftAnkle],
        ]
      : [
          [LM.rightHip, LM.rightKnee],
          [LM.rightKnee, LM.rightAnkle],
        ];
  const T0 = median(standing.map((i) => trunkLen(track, i)).filter(Number.isFinite));
  const L0 = segs.map(([a, b]) => median(standing.map((i) => segLen(track, a, b, i)).filter(Number.isFinite)));
  if (!Number.isFinite(T0) || T0 <= 0 || L0.some((l) => !Number.isFinite(l) || l <= 0)) return new Array(n).fill(NaN);
  const half = Math.max(2, Math.round(track.fps * 0.5));
  const k = movingMedian(
    track.t.map((_, i) => (track.usable[i] ? trunkLen(track, i) / T0 : NaN)),
    half,
  );
  const num: number[] = [],
    den: number[] = [];
  for (let i = 0; i < n; i++) {
    let a = 0,
      b = 0;
    if (track.usable[i] && Number.isFinite(k[i]!))
      segs.forEach(([p, q], s) => {
        const P = pt(track, p, i),
          Q = pt(track, q, i);
        const dx = Q.x - P.x,
          dy = Q.y - P.y;
        const G = (k[i]! * L0[s]!) ** 2 - dy * dy; // F² (composante avant vraie, au carré)
        if (!Number.isFinite(G) || G <= 0) return;
        a += dx * dx * G;
        b += G * G;
      });
    num.push(a);
    den.push(b);
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let a = 0,
      b = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) {
      a += num[j]!;
      b += den[j]!;
    }
    out.push(b > 1e-12 ? a / b : NaN);
  }
  return out;
}

/** Profondeur relative (station debout = 1, d'après la longueur du tronc) et position latérale du bassin, par trame. */
function pelvisPath(
  track: Track,
  standing: readonly number[],
  aspect: number,
  f: number,
): { X: number[]; Z: number[] } {
  const n = track.t.length;
  const T0 = median(standing.map((i) => trunkLen(track, i)).filter(Number.isFinite));
  const half = Math.max(2, Math.round(track.fps * 0.25));
  const k = movingMedian(
    track.t.map((_, i) => (Number.isFinite(T0) && T0 > 0 && track.usable[i] ? trunkLen(track, i) / T0 : NaN)),
    half,
  );
  const cx = aspect / 2;
  const X: number[] = [],
    Z: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = mid(track, LM.leftHip, LM.rightHip, i).x;
    const Zi = Number.isFinite(k[i]!) && k[i]! > 0 ? 1 / k[i]! : NaN;
    Z.push(Zi);
    X.push(Number.isFinite(x) ? ((x - cx) / f) * Zi : NaN);
  }
  return { X, Z };
}

/** Axe (°, −90…90] de la trajectoire du bassin dans le plan horizontal de la caméra (fenêtre ± 0,6 s), par trame. */
export function trajectoryAxis(
  track: Track,
  standing: readonly number[],
  aspect: number,
  focalRatio: number,
): number[] {
  const f = focalRatio * Math.max(aspect, 1);
  const { X, Z } = pelvisPath(track, standing, aspect, f);
  const n = track.t.length;
  const h = Math.max(3, Math.round(track.fps * 0.6));
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - h),
      b = Math.min(n - 1, i + h);
    let dX = X[b]! - X[a]!,
      dZ = Z[b]! - Z[a]!;
    if (!Number.isFinite(dX + dZ) || Math.hypot(dX, dZ) < MIN_PATH) {
      out.push(NaN);
      continue;
    }
    if (dX < 0) {
      dX = -dX;
      dZ = -dZ;
    }
    out.push(Math.atan2(dZ, dX) * DEG);
  }
  return out;
}

/**
 * Estimation trame par trame du facteur de raccourcissement c de la composante avant et de l'inclinaison du plan de
 * marche θ (axe dans le plan horizontal de la caméra). Source : worldLandmarks si présents (≥ 50 % des trames), sinon
 * trajectoire du bassin (rapprochement de la caméra mesuré par la longueur du tronc, focale supposée). Les longueurs
 * des segments (raccourcissement apparent) servent de contrôle croisé seulement : en marche, les longueurs 2D des
 * segments varient de quelques % (repères, perspective), ce qui rend c² instable quand l'inclinaison est faible.
 * Zone morte : |θ| (lissé sur 1 s) < `deadZoneDeg` → c = 1.
 */
export function estimateOutOfPlane(
  track: Track,
  frames: readonly GaitPoseFrame[],
  view: GaitView,
  standing: readonly number[],
  aspect: number,
  opts: GaitOutOfPlaneOptions = {},
): OutOfPlaneEstimate {
  const o = { ...GAIT_OOP_DEFAULTS, ...opts };
  const n = track.t.length;
  const f = o.focalRatio * Math.max(aspect, 1); // focale en « hauteurs d'image »
  const cx = aspect / 2;
  const hasWorld = frames.filter((fr) => fr.worldLandmarks && fr.worldLandmarks.length > LM.rightFootIndex).length;
  const thT = trajectoryAxis(track, standing, aspect, o.focalRatio);
  let method: OutOfPlaneReport['method'];
  let theta: number[];
  let cross: number | null = null;
  if (n > 0 && hasWorld >= 0.5 * n) {
    method = 'world';
    theta = worldPlaneAxis(frames, track.fps);
    const d = theta.map((t, i) => Math.abs(t - thT[i]!)).filter(Number.isFinite);
    cross = d.length ? median(d) : null;
  } else {
    theta = thT;
    method = thT.some(Number.isFinite) ? 'trajectory' : 'none';
  }
  const half = Math.max(2, Math.round(track.fps * 0.5));
  const th = movingMedian(theta, half);
  const medT = median(th.filter(Number.isFinite));
  const c: number[] = [];
  const plane: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = Number.isFinite(th[i]!) ? th[i]! : Number.isFinite(medT) ? medT : 0;
    plane.push(Number.isFinite(th[i]!) ? Math.abs(th[i]!) : NaN);
    if (!o.correct || Math.abs(t) < o.deadZoneDeg) {
      c.push(1);
      continue;
    }
    const px = mid(track, LM.leftHip, LM.rightHip, i).x;
    const beta = Number.isFinite(px) ? Math.atan((px - cx) / f) : 0;
    // borne : au-delà de 60° effectifs, la correction (÷ c ≥ 2) amplifierait trop le bruit
    c.push(Math.max(0.5, Math.abs(Math.cos(t / DEG + beta) / Math.cos(beta))));
  }
  // contrôle croisé par raccourcissement apparent (inclinaison effective, médiane de la marche)
  const c2 = lengthFactor(track, standing, view).filter(Number.isFinite);
  const lengthsDeg = c2.length ? Math.acos(Math.sqrt(clamp(median(c2), 0, 1))) * DEG : null;
  return { c, planeDeg: plane, method, crossCheckDeg: cross, lengthsDeg };
}

/** Obliquité de la trajectoire du bassin sur un cycle : déplacement dans l'image et rapprochement (échelle du tronc). */
export function trajectoryObliquity(
  track: Track,
  cycle: GaitCycle,
  standing: readonly number[],
  aspect: number,
  focalRatio: number = GAIT_OOP_DEFAULTS.focalRatio,
): number | null {
  const T0 = median(standing.map((i) => trunkLen(track, i)).filter(Number.isFinite));
  if (!Number.isFinite(T0) || T0 <= 0) return null;
  const f = focalRatio * Math.max(aspect, 1);
  const cx = aspect / 2;
  const at = (i: number): { X: number; Z: number } | null => {
    const lo = Math.max(0, i - 2),
      hi = Math.min(track.t.length - 1, i + 2);
    const k = median(
      Array.from({ length: hi - lo + 1 }, (_, j) => trunkLen(track, lo + j) / T0).filter(Number.isFinite),
    );
    const x = mid(track, LM.leftHip, LM.rightHip, i).x;
    if (!Number.isFinite(k) || k <= 0 || !Number.isFinite(x)) return null;
    const Z = 1 / k; // profondeur relative à la station debout
    return { X: ((x - cx) / f) * Z, Z };
  };
  const a = at(cycle.startFrame),
    b = at(cycle.endFrame);
  if (!a || !b) return null;
  const dX = b.X - a.X,
    dZ = b.Z - a.Z;
  if (Math.hypot(dX, dZ) < 1e-6) return null;
  return Math.atan2(Math.abs(dZ), Math.abs(dX)) * DEG;
}

/** Marque (et exclut sur demande) les cycles obliques ; rapport sérialisable. */
export function markObliqueCycles(
  track: Track,
  cycles: readonly GaitCycle[],
  est: OutOfPlaneEstimate,
  standing: readonly number[],
  aspect: number,
  opts: GaitOutOfPlaneOptions = {},
): { cycles: GaitCycle[]; report: OutOfPlaneReport } {
  const o = { ...GAIT_OOP_DEFAULTS, ...opts };
  const per: CycleObliquity[] = [];
  const out = cycles.map((cy) => {
    const pl = est.planeDeg.slice(cy.startFrame, cy.endFrame + 1).filter(Number.isFinite);
    const planeDeg = pl.length ? pl.reduce((a, b) => a + b, 0) / pl.length : null;
    const trajectoryDeg = trajectoryObliquity(track, cy, standing, aspect, o.focalRatio);
    const oblique = (planeDeg ?? 0) > o.warnDeg || (trajectoryDeg ?? 0) > o.warnDeg;
    per.push({ side: cy.side, startFrame: cy.startFrame, endFrame: cy.endFrame, planeDeg, trajectoryDeg, oblique });
    if (oblique && o.excludeOblique && !cy.rejected)
      return { ...cy, rejected: true, rejectReason: 'trajectoire oblique (non parallèle à la caméra)' };
    return cy;
  });
  // médiane pendant la marche (cycles) : en station debout les segments sont verticaux et l'axe n'est pas défini
  const pAll = per.flatMap((c) => (c.planeDeg === null ? [] : [c.planeDeg]));
  const report: OutOfPlaneReport = {
    method: est.method,
    planeDeg: pAll.length ? median(pAll) : null,
    crossCheckDeg: est.crossCheckDeg,
    lengthsDeg: est.lengthsDeg,
    corrected: est.c.some((v) => v !== 1),
    deadZoneDeg: o.deadZoneDeg,
    warnDeg: o.warnDeg,
    cycles: per,
    obliqueCycles: per.filter((p) => p.oblique).length,
    excluded: o.excludeOblique,
  };
  return { cycles: out, report };
}
