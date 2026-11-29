// Générateur SYNTHÉTIQUE de main (21 points MediaPipe Hands) pour tester les critères de validité des répétitions :
// squelette 3D en mètres (proportions d'une main adulte, approximatives), flexion / déviation du poignet,
// pronation-supination, fermeture des doigts, abduction et opposition du pouce, orientation par rapport à la caméra.
// Sorties au format de l'app : `hand` (pixels de l'image, projection orthographique) et `hand3` (points « monde » en
// mètres, centrés sur la main, axes de la caméra : x à droite, y vers le bas, z vers la scène).
// Ne sert qu'aux tests ; aucune valeur clinique.
import type { HandPt } from '../rep-tracker.ts';

type V = [number, number, number];
const D2R = Math.PI / 180;
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sc = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const lerp = (a: V, b: V, t: number): V => add(sc(a, 1 - t), sc(b, t));
/** Rotation d'angle `deg` autour de l'axe 0 (x), 1 (y) ou 2 (z). */
function rot(p: V, axis: 0 | 1 | 2, deg: number): V {
  const c = Math.cos(deg * D2R),
    s = Math.sin(deg * D2R);
  const [x, y, z] = p;
  if (axis === 0) return [x, y * c - z * s, y * s + z * c];
  if (axis === 1) return [x * c + z * s, y, -x * s + z * c];
  return [x * c - y * s, x * s + y * c, z];
}

/** Vue de la caméra : `side` = main de profil (ligne des jointures dans l'axe de la caméra : flexion-extension dans
 *  l'image) ; `palm` = paume face à la caméra, doigts vers le haut ; `back` = dos de la main face à la caméra, pouce en
 *  haut (déviation radiale dans l'image) ; `end` = vue dans l'axe de l'avant-bras, poing vers la caméra ; `top` = main
 *  à plat vue du dessus (mauvais cadrage pour la flexion-extension). */
export type HandView = 'side' | 'palm' | 'back' | 'end' | 'top';

export interface SynthHandOpts {
  view: HandView;
  /** Flexion (+) / extension (−) du poignet (°). */
  flex?: number;
  /** Déviation radiale (+) / ulnaire (−) (°). */
  dev?: number;
  /** Pronation-supination (rotation autour de l'axe de l'avant-bras, °). */
  pron?: number;
  /** Fermeture de chaque doigt (0 = tendu, 1 = poing), index → auriculaire ; un nombre = tous les doigts. */
  curl?: number | readonly number[];
  /** Ouverture du pouce (abduction dans le plan de la paume, °). */
  thumbAbd?: number;
  /** Opposition : doigt visé (0 = index … 3 = auriculaire) et avancement (1 = contact pulpe à pulpe). */
  opp?: { finger: number; s: number };
  /** Rotations supplémentaires de la caméra (°). */
  yaw?: number;
  pitch?: number;
  roll?: number;
  /** Déplacement du poignet dans l'image (mètres, axes de la caméra) : avant-bras qui bouge. */
  shift?: readonly [number, number];
  /** Bruit gaussien (mètres) sur les points 3D et (× échelle) sur l'image. */
  noise?: number;
  rnd?: () => number;
}

// Main droite, repère local : X = côté radial (pouce), Y = doigts, Z = côté palmaire. Poignet à l'origine.
const MCP: readonly V[] = [
  [0.024, 0.088, 0],
  [0.004, 0.095, 0],
  [-0.015, 0.09, 0],
  [-0.032, 0.08, 0],
];
const PHAL: readonly (readonly [number, number, number])[] = [
  [0.042, 0.025, 0.02],
  [0.046, 0.028, 0.022],
  [0.043, 0.027, 0.021],
  [0.034, 0.02, 0.018],
];
const JOINT_FLEX = [85, 100, 70] as const;

function finger(i: number, curl: number): V[] {
  const out: V[] = [MCP[i] as V];
  let p = MCP[i] as V,
    a = 0;
  for (let k = 0; k < 3; k++) {
    a += curl * (JOINT_FLEX[k] as number);
    const L = (PHAL[i] as readonly number[])[k] as number;
    p = add(p, [0, L * Math.cos(a * D2R), L * Math.sin(a * D2R)]);
    out.push(p);
  }
  return out;
}

function thumb(abd: number, fingers: readonly V[][], opp?: { finger: number; s: number }): V[] {
  const cmc: V = [0.022, 0.028, 0.008];
  const open = (d: V): V => add(cmc, rot(d, 2, -abd));
  const pts: V[] = [cmc, open([0.02, 0.022, 0.006]), open([0.032, 0.042, 0.012]), open([0.04, 0.062, 0.016])];
  if (opp) {
    const tip = (fingers[opp.finger] as V[])[3] as V;
    const target: V = add(tip, [0.004, -0.004, 0.006]); // pulpe contre pulpe
    const s = Math.max(0, Math.min(1, opp.s));
    pts[3] = lerp(pts[3] as V, target, s);
    pts[2] = lerp(pts[2] as V, lerp(pts[1] as V, target, 0.6), s);
  }
  return pts;
}

const VIEW: Readonly<Record<HandView, (p: V) => V>> = {
  side: (p) => [p[1], p[2], p[0]], // X → profondeur, Y → droite, Z (palmaire) → bas
  palm: (p) => [p[0], -p[1], -p[2]], // paume vers la caméra, doigts vers le haut
  back: (p) => [p[1], -p[0], p[2]], // pouce en haut, dos de la main vers la caméra
  end: (p) => [p[0], p[2], -p[1]], // doigts vers la caméra
  top: (p) => [p[1], p[0], -p[2]], // main à plat vue de dessus, paume vers le bas (dos vers la caméra)
};

const gauss = (rnd: () => number): number => {
  let s = 0;
  for (let i = 0; i < 6; i++) s += rnd();
  return s - 3;
};

/** Une image : { hand (pixels), hand3 (mètres) }. */
export function synthHand(o: SynthHandOpts): { hand: HandPt[]; hand3: HandPt[] } {
  const curls =
    typeof o.curl === 'number' || o.curl === undefined ? [0, 0, 0, 0].map(() => (o.curl as number) || 0) : o.curl;
  const fingers = [0, 1, 2, 3].map((i) => finger(i, curls[i] ?? 0));
  const th = thumb(o.thumbAbd ?? 25, fingers, o.opp);
  const local: V[] = [[0, 0, 0], ...th, ...fingers.flat()];
  // poignet : flexion (autour de X, radio-ulnaire), déviation (autour de Z), puis avant-bras (autour de Y)
  const moved = local.map((p, i) => {
    let q = p;
    if (i > 0) q = rot(rot(q, 0, o.flex ?? 0), 2, -(o.dev ?? 0));
    return rot(q, 1, o.pron ?? 0);
  });
  const cam = moved.map((p) => {
    let q = VIEW[o.view](p);
    q = rot(q, 1, o.yaw ?? 0);
    q = rot(q, 0, o.pitch ?? 0);
    q = rot(q, 2, o.roll ?? 0);
    return q;
  });
  const rnd = o.rnd ?? Math.random;
  const nz = (): number => (o.noise ? gauss(rnd) * o.noise : 0);
  const sh = o.shift ?? [0, 0];
  const c = sc(add(cam[0] as V, cam[9] as V), 0.5);
  const hand3: HandPt[] = cam.map((p) => ({
    x: p[0] - c[0] + nz(),
    y: p[1] - c[1] + nz(),
    z: p[2] - c[2] + nz() * 1.5,
  }));
  const PX = 2500; // pixels par mètre (main ≈ 450 px)
  const hand: HandPt[] = cam.map((p) => ({
    x: 500 + (p[0] + sh[0]) * PX + nz() * PX,
    y: 600 + (p[1] + sh[1]) * PX + nz() * PX,
  }));
  return { hand, hand3 };
}
