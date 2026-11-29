// Catalogue des tests d'amplitude mesurés par la caméra (goniométrie 2D / 3D à partir des points MediaPipe Pose + Hand).
// Fonctions pures : aucune dépendance au navigateur (testées dans tests/rom.test.mjs).
//
// Entrée de chaque calcul : une « image » f = { lm, w, h, world?, hand? }
//   lm    : 33 points de pose normalisés (0–1) de l'image BRUTE (non retournée), avec .visibility
//   w, h  : taille de l'image en pixels (corrige le rapport largeur/hauteur : on travaille en pixels carrés)
//   world : (option) 33 points 3D en mètres (worldLandmarks), origine au milieu des hanches, x → droite de l'image, y ↓, z : plus petit = plus près de la caméra
//   hand  : (option) { lm: 21 points normalisés de la main, world? }
//   seg   : (option) longueurs vraies des segments (pixels) issues de la calibration debout (out-of-plane.ts)
//   oop   : (option) seuils de la correction hors plan
// Correction hors plan (ADR 0010) : avec `world` et/ou `seg`, coude, genou, hanche, flexion/abduction d'épaule et
// fente de cheville deviennent des angles 3D dès que l'inclinaison d'un segment dépasse 10° (fondu jusqu'à 20°) ;
// au-delà de 25° : `outOfPlane: true` et `q` réduit. Sans `world` ni `seg`, calcul 2D strictement inchangé.
// Sortie : { deg, vis, q?, draw? } ou null (point manquant / vue impossible)
//   deg  : valeur du test (degrés, ou % de la longueur de jambe pour la flexion lombaire)
//   vis  : visibilité minimale des points utilisés (0–1)
//   q    : facteur de qualité (0–1) quand deux estimations (2D / 3D) divergent
//   draw : { c, a, b } vertex et deux extrémités (pixels de l'image) pour dessiner l'arc d'angle en direct
//
// Conventions : y vers le bas dans l'image. Côté 'L' / 'R' = côté du PATIENT (point 11 / 23… = gauche du patient).
// « Avant » (vue de profil) = sens où regarde le patient. Les valeurs de référence viennent de l'AAOS (Greene & Heckman,
// The Clinical Measurement of Joint Motion, 1994) et des Guides de l'AMA (5e éd.) ; elles sont indicatives (âge, sexe, morphologie).

import type { Landmark } from './index.ts';
import {
  fromUpOf,
  interiorOf,
  robustAngle,
  segmentOf,
  withOutOfPlane,
  type AngleMethod,
  type DepthSources,
  type OutOfPlaneConfig,
  type RobustAngle,
  type TrueLengths,
} from './out-of-plane.ts';

/** Côté du PATIENT (point 11 / 23… = gauche du patient). */
export type Side = 'L' | 'R';

export interface Pt {
  x: number;
  y: number;
}
/** Point en pixels avec sa visibilité (0–1). */
interface VPt extends Pt {
  v: number;
}
interface Pt3 {
  x: number;
  y: number;
  z: number;
}

/** Image : 33 points de pose normalisés, taille en pixels, points 3D (m) et main facultatifs. */
export interface RomFrame {
  readonly lm?: readonly Landmark[] | null | undefined;
  readonly w: number;
  readonly h: number;
  readonly world?: readonly (Pt3 | undefined)[] | null | undefined;
  readonly hand?: { readonly lm?: readonly Landmark[]; readonly world?: readonly Landmark[] } | null | undefined;
  /** (option) longueurs vraies des segments (pixels, image courante) : correction par raccourcissement apparent. */
  readonly seg?: TrueLengths | null | undefined;
  /** (option) seuils de la correction hors plan (ADR 0010). */
  readonly oop?: Partial<OutOfPlaneConfig> | null | undefined;
}

/** Sommet et deux extrémités (pixels) pour dessiner l'arc d'angle. */
export interface RomDraw {
  c: Pt;
  a: Pt;
  b: Pt;
}

/** Résultat d'un calcul : valeur, visibilité minimale, facteur de qualité et tracé facultatifs. */
export interface RomResult {
  deg: number;
  vis: number;
  q?: number;
  draw?: RomDraw | null;
  /** Mesure peu fiable car hors du plan de la caméra (ADR 0010) : tronc mal orienté OU membre sorti du plan. */
  outOfPlane?: boolean;
  /** Le TRONC n'est pas orienté comme la vue l'exige (consigne « Fais face » / « Tourne-toi de profil »). */
  trunkOff?: boolean;
  /** Le tronc est bien orienté mais le MEMBRE sort du plan de mesure (consigne propre au test). */
  limbOff?: boolean;
  /** Inclinaison hors plan estimée (°). */
  tiltDeg?: number | null;
  /** Méthode retenue : 2D brut, 3D monde, 2D corrigé ou fusion. */
  method?: AngleMethod;
}

export type RomCalc = (f: RomFrame, side: Side) => RomResult | null;

const DEG = 180 / Math.PI;
const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));

// Indices MediaPipe Pose
export const LM = {
  nose: 0,
  ear: { L: 7, R: 8 },
  sh: { L: 11, R: 12 },
  el: { L: 13, R: 14 },
  wr: { L: 15, R: 16 },
  pinky: { L: 17, R: 18 },
  idx: { L: 19, R: 20 },
  hip: { L: 23, R: 24 },
  kn: { L: 25, R: 26 },
  an: { L: 27, R: 28 },
  heel: { L: 29, R: 30 },
  ft: { L: 31, R: 32 },
};
const other = (s: Side): Side => (s === 'L' ? 'R' : 'L');
const vis = (l: Landmark | null | undefined): number => (l ? (l.visibility ?? 1) : 0);

// ---------- Géométrie ----------
const P = (f: RomFrame, i: number): VPt | null => {
  const l = f.lm && f.lm[i];
  return l ? { x: l.x * f.w, y: l.y * f.h, v: vis(l) } : null;
};
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
const cross = (a: Pt, b: Pt): number => a.x * b.y - a.y * b.x;
const len = (a: Pt): number => Math.hypot(a.x, a.y);
/** Angle non signé entre deux vecteurs (0–180°). */
export const angleBetween = (u: Pt, v: Pt): number => Math.atan2(Math.abs(cross(u, v)), dot(u, v)) * DEG;
/** Angle de u vers v, positif quand v est du côté de `ref` par rapport à u (0–180° dans les deux sens). */
export function signedToward(u: Pt, v: Pt, ref: Pt): number {
  const a = angleBetween(u, v),
    cu = cross(u, v),
    cr = cross(u, ref);
  if (Math.abs(cu) < 1e-9 || Math.abs(cr) < 1e-9) return a;
  return cu > 0 === cr > 0 ? a : -a;
}
const minVis = (...pts: readonly (VPt | null | undefined)[]): number => Math.min(...pts.map((p) => (p ? p.v : 0)));

// ---------- Correction hors plan (ADR 0010) ----------
/** Sources 3D de l'image (worldLandmarks, z normalisés, longueurs vraies) ; null = calcul 2D strict (inchangé). */
function depthOf(f: RomFrame): DepthSources | null {
  if (!f.world && !f.seg) return null;
  return {
    world: f.world ?? null,
    z: f.lm ? f.lm.map((l) => (l && typeof l.z === 'number' ? l.z : null)) : null,
    lengths: f.seg ?? null,
  };
}
/** Angle robuste entre les segments sommet → a et sommet → b (indices MediaPipe), ou null sans sources 3D. */
function robustAt(
  f: RomFrame,
  c: Pt,
  ci: number,
  a: Pt,
  ai: number,
  b: Pt | null,
  bi: number | null,
): RobustAngle | null {
  const S = depthOf(f);
  if (!S) return null;
  const sa = segmentOf(sub(a, c), ci, ai, S);
  if (b === null || bi === null) return robustAngle([sa], fromUpOf, withOutOfPlane(f.oop));
  return robustAngle([sa, segmentOf(sub(b, c), ci, bi, S)], interiorOf, withOutOfPlane(f.oop));
}
/** Champs de qualité ajoutés au résultat quand la correction a pu être évaluée. */
const oopFields = (r: RobustAngle, q = 1): Pick<RomResult, 'q' | 'outOfPlane' | 'tiltDeg' | 'method'> => ({
  q: Math.round(q * r.confidence * 1000) / 1000,
  outOfPlane: r.outOfPlane,
  tiltDeg: r.tiltDeg,
  method: r.method,
});

/** Sens où regarde le patient en vue de profil : +1 = vers la droite de l'image, −1 = vers la gauche, 0 = inconnu.
 *  `prefer: 'foot'` (fente cheville) : orientation du pied ; sinon nez / oreilles puis pied. */
export function facing(f: RomFrame, side: Side, prefer = 'head'): number {
  const head = () => {
    const n = P(f, LM.nose),
      eL = P(f, LM.ear.L),
      eR = P(f, LM.ear.R);
    const ears = [eL, eR].filter((e): e is VPt => !!e && e.v >= 0.4);
    if (!n || n.v < 0.4 || !ears.length) return 0;
    const ex = ears.reduce((s, e) => s + e.x, 0) / ears.length,
      d = n.x - ex;
    return Math.abs(d) > 0.01 * f.h ? Math.sign(d) : 0;
  };
  const foot = () => {
    for (const s of [side, other(side)]) {
      const h = P(f, LM.heel[s]),
        t = P(f, LM.ft[s]);
      if (h && t && h.v >= 0.4 && t.v >= 0.4 && Math.abs(t.x - h.x) > 0.01 * f.h) return Math.sign(t.x - h.x);
    }
    return 0;
  };
  return prefer === 'foot' ? foot() || head() : head() || foot();
}

/** Rapport largeur des épaules / longueur du tronc : ≈ 0,5–0,9 de face, < 0,28 de profil (même mesure que placement.js). */
export function planeRatio(lm: readonly Landmark[] | null | undefined, w = 1, h = 1): number | null {
  if (!lm) return null;
  const q = (i: number): Pt | null => {
    const l = lm[i];
    return l && vis(l) >= 0.5 ? { x: l.x * w, y: l.y * h } : null;
  };
  const sL = q(11),
    sR = q(12),
    hL = q(23),
    hR = q(24);
  if (!sL || !sR || (!hL && !hR)) return null;
  const sh = { x: (sL.x + sR.x) / 2, y: (sL.y + sR.y) / 2 };
  const hp = (hL && hR ? { x: (hL.x + hR.x) / 2, y: (hL.y + hR.y) / 2 } : hL || hR) as Pt;
  const torso = len(sub(sh, hp));
  return torso > 1e-6 ? len(sub(sL, sR)) / torso : null;
}

// ---------- Repère anatomique du tronc (worldLandmarks) ----------
// Goniométrie clinique (Norkin & White, Measurement of Joint Motion, 5e éd., 2016 ; AAOS / Greene & Heckman 1994) :
//  - abduction d'épaule : branche fixe parallèle à la ligne médiane du sternum (axe du tronc), branche mobile le long
//    de l'humérus, mouvement mesuré dans le PLAN FRONTAL, 0° = bras le long du corps ;
//  - flexion d'épaule : branche fixe le long de la ligne médio-axillaire du tronc, mouvement mesuré dans le PLAN SAGITTAL.
// L'angle 3D « intérieur » tronc–bras (élévation totale) n'est donc PAS la mesure clinique : un bras au repos légèrement
// en avant du tronc (ou écarté, pour la flexion) le gonfle de 15–30° (cas réel : abduction lue 25–35° bras le long du corps).
// On projette le bras dans le plan anatomique du tronc ; la composante hors de ce plan sert seulement à la consigne.

/** Seuils de l'orientation du tronc et du membre (abduction / flexion d'épaule). */
export const PLANE_TH = Object.freeze({
  /** Tronc tourné de moins de `trunkDeadDeg` par rapport à la vue attendue : l'image EST le plan anatomique (2D exact). */
  trunkDeadDeg: 12,
  /** Fondu 2D → projection 3D dans le repère du tronc entre `trunkDeadDeg` et `trunkDeadDeg + trunkBlendDeg`. */
  trunkBlendDeg: 15,
  /** Au-delà : le tronc n'est réellement pas de face / de profil (consigne « Fais face » / « Tourne-toi de profil »). */
  trunkWarnDeg: 30,
  /** Bras sorti du plan anatomique de plus de `limbWarnDeg` (scaption marquée, flexion écartée)… */
  limbWarnDeg: 35,
  /** … alors qu'il est élevé d'au moins `limbMinElevDeg` (au repos, la direction du bras n'a pas de sens clinique). */
  limbMinElevDeg: 25,
});

interface TrunkFrame {
  /** Unitaires : bas (milieu des épaules → milieu des hanches), latéral vers le côté testé, normale (avant, si connue). */
  down: Pt3;
  lat: Pt3;
  n: Pt3;
}
const dot3 = (a: Pt3, b: Pt3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const sub3p = (a: Pt3, b: Pt3): Pt3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const mid3 = (a: Pt3, b: Pt3): Pt3 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
const unit3 = (a: Pt3): Pt3 | null => {
  const n = Math.hypot(a.x, a.y, a.z);
  return n > 1e-9 ? { x: a.x / n, y: a.y / n, z: a.z / n } : null;
};
const fin3 = (p: Pt3 | undefined | null): p is Pt3 =>
  !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);

/** Repère du tronc dans les worldLandmarks (indépendant du miroir : la normale est orientée vers le nez). */
function trunkFrame(f: RomFrame, side: Side): TrunkFrame | null {
  const W = f.world;
  if (!W) return null;
  const sA = W[LM.sh[side]],
    sB = W[LM.sh[other(side)]],
    hA = W[LM.hip[side]],
    hB = W[LM.hip[other(side)]];
  if (!fin3(sA) || !fin3(sB) || !fin3(hA) || !fin3(hB)) return null;
  const ms = mid3(sA, sB);
  const down = unit3(sub3p(mid3(hA, hB), ms));
  const l0 = sub3p(sA, sB);
  if (!down) return null;
  const lat = unit3(sub3p(l0, { x: down.x * dot3(l0, down), y: down.y * dot3(l0, down), z: down.z * dot3(l0, down) }));
  if (!lat) return null;
  let n: Pt3 = {
    x: down.y * lat.z - down.z * lat.y,
    y: down.z * lat.x - down.x * lat.z,
    z: down.x * lat.y - down.y * lat.x,
  };
  const nose = W[LM.nose];
  if (fin3(nose) && dot3(sub3p(nose, ms), n) < 0) n = { x: -n.x, y: -n.y, z: -n.z };
  return { down, lat, n };
}

/** Rotation (°) du tronc autour de son axe par rapport à la vue attendue, d'après l'axe des épaules : 0 = patient
 *  parfaitement de face (axe des épaules dans le plan de l'image) ou de profil (axe des épaules dans l'axe de la caméra).
 *  Une inclinaison du tronc en profondeur (téléphone plus haut ou plus bas que la poitrine : 10–15° sur les données
 *  réelles) ne compte pas : elle ne fait pas sortir le plan frontal / sagittal de l'image. */
const misalignOf = (tf: TrunkFrame, view: string): number => {
  const z = clamp(Math.abs(tf.lat.z), 0, 1);
  return (view === 'side' ? Math.acos(z) : Math.asin(z)) * DEG;
};
/** Rotation du tronc par rapport à la vue attendue ('front' / 'side') ; null sans worldLandmarks. */
export function trunkMisalign(f: RomFrame, view: string): number | null {
  const tf = trunkFrame(f, 'L');
  return tf ? misalignOf(tf, view) : null;
}

/** Bras dans le plan anatomique du tronc : angle (0 = le long du corps, signé), sortie du plan (°), écart du tronc. */
interface PlanarArm {
  deg: number;
  offDeg: number;
  misalign: number;
}
function planarArm(f: RomFrame, side: Side, plane: 'frontal' | 'sagittal'): PlanarArm | null {
  const tf = trunkFrame(f, side);
  const W = f.world;
  if (!tf || !W) return null;
  const s = W[LM.sh[side]],
    e = W[LM.el[side]];
  if (!fin3(s) || !fin3(e)) return null;
  const a = sub3p(e, s);
  const n = Math.hypot(a.x, a.y, a.z);
  if (n < 1e-9) return null;
  const dn = dot3(a, tf.down);
  // frontal : composante latérale (vers l'extérieur = abduction) ; sagittal : composante avant (flexion)
  const inP = plane === 'frontal' ? dot3(a, tf.lat) : dot3(a, tf.n);
  const outP = plane === 'frontal' ? dot3(a, tf.n) : dot3(a, tf.lat);
  return {
    deg: Math.atan2(inP, dn) * DEG,
    offDeg: Math.asin(clamp(Math.abs(outP) / n, 0, 1)) * DEG,
    misalign: misalignOf(tf, plane === 'frontal' ? 'front' : 'side'),
  };
}

/** Angle d'épaule dans un plan anatomique : 2D exact quand le tronc est bien orienté (l'image est le plan anatomique),
 *  fondu vers la projection 3D dans le repère du tronc quand il est tourné ; indicateurs tronc / membre hors plan. */
function planarShoulder(
  f: RomFrame,
  side: Side,
  plane: 'frontal' | 'sagittal',
  d2: number,
  vis: number,
  draw: RomDraw,
): RomResult {
  const base: RomResult = { deg: d2, vis, draw };
  const pa = planarArm(f, side, plane);
  if (pa) {
    const th = PLANE_TH;
    const a = clamp((pa.misalign - th.trunkDeadDeg) / th.trunkBlendDeg, 0, 1);
    const deg = a === 0 ? d2 : d2 + a * (pa.deg - d2);
    const trunkOff = pa.misalign > th.trunkWarnDeg;
    const limbOff = !trunkOff && pa.offDeg > th.limbWarnDeg && Math.abs(deg) >= th.limbMinElevDeg;
    const q = (trunkOff ? 0.6 : 1) * (limbOff ? 0.7 : 1);
    return {
      ...base,
      deg,
      q,
      outOfPlane: trunkOff || limbOff,
      trunkOff,
      limbOff,
      tiltDeg: Math.round(Math.max(pa.misalign, pa.offDeg) * 10) / 10,
      method: a === 0 ? 'raw' : 'world',
    };
  }
  // sans worldLandmarks : raccourcissement apparent du bras (longueur vraie de la calibration) → bras hors plan
  const S = depthOf(f);
  if (S && S.lengths) {
    const seg = segmentOf(sub(draw.b, draw.c), LM.sh[side], LM.el[side], S);
    const r = robustAngle([seg], fromUpOf, withOutOfPlane(f.oop));
    const t = r.tiltDeg;
    if (t !== null) {
      const limbOff = t > PLANE_TH.limbWarnDeg && Math.abs(d2) >= PLANE_TH.limbMinElevDeg;
      return {
        ...base,
        q: limbOff ? 0.7 : 1,
        outOfPlane: limbOff,
        limbOff,
        trunkOff: false,
        tiltDeg: t,
        method: 'raw',
      };
    }
  }
  return base;
}

// ---------- Calculs d'angle ----------
// Flexion d'épaule (vue de profil) : angle entre le tronc (épaule → hanche, ligne médio-axillaire) et le bras (épaule → coude)
// dans le plan SAGITTAL, positif quand le bras part vers l'avant. La référence est le tronc (pas la verticale) : une inclinaison
// du tronc est compensée. Corps tourné : projection du bras dans le plan sagittal du tronc (pas l'angle 3D d'élévation,
// qu'un bras écarté sur le côté gonfle).
function shoulderFlex(f: RomFrame, side: Side): RomResult | null {
  const sh = P(f, LM.sh[side]),
    el = P(f, LM.el[side]),
    hip = P(f, LM.hip[side]),
    fc = facing(f, side);
  if (!sh || !el || !hip || !fc) return null;
  const u = sub(hip, sh),
    v = sub(el, sh);
  const d2 = signedToward(u, v, { x: fc, y: 0 });
  return planarShoulder(f, side, 'sagittal', d2, minVis(sh, el, hip), { c: sh, a: hip, b: el });
}
// Abduction d'épaule (vue de face) : angle entre l'axe du tronc (ligne médiane : milieu des épaules → milieu des hanches,
// comme la branche fixe du goniomètre parallèle au sternum) et le bras, dans le plan FRONTAL, positif quand le bras
// s'éloigne du corps. Pas la ligne épaule → hanche du même côté : les hanches étant plus étroites que les épaules, elle
// penche vers le dedans de 7–10° et gonfle d'autant toute la mesure (repos lu ≈ 20° au lieu de ≈ 5–10°).
function shoulderAbd(f: RomFrame, side: Side): RomResult | null {
  const sh = P(f, LM.sh[side]),
    el = P(f, LM.el[side]),
    hip = P(f, LM.hip[side]),
    sh2 = P(f, LM.sh[other(side)]),
    hip2 = P(f, LM.hip[other(side)]);
  if (!sh || !el || !hip || !sh2) return null;
  const midAxis =
    hip2 && hip2.v >= 0.4 && hip.v >= 0.4
      ? sub({ x: (hip.x + hip2.x) / 2, y: (hip.y + hip2.y) / 2 }, { x: (sh.x + sh2.x) / 2, y: (sh.y + sh2.y) / 2 })
      : sub(hip, sh);
  const u = len(midAxis) > 1e-6 ? midAxis : sub(hip, sh),
    v = sub(el, sh),
    out = { x: Math.sign(sh.x - sh2.x) || (side === 'L' ? 1 : -1), y: 0 };
  const d2 = signedToward(u, v, out);
  // tracé : branche fixe parallèle à l'axe du tronc, issue de l'épaule
  const k = len(sub(hip, sh)) / Math.max(1e-6, len(u));
  const a = { x: sh.x + u.x * k, y: sh.y + u.y * k };
  return planarShoulder(f, side, 'frontal', d2, minVis(sh, el, hip, sh2), { c: sh, a, b: el });
}
// Rotation externe d'épaule, coude au corps fléchi à 90° (vue de face). Le mouvement est dans le plan horizontal : de face l'avant-bras
// pointe vers la caméra (raccourci en 2D). Deux estimations :
//  (2D) décalage latéral du poignet par rapport au coude, ramené à la longueur d'avant-bras (≈ 0,79 × longueur du bras, anthropométrie de Winter) :
//       RE = asin(décalage / longueur). Précis près de 0–60°, mais l'arcsinus devient sensible près de 90° ;
//  (3D) vecteur coude → poignet des worldLandmarks projeté dans le plan transversal du tronc (axe latéral = épaules, avant = perpendiculaire) :
//       RE = atan2(composante latérale externe, composante avant). La profondeur z de MediaPipe est bruitée (± 15–20°).
// Moyenne pondérée (60 % 2D / 40 % 3D) si les deux concordent à 25° près ; sinon 2D seul et qualité réduite.
export const FOREARM_RATIO = 0.79;
function shoulderER(f: RomFrame, side: Side): RomResult | null {
  const sh = P(f, LM.sh[side]),
    sh2 = P(f, LM.sh[other(side)]),
    el = P(f, LM.el[side]),
    wr = P(f, LM.wr[side]);
  if (!sh || !sh2 || !el || !wr) return null;
  const l2 = sub(P(f, LM.sh.L) as VPt, P(f, LM.sh.R) as VPt),
    n2 = len(l2);
  const upper = len(sub(el, sh));
  if (!n2 || upper < 1e-6) return null;
  const out2 = { x: ((side === 'L' ? 1 : -1) * l2.x) / n2, y: ((side === 'L' ? 1 : -1) * l2.y) / n2 };
  const off = dot(sub(wr, el), out2);
  const er2 = Math.asin(clamp(off / (FOREARM_RATIO * upper), -1, 1)) * DEG;
  let deg = er2,
    q = 1;
  const W = f.world;
  const wEl = W?.[LM.el[side]],
    wWr = W?.[LM.wr[side]],
    wShL = W?.[LM.sh.L],
    wShR = W?.[LM.sh.R];
  if (wEl && wWr && wShL && wShR) {
    const wl = { x: wShL.x - wShR.x, y: wShL.z - wShR.z },
      nl = len(wl);
    if (nl > 1e-6) {
      const lx = wl.x / nl,
        lz = wl.y / nl,
        s = side === 'L' ? 1 : -1;
      const e = { x: wWr.x - wEl.x, y: wWr.z - wEl.z };
      const outc = s * (e.x * lx + e.y * lz),
        fwd = e.x * lz - e.y * lx; // avant = (lz, −lx) dans (x, z) : vers la caméra (−z) quand le patient est de face
      const er3 = Math.atan2(outc, fwd) * DEG;
      if (Number.isFinite(er3)) {
        if (Math.abs(er3 - er2) <= 25) deg = 0.6 * er2 + 0.4 * er3;
        else q = 0.7;
      }
    }
  }
  return { deg, vis: minVis(sh, sh2, el, wr), q, draw: null };
}
// Angle intérieur en un sommet (180° = segment droit)
const interior = (a: Pt, c: Pt, b: Pt): number => angleBetween(sub(a, c), sub(b, c));
// Coude : flexion = 180° − angle intérieur épaule–coude–poignet (0° = bras tendu). L'extension est rapportée comme DÉFICIT d'extension
// (même mesure, valeur plus petite = meilleure) : l'hyperextension (recurvatum) n'est pas détectée en 2D.
function elbowAngle(f: RomFrame, side: Side): RomResult | null {
  const sh = P(f, LM.sh[side]),
    el = P(f, LM.el[side]),
    wr = P(f, LM.wr[side]);
  if (!sh || !el || !wr) return null;
  const base = {
    deg: 180 - interior(sh, el, wr),
    vis: minVis(sh, el, wr),
    draw: { c: el, a: { x: el.x + (el.x - sh.x), y: el.y + (el.y - sh.y) }, b: wr },
  };
  const r = robustAt(f, el, LM.el[side], sh, LM.sh[side], wr, LM.wr[side]);
  return r ? { ...base, deg: r.method === 'raw' ? base.deg : 180 - r.deg, ...oopFields(r) } : base;
}
// Poignet : angle entre l'avant-bras (coude → poignet, pose) et l'axe de la main (poignet → base du majeur, points 0 → 9 de la main ;
// sinon poignet → milieu index/auriculaire de la pose). Avant-bras à plat, paume vers le bas, main dépassant du bord (vue de profil) :
// main au-dessus de la ligne de l'avant-bras = extension, en dessous = flexion.
/** Déviation du poignet : `up` > 0 = main au-dessus de la ligne de l'avant-bras (extension). */
export interface WristDev {
  up: number;
  vis: number;
  draw: RomDraw;
}

function wristDev(f: RomFrame, side: Side): WristDev | null {
  const el = P(f, LM.el[side]),
    wr = P(f, LM.wr[side]);
  if (!el || !wr) return null;
  const d = sub(wr, el);
  if (len(d) < 1e-6) return null;
  let hv: Pt | null = null,
    hvis = 0;
  const H = f.hand && f.hand.lm && f.hand.lm.length === 21 ? f.hand.lm : null;
  if (H) {
    const H0 = H[0] as Landmark,
      H9 = H[9] as Landmark;
    const h0 = { x: H0.x * f.w, y: H0.y * f.h },
      h9 = { x: H9.x * f.w, y: H9.y * f.h };
    if (len(sub(h0, wr)) <= 0.35 * len(d)) {
      hv = sub(h9, h0);
      hvis = 1;
    }
  }
  if (!hv) {
    const a = P(f, LM.idx[side]),
      b = P(f, LM.pinky[side]);
    if (!a || !b) return null;
    hv = sub({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, wr);
    hvis = Math.min(a.v, b.v);
  }
  if (len(hv) < 1e-6) return null;
  const up = angleBetween(d, hv) * (cross(d, hv) * d.x < 0 ? 1 : -1); // + = main au-dessus (extension)
  return {
    up,
    vis: Math.min(minVis(el, wr), hvis),
    draw: { c: wr, a: { x: wr.x + d.x, y: wr.y + d.y }, b: { x: wr.x + hv.x, y: wr.y + hv.y } },
  };
}
// Hanche : flexion = 180° − angle intérieur épaule–hanche–genou (couché sur le dos ou debout, genou vers la poitrine). Une bascule du bassin
// ou une flexion lombaire fait gonfler la valeur : le bassin doit rester à plat (autre jambe tendue).
function hipFlex(f: RomFrame, side: Side): RomResult | null {
  const sh = P(f, LM.sh[side]),
    hip = P(f, LM.hip[side]),
    kn = P(f, LM.kn[side]);
  if (!sh || !hip || !kn) return null;
  const base = {
    deg: 180 - interior(sh, hip, kn),
    vis: minVis(sh, hip, kn),
    draw: { c: hip, a: { x: hip.x + (hip.x - sh.x), y: hip.y + (hip.y - sh.y) }, b: kn },
  };
  const r = robustAt(f, hip, LM.hip[side], sh, LM.sh[side], kn, LM.kn[side]);
  return r ? { ...base, deg: r.method === 'raw' ? base.deg : 180 - r.deg, ...oopFields(r) } : base;
}
// Genou : flexion = 180° − angle intérieur hanche–genou–cheville ; extension = déficit d'extension (0° = jambe tendue).
function kneeAngle(f: RomFrame, side: Side): RomResult | null {
  const hip = P(f, LM.hip[side]),
    kn = P(f, LM.kn[side]),
    an = P(f, LM.an[side]);
  if (!hip || !kn || !an) return null;
  const base = {
    deg: 180 - interior(hip, kn, an),
    vis: minVis(hip, kn, an),
    draw: { c: kn, a: { x: kn.x + (kn.x - hip.x), y: kn.y + (kn.y - hip.y) }, b: an },
  };
  const r = robustAt(f, kn, LM.kn[side], hip, LM.hip[side], an, LM.an[side]);
  return r ? { ...base, deg: r.method === 'raw' ? base.deg : 180 - r.deg, ...oopFields(r) } : base;
}
// Cheville, fente genou au mur : inclinaison du tibia (cheville → genou) par rapport à la verticale, positive vers l'avant (sens du pied).
// Mesure en charge (« weight-bearing lunge test »), ≠ dorsiflexion goniométrique sans charge (AAOS 20°).
function ankleLunge(f: RomFrame, side: Side): RomResult | null {
  const kn = P(f, LM.kn[side]),
    an = P(f, LM.an[side]),
    fc = facing(f, side, 'foot');
  if (!kn || !an || !fc) return null;
  const deg = Math.atan2((kn.x - an.x) * fc, an.y - kn.y) * DEG;
  const base = { deg, vis: minVis(kn, an), draw: { c: an, a: { x: an.x, y: an.y - 1 }, b: kn } };
  // hors plan : inclinaison 3D du tibia par rapport à la verticale, signe (vers l'avant) donné par l'image
  const r = robustAt(f, an, LM.an[side], kn, LM.kn[side], null, null);
  return r ? { ...base, deg: r.method === 'raw' ? deg : (deg < 0 ? -1 : 1) * r.deg, ...oopFields(r) } : base;
}
// Rotation cervicale (vue de face). Lacet de la tête estimé par le décalage horizontal du nez par rapport au milieu des oreilles,
// rapporté à la largeur des épaules : le bout du nez est ≈ 0,30 × largeur des épaules en avant de l'axe des oreilles
// (tragion–pronasale ≈ 11–12 cm ; biacromial ≈ 38–40 cm) → sin(lacet) = décalage / (0,30 × largeur d'épaules).
// Avec les worldLandmarks : lacet = atan2(nez · axe latéral, nez · avant) dans le plan horizontal ; moyenne 50/50 si accord à 20°.
// Limites : le tronc doit rester de face (les épaules qui tournent faussent la mesure), la précision baisse au-delà de ~60° (oreille cachée).
export const NOSE_DEPTH = 0.3;
function cervicalYaw(f: RomFrame): RomResult | null {
  const n = P(f, LM.nose),
    eL = P(f, LM.ear.L),
    eR = P(f, LM.ear.R),
    sL = P(f, LM.sh.L),
    sR = P(f, LM.sh.R);
  if (!n || !sL || !sR || (!eL && !eR)) return null;
  const ears = [eL, eR].filter((e): e is VPt => !!e && e.v >= 0.3),
    mx = ears.length ? ears.reduce((s, e) => s + e.x, 0) / ears.length : null;
  if (mx === null) return null;
  const shW = len(sub(sL, sR));
  if (shW < 1e-6) return null;
  const y2 = Math.asin(clamp((n.x - mx) / (NOSE_DEPTH * shW), -1, 1)) * DEG; // + = vers la gauche du patient (droite de l'image)
  let deg = y2,
    q = 1;
  const W = f.world;
  if (W && W[0] && W[7] && W[8] && W[11] && W[12]) {
    const l = { x: W[11].x - W[12].x, z: W[11].z - W[12].z },
      nl = Math.hypot(l.x, l.z);
    if (nl > 1e-6) {
      const lx = l.x / nl,
        lz = l.z / nl,
        mxw = (W[7].x + W[8].x) / 2,
        mzw = (W[7].z + W[8].z) / 2;
      const d = { x: W[0].x - mxw, z: W[0].z - mzw };
      const lat = d.x * lx + d.z * lz,
        fwd = d.x * lz - d.z * lx; // avant = (lz, −lx) : vers la caméra (−z) quand le patient est de face
      const y3 = Math.atan2(lat, fwd) * DEG;
      if (Number.isFinite(y3)) {
        if (Math.abs(y3 - y2) <= 20) deg = 0.5 * y2 + 0.5 * y3;
        else q = 0.7;
      }
    }
  }
  return { deg, vis: minVis(n, sL, sR, ...ears), q, draw: null };
}
// Flexion lombaire (debout, vue de profil) : hauteur du bout des doigts au-dessus du sol, en % de la longueur de jambe (hanche → cheville).
// 0 % = doigts au sol. Ce n'est PAS un angle : mesure indirecte, utile pour suivre l'évolution d'un même patient, pas pour comparer.
function lumbarFloor(f: RomFrame, side: Side): RomResult | null {
  const hip = P(f, LM.hip[side]),
    an = P(f, LM.an[side]),
    fi = P(f, LM.idx[side]) || P(f, LM.wr[side]),
    wr = P(f, LM.wr[side]);
  const heel = P(f, LM.heel[side]),
    ft = P(f, LM.ft[side]);
  if (!hip || !an || !fi) return null;
  const floor = Math.max(...[an, heel, ft].filter((p): p is VPt => !!p).map((p) => p.y));
  const tip = Math.max(fi.y, wr ? wr.y : fi.y);
  const leg = len(sub(an, hip));
  if (leg < 1e-6) return null;
  return { deg: Math.max(0, ((floor - tip) / leg) * 100), vis: minVis(hip, an, fi), draw: null };
}

const flexSigned = <T extends { deg: number }>(r: T | null | undefined, k: number): T | null =>
  r ? { ...r, deg: r.deg * k } : null;

/** Calcul de flexion/extension du poignet (k = −1 : flexion, 1 : extension), pour le catalogue des tests. */
export const wrist =
  (k: number): RomCalc =>
  (f, side) => {
    const r = wristDev(f, side);
    return r ? { deg: r.up * k, vis: r.vis, draw: r.draw } : null;
  };
/** Calcul de rotation cervicale : le signe dépend du côté testé. */
export const cerv: RomCalc = (f, side) => {
  const r = cervicalYaw(f);
  return r ? { ...r, deg: side === 'L' ? r.deg : -r.deg } : null;
};

export const CALC = {
  shoulderFlex,
  shoulderAbd,
  shoulderER,
  elbowAngle,
  wristDev,
  hipFlex,
  kneeAngle,
  ankleLunge,
  cervicalYaw,
  lumbarFloor,
  flexSigned,
};
