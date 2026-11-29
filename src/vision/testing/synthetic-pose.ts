// Générateur SYNTHÉTIQUE de pose (33 repères MediaPipe) pour tester la robustesse des angles à l'inclinaison hors plan
// (ADR 0010). Modèle 3D en mètres (proportions de Winter 2009), angles articulaires imposés, rotation du corps et des
// segments hors du plan de la caméra, rapprochement de la caméra, projection PERSPECTIVE (sténopé), sorties au format
// MediaPipe : `landmarks` normalisés (x, y ∈ [0, 1], z relatif aux hanches à l'échelle de x) et `worldLandmarks`
// (mètres, origine au milieu des hanches, axes de la caméra) avec un bruit gaussien facultatif.
// Ne sert qu'aux tests ; aucune valeur clinique.

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
export interface SynthLandmark {
  x: number;
  y: number;
  z: number;
  visibility: number;
}

export interface SynthPose {
  /** Taille (m). */
  heightM?: number;
  /** Rotation du corps autour de la verticale (°) : 0 = profil gauche parfait (patient regarde vers la droite de
   *  l'image, côté gauche vers la caméra) ; > 0 = l'avant du patient tourne vers la caméra. */
  bodyYawDeg?: number;
  /** Distance caméra → milieu des hanches (m). */
  distanceM?: number;
  /** Décalage latéral (m) du patient dans l'image (+ = vers la droite). */
  offsetXM?: number;
  /** Hauteur de la caméra par rapport aux hanches (m, + = caméra plus haute). */
  camUpM?: number;
  /** Épaule : élévation (°, 0 = bras le long du corps) dans un plan d'élévation `shoulderPlaneDeg` (0 = sagittal, vers
   *  l'avant ; 90 = abduction frontale). */
  shoulderElevDeg?: number;
  shoulderPlaneDeg?: number;
  /** Flexion du coude (°, 0 = tendu). */
  elbowFlexDeg?: number;
  /** Rotation du plan de flexion du coude autour du bras (°) : l'avant-bras sort du plan sagittal. */
  elbowPlaneRotDeg?: number;
  /** Flexion de hanche (°), plan de flexion tourné de `hipPlaneRotDeg` autour de la verticale (rotation de hanche). */
  hipFlexDeg?: number;
  hipPlaneRotDeg?: number;
  /** Flexion du genou (°, 0 = tendu). */
  kneeFlexDeg?: number;
  /** Inclinaison du tronc vers l'avant (°). */
  trunkFlexDeg?: number;
  /** Côté animé (l'autre membre reste au repos). */
  side?: 'L' | 'R';
  /** Bruit gaussien des worldLandmarks (m) : plan image et profondeur. */
  worldNoiseXY?: number;
  worldNoiseZ?: number;
  /** Bruit gaussien des repères normalisés (fraction de l'image). */
  imageNoise?: number;
  seed?: number;
  /** Image PHYSIQUE (caméra réelle, non miroir) : par défaut le rendu historique est une image miroir (le repère du
   *  corps est projeté par une réflexion : de face, la gauche du patient apparaît à gauche de l'image). Les angles
   *  intérieurs n'en dépendent pas ; les calculs qui utilisent l'orientation 3D (avant / arrière) si. */
  physical?: boolean;
}

export interface SynthCamera {
  /** Image en pixels. */
  w: number;
  h: number;
  /** Focale en pixels. */
  f: number;
}

/** Téléphone en mode paysage (1280 × 720), focale ≈ 26 mm équivalent (champ horizontal ≈ 69°). */
export const DEFAULT_CAMERA: SynthCamera = { w: 1280, h: 720, f: 930 };

const R = Math.PI / 180;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Repère du corps : F (avant), Lt (gauche du patient), U (haut).
interface B {
  f: number;
  l: number;
  u: number;
}
const add = (a: B, b: B, k = 1): B => ({ f: a.f + k * b.f, l: a.l + k * b.l, u: a.u + k * b.u });
const scale = (a: B, k: number): B => ({ f: a.f * k, l: a.l * k, u: a.u * k });
const crossB = (a: B, b: B): B => ({
  f: a.l * b.u - a.u * b.l,
  l: a.u * b.f - a.f * b.u,
  u: a.f * b.l - a.l * b.f,
});
/** Rotation de v autour de l'axe unitaire k (Rodrigues). */
function rot(v: B, k: B, deg: number): B {
  const c = Math.cos(deg * R),
    s = Math.sin(deg * R);
  const d = v.f * k.f + v.l * k.l + v.u * k.u;
  return add(add(scale(v, c), scale(crossB(k, v), s)), scale(k, d * (1 - c)));
}

/** Points 3D du squelette dans le repère du corps (origine au sol, sous le milieu des hanches). */
export function skeleton(p: SynthPose = {}): B[] {
  const H = p.heightM ?? 1.75;
  const side = p.side ?? 'L';
  const pts: B[] = Array.from({ length: 33 }, () => ({ f: 0, l: 0, u: 0.53 * H }));
  const hipC: B = { f: 0, l: 0, u: 0.53 * H };
  // tronc incliné vers l'avant autour de l'axe latéral passant par les hanches
  const tf = p.trunkFlexDeg ?? 0;
  const up: B = { f: Math.sin(tf * R), l: 0, u: Math.cos(tf * R) };
  const trunk = 0.288 * H;
  const shC = add(hipC, scale(up, trunk));
  const sw = (0.259 * H) / 2,
    hw = (0.191 * H) / 2;
  const S = { L: 1, R: -1 } as const;
  for (const s of ['L', 'R'] as const) {
    const k = S[s];
    const sh = add(shC, { f: 0, l: k * sw, u: 0 });
    const hip = add(hipC, { f: 0, l: k * hw, u: 0 });
    const act = s === side;
    // ---- bras ----
    const a = act ? (p.shoulderElevDeg ?? 0) : 0;
    const ph = act ? (p.shoulderPlaneDeg ?? 0) : 0;
    const uArm: B = {
      f: Math.sin(a * R) * Math.cos(ph * R),
      l: k * Math.sin(a * R) * Math.sin(ph * R),
      u: -Math.cos(a * R),
    };
    // direction perpendiculaire (sens d'élévation) : plan de flexion du coude, tourné autour du bras
    let perp: B = {
      f: Math.cos(a * R) * Math.cos(ph * R),
      l: k * Math.cos(a * R) * Math.sin(ph * R),
      u: Math.sin(a * R),
    };
    perp = rot(perp, uArm, act ? (p.elbowPlaneRotDeg ?? 0) : 0);
    const th = act ? (p.elbowFlexDeg ?? 0) : 0;
    const fore = add(scale(uArm, Math.cos(th * R)), scale(perp, Math.sin(th * R)));
    const el = add(sh, scale(uArm, 0.186 * H));
    const wr = add(el, scale(fore, 0.146 * H));
    const hand = add(wr, scale(fore, 0.06 * H));
    // ---- jambe ----
    const hf = act ? (p.hipFlexDeg ?? 0) : 0;
    const hr = act ? (p.hipPlaneRotDeg ?? 0) : 0;
    const dirF: B = { f: Math.cos(hr * R), l: k * Math.sin(hr * R), u: 0 };
    const uTh = add(scale(dirF, Math.sin(hf * R)), { f: 0, l: 0, u: -Math.cos(hf * R) });
    const pTh = add(scale(dirF, Math.cos(hf * R)), { f: 0, l: 0, u: Math.sin(hf * R) });
    const kf = act ? (p.kneeFlexDeg ?? 0) : 0;
    const shank = add(scale(uTh, Math.cos(kf * R)), scale(pTh, -Math.sin(kf * R)));
    const kn = add(hip, scale(uTh, 0.245 * H));
    const an = add(kn, scale(shank, 0.246 * H));
    const heel = add(an, { f: -0.04 * H, l: 0, u: -0.035 * H });
    const toe = add(an, { f: 0.11 * H, l: 0, u: -0.035 * H });
    const I = s === 'L' ? 0 : 1;
    pts[11 + I] = sh;
    pts[13 + I] = el;
    pts[15 + I] = wr;
    pts[17 + I] = add(hand, { f: 0, l: k * 0.02, u: 0 });
    pts[19 + I] = add(hand, { f: 0, l: -k * 0.02, u: 0 });
    pts[21 + I] = wr;
    pts[23 + I] = hip;
    pts[25 + I] = kn;
    pts[27 + I] = an;
    pts[29 + I] = heel;
    pts[31 + I] = toe;
    // oreilles
    pts[7 + I] = add(shC, add(scale(up, 0.11 * H), { f: -0.01, l: k * 0.075, u: 0 }));
    pts[1 + 3 * I] = add(shC, add(scale(up, 0.13 * H), { f: 0.08, l: k * 0.03, u: 0 }));
    pts[2 + 3 * I] = pts[1 + 3 * I] as B;
    pts[3 + 3 * I] = pts[1 + 3 * I] as B;
    pts[9 + I] = add(shC, add(scale(up, 0.09 * H), { f: 0.09, l: k * 0.025, u: 0 }));
  }
  pts[0] = add(shC, add(scale(up, 0.115 * H), { f: 0.11, l: 0, u: 0 }));
  return pts;
}

/** Rend la pose : repères normalisés (perspective) et worldLandmarks (mètres, axes caméra, centrés sur les hanches). */
export function renderPose(
  p: SynthPose = {},
  cam: SynthCamera = DEFAULT_CAMERA,
): { landmarks: SynthLandmark[]; world: Vec3[]; cam: SynthCamera } {
  const pts = skeleton(p);
  const H = p.heightM ?? 1.75;
  const yaw = (p.bodyYawDeg ?? 0) * R;
  const D = p.distanceM ?? 3;
  const camUp = p.camUpM ?? 0.3;
  // corps → caméra (x → droite, y ↓, z → loin) : à 0°, F → +x, Lt (gauche) → vers la caméra (−z), U → −y ; puis
  // rotation autour de la verticale de l'image.
  const toCam = (q: B): Vec3 => {
    const x0 = q.f,
      z0 = -q.l;
    return {
      x: x0 * Math.cos(yaw) + z0 * Math.sin(yaw),
      y: -(q.u - 0.53 * H),
      z: -x0 * Math.sin(yaw) + z0 * Math.cos(yaw),
    };
  };
  const rnd = mulberry32(p.seed ?? 1);
  const gauss = (): number => {
    const u1 = Math.max(1e-12, rnd());
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * rnd());
  };
  const loc = pts.map(toCam);
  const T = { x: p.offsetXM ?? 0, y: camUp, z: D };
  const hipMid = toCam({ f: 0, l: 0, u: 0.53 * H });
  const zHip = hipMid.z + T.z;
  const nWxy = p.worldNoiseXY ?? 0,
    nWz = p.worldNoiseZ ?? 0,
    nI = p.imageNoise ?? 0;
  const mx = p.physical ? -1 : 1; // image physique : réflexion x ↦ −x (annule celle du repère du corps)
  const landmarks = loc.map((q0) => {
    const q = { ...q0, x: mx * q0.x };
    const X = q.x + mx * T.x,
      Y = q.y + T.y,
      Z = q.z + T.z;
    const u = (cam.f * X) / Z + cam.w / 2,
      v = (cam.f * Y) / Z + cam.h / 2;
    return {
      x: u / cam.w + nI * gauss(),
      y: v / cam.h + nI * gauss(),
      // z MediaPipe : profondeur relative aux hanches, à l'échelle de x (fraction de la largeur de l'image)
      z: ((Z - zHip) * cam.f) / zHip / cam.w,
      visibility: 0.95,
    };
  });
  const world = loc.map((q) => ({
    x: mx * (q.x - hipMid.x) + nWxy * gauss(),
    y: q.y - hipMid.y + nWxy * gauss(),
    z: q.z - hipMid.z + nWz * gauss(),
  }));
  return { landmarks, world, cam };
}
