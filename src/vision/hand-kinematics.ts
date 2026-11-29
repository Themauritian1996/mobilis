// Cinématique de la main (21 points MediaPipe Hands) pour juger si une répétition respecte le mouvement prescrit :
// repère 3D de la main, décomposition d'un changement d'orientation en flexion-extension / déviation / rotation de
// l'avant-bras, contacts pouce–pulpe, fermeture de chaque doigt. Fonctions pures, sans navigateur.
//
// Repère (points « monde » en mètres de MediaPipe, axes de la caméra : x à droite, y vers le bas, z vers la scène) :
//   u = poignet (0) → tête du 3e métacarpien (9)         axe long de la main (≈ axe de l'avant-bras, poignet neutre)
//   n = u × (index 5 → auriculaire 17), normalisé         normale à la paume
//   w = n × u                                               axe radio-ulnaire (ligne des têtes métacarpiennes)
// Flexion-extension = rotation autour de w (u bouge vers n) ; déviation radiale / ulnaire = rotation autour de n
// (u bouge vers w) ; pronation-supination = rotation autour de u (w tourne autour de u).

/** Point 2D (pixels) ou 3D (mètres). */
export interface HP {
  x: number;
  y: number;
  z?: number;
}
export interface V3 {
  x: number;
  y: number;
  z: number;
}

const DEG = 180 / Math.PI;
const v = (a: HP, b: HP): V3 => ({ x: b.x - a.x, y: b.y - a.y, z: (b.z ?? 0) - (a.z ?? 0) });
const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: V3): number => Math.hypot(a.x, a.y, a.z);
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (a: V3): V3 => {
  const n = len(a) || 1;
  return { x: a.x / n, y: a.y / n, z: a.z / n };
};
const pt = (h: readonly HP[], k: number): HP => h[k] as HP;
const d2 = (a: HP, b: HP): number => Math.hypot(a.x - b.x, a.y - b.y);
const d3 = (a: HP, b: HP): number => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));

/** Repère orthonormé de la main. `ok` = false quand la ligne des jointures est trop courte en 3D (< 50 % de la paume ;
 *  main réelle ≈ 70–80 %) : profondeur écrasée par le modèle (fréquent de profil), la normale à la paume n'est pas fiable. */
export interface HandFrame3 {
  u: V3;
  n: V3;
  w: V3;
  ok: boolean;
}

export function handFrame3(h3: readonly HP[]): HandFrame3 {
  const a = v(pt(h3, 0), pt(h3, 9)),
    k = v(pt(h3, 5), pt(h3, 17));
  const u = unit(a);
  const n = unit(cross(u, k));
  const w = cross(n, u);
  return { u, n, w, ok: len(a) > 0 && len(k) >= 0.5 * len(a) && len(cross(u, k)) > 1e-9 };
}

/** Repère reconstruit à partir d'un axe long `u` et d'une direction radio-ulnaire approchée `w` (moyennes lissées). */
export function handFrame3FromAxes(u0: V3, w0: V3): HandFrame3 | null {
  const u = unit(u0);
  const nn = cross(u, w0);
  if (len(nn) < 1e-6) return null;
  const n = unit(nn);
  return { u, n, w: cross(n, u), ok: true };
}

/** Composantes (degrés) du changement d'orientation de la main entre `b` (départ) et `c` (maintenant). */
export interface HandMotion {
  /** Flexion-extension : rotation de l'axe de la main autour de l'axe radio-ulnaire de départ. */
  flex: number;
  /** Déviation radiale / ulnaire : rotation de l'axe de la main autour de la normale de départ. */
  dev: number;
  /** Rotation de l'avant-bras (pronation-supination) : rotation de la ligne des jointures autour de l'axe de départ. */
  twist: number;
  /** Changement total de direction de l'axe de la main. */
  swing: number;
  /** Changement total d'orientation de la paume (normale). */
  turn: number;
}

const ang = (a: V3, b: V3): number => Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (len(a) * len(b) || 1)))) * DEG;

export function handMotion(b: HandFrame3, c: HandFrame3): HandMotion {
  const cu = dot(c.u, b.u);
  const flex = Math.atan2(dot(c.u, b.n), cu) * DEG;
  const dev = Math.atan2(dot(c.u, b.w), cu) * DEG;
  // ligne des jointures actuelle projetée dans le plan perpendiculaire à l'axe de départ
  const wp = { x: c.w.x - dot(c.w, b.u) * b.u.x, y: c.w.y - dot(c.w, b.u) * b.u.y, z: c.w.z - dot(c.w, b.u) * b.u.z };
  const twist = Math.atan2(dot(wp, b.n), dot(wp, b.w)) * DEG;
  return { flex, dev, twist, swing: ang(b.u, c.u), turn: ang(b.n, c.n) };
}

/** |cosinus| entre un axe de la main et l'axe de la caméra (1 = l'axe pointe vers la caméra). */
export const towardCamera = (a: V3): number => Math.abs(a.z) / (len(a) || 1);

/** Longueur de la paume (poignet → tête du 3e métacarpien), 3D si `z` est fourni. */
export const palmLen = (h: readonly HP[], use3 = true): number => (use3 ? d3 : d2)(pt(h, 0), pt(h, 9)) || 1;

/** Taille apparente de la main dans l'image (pixels) : la plus grande de la paume et de la ligne des jointures
 *  (une main vue dans l'axe a une paume très courte à l'image). */
export const handSize2D = (h: readonly HP[]): number => Math.max(d2(pt(h, 0), pt(h, 9)), d2(pt(h, 5), pt(h, 17))) || 1;

/** Rapport largeur des jointures / longueur de la paume dans l'image (≈ 0,7–0,8 paume face à la caméra, ≈ 0 de profil). */
export const knuckleRatio2D = (h: readonly HP[]): number => d2(pt(h, 5), pt(h, 17)) / (d2(pt(h, 0), pt(h, 9)) || 1);

/** Face de la main vue dans l'image : sinus (signé) de l'angle entre l'axe de la main (0 → 9) et la ligne des jointures
 *  (5 → 17), en 2D. Main droite paume face à la caméra, doigts vers le haut : ≈ −1 ; dos de la main : ≈ +1 (signes
 *  inversés pour une main gauche, et pour une image en miroir). Ne dépend ni de la profondeur estimée ni de l'étiquette
 *  gauche / droite du modèle ; ≈ 0 quand la main est vue de profil (direction de la ligne des jointures alors bruitée). */
export function palmSide2D(h: readonly HP[]): number {
  const u = v(pt(h, 0), pt(h, 9)),
    k = v(pt(h, 5), pt(h, 17));
  const d = Math.hypot(u.x, u.y) * Math.hypot(k.x, k.y);
  return d > 0 ? (u.x * k.y - u.y * k.x) / d : 0;
}

/** Cadrage de la main dans l'image analysée (points en pixels, image `w` × `h`) : clé de consigne, ou null si la main
 *  entière (poignet et bouts des doigts) est dans l'image avec une marge `margin` (fraction de l'image).
 *  « pl_handFarther » = main trop grande (> `maxSize` de l'image) ; « handInView » = main coupée par un bord. */
export function handFraming(
  h: readonly HP[],
  w: number,
  hh: number,
  margin = 0.03,
  maxSize = 0.75,
): 'pl_handFarther' | 'handInView' | null {
  if (!(w > 0 && hh > 0) || h.length < 21) return null;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of h) {
    x0 = Math.min(x0, p.x / w);
    x1 = Math.max(x1, p.x / w);
    y0 = Math.min(y0, p.y / hh);
    y1 = Math.max(y1, p.y / hh);
  }
  if (Math.max(x1 - x0, y1 - y0) > maxSize) return 'pl_handFarther';
  if (x0 < margin || y0 < margin || x1 > 1 - margin || y1 > 1 - margin) return 'handInView';
  return null;
}

/** Bouts des doigts : index, majeur, annulaire, auriculaire. */
export const TIPS = [8, 12, 16, 20] as const;

/** Distance bout du pouce → bout de chaque doigt (fraction de la paume), dans l'ordre index → auriculaire. */
export function thumbGaps(h: readonly HP[], use3: boolean): number[] {
  const d = use3 ? d3 : d2,
    palm = palmLen(h, use3);
  return TIPS.map((k) => d(pt(h, 4), pt(h, k)) / palm);
}

/** Distance bout de chaque doigt → poignet (fraction de la paume). */
export function tipReach(h: readonly HP[], use3: boolean): number[] {
  const d = use3 ? d3 : d2,
    palm = palmLen(h, use3);
  return TIPS.map((k) => d(pt(h, k), pt(h, 0)) / palm);
}

/** Doigts touchés au moment du contact : ceux dont la distance au pouce est ≤ `max` et à moins de `margin` du plus
 *  proche (les points du modèle placent souvent le bout du pouce entre deux doigts). Indices 0 = index … 3 = auriculaire. */
export function touchedFingers(gaps: readonly number[], max: number, margin = 0.12): number[] {
  const best = Math.min(...gaps);
  if (!(best <= max)) return [];
  return gaps.map((g, i) => (g <= max && g <= best + margin ? i : -1)).filter((i) => i >= 0);
}
