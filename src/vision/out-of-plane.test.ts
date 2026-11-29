import { describe, expect, it } from 'vitest';
import { CALC, type RomFrame } from './goniometry.ts';
import {
  OUT_OF_PLANE_DEFAULTS,
  SegmentCalibrator,
  WINTER_TO_TRUNK,
  angle3,
  depthFromLength,
  interiorOf,
  robustAngle,
  segmentTilt,
  trueLengths,
  type SegmentId,
} from './out-of-plane.ts';
import { DEFAULT_CAMERA, renderPose, type SynthPose } from './testing/synthetic-pose.ts';

type Calc = (f: RomFrame, s: 'L' | 'R') => { deg: number; outOfPlane?: boolean; tiltDeg?: number | null } | null;

/** Calibration debout (bras le long du corps, jambes tendues) à la même orientation que la mesure. */
function calibrate(p: SynthPose): Readonly<Partial<Record<SegmentId, number>>> {
  const cal = new SegmentCalibrator();
  for (let i = 0; i < 12; i++) {
    const r = renderPose({ ...p, seed: 100 + i, shoulderElevDeg: 0, elbowFlexDeg: 0, hipFlexDeg: 0, kneeFlexDeg: 0 });
    cal.add(r.landmarks, r.cam.w, r.cam.h);
  }
  return cal.ratios();
}

interface Mode {
  world: boolean;
  seg: boolean;
}
function frameOf(p: SynthPose, mode: Mode, ratios?: Readonly<Partial<Record<SegmentId, number>>>): RomFrame {
  const r = renderPose(p);
  const { w, h } = r.cam;
  const seg = mode.seg && ratios ? trueLengths(r.landmarks, w, h, ratios) : null;
  return { lm: r.landmarks, w, h, ...(mode.world ? { world: r.world } : {}), ...(seg ? { seg } : {}) };
}

const RAW: Mode = { world: false, seg: false };
const WORLD: Mode = { world: true, seg: false };
const CORR: Mode = { world: false, seg: true };
const FUSED: Mode = { world: true, seg: true };

describe('primitives', () => {
  it('angle3, profondeur par raccourcissement, inclinaison d’un segment', () => {
    expect(angle3({ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })).toBeCloseTo(90, 9);
    expect(depthFromLength(0.6, 1)).toBeCloseTo(0.8, 9);
    expect(depthFromLength(1.2, 1)).toBe(0);
    const t = segmentTilt({ d2: { x: 0, y: 0.5 }, w3: { x: 0, y: 0.5, z: 0.5 }, trueLen: 1 });
    expect(t.world).toBeCloseTo(45, 6);
    expect(t.length).toBeCloseTo(60, 6);
  });
  it('sans source 3D : angle 2D brut, méthode « raw », aucun signalement', () => {
    const r = robustAngle([{ d2: { x: 1, y: 0 } }, { d2: { x: 0, y: 1 } }], interiorOf);
    expect(r).toMatchObject({ deg: 90, raw: 90, method: 'raw', outOfPlane: false, confidence: 1 });
  });
  it('zone morte : sous 10° d’inclinaison, la valeur 2D est rendue EXACTEMENT', () => {
    const w3 = { x: 0, y: 1, z: Math.tan((8 * Math.PI) / 180) };
    const r = robustAngle(
      [
        { d2: { x: 1, y: 0 }, w3: { x: 1, y: 0, z: 0 } },
        { d2: { x: 0, y: 1 }, w3 },
      ],
      interiorOf,
    );
    expect(r.deg).toBe(r.raw);
    expect(r.method).toBe('raw');
  });
  it('seuil d’alerte configurable', () => {
    const w3 = { x: 0, y: 1, z: 1 }; // 45°
    const segs = [
      { d2: { x: 1, y: 0 }, w3: { x: 1, y: 0, z: 0 } },
      { d2: { x: 0, y: 0.7 }, w3 },
    ];
    expect(robustAngle(segs, interiorOf).outOfPlane).toBe(true);
    expect(robustAngle(segs, interiorOf, { ...OUT_OF_PLANE_DEFAULTS, warnDeg: 50 }).outOfPlane).toBe(false);
  });
});

describe('calibration des longueurs (station debout)', () => {
  it('retrouve les proportions vraies même patient tourné de 40° (segments verticaux)', () => {
    const r = calibrate({ bodyYawDeg: 40 });
    expect(r.forearmL).toBeCloseTo(WINTER_TO_TRUNK.forearmL, 1);
    expect(r.thighL).toBeCloseTo(WINTER_TO_TRUNK.thighL, 1);
  });
});

// ---------- Critère d'acceptation : même angle articulaire, segment ou corps tourné hors plan ----------
interface Case {
  name: string;
  calc: Calc;
  truth: number;
  pose: (tilt: number) => SynthPose;
}
const CASES: Case[] = [
  {
    // coude 90°, bras élevé à 45° vers l'avant ; le corps pivote vers la caméra
    name: 'coude 90° (corps qui pivote)',
    calc: CALC.elbowAngle,
    truth: 90,
    pose: (t) => ({ shoulderElevDeg: 45, elbowFlexDeg: 90, bodyYawDeg: t }),
  },
  {
    // coude 90° : l'avant-bras seul sort du plan (rotation du plan de flexion autour du bras)
    name: 'coude 90° (avant-bras hors plan)',
    calc: CALC.elbowAngle,
    truth: 90,
    pose: (t) => ({ shoulderElevDeg: 30, elbowFlexDeg: 90, elbowPlaneRotDeg: t }),
  },
  {
    // genou 30°, hanche 30° ; le patient pivote ET se rapproche de la caméra (4 m → 2 m, perspective)
    name: 'genou 30° (pivot + rapprochement)',
    calc: CALC.kneeAngle,
    truth: 30,
    pose: (t) => ({ hipFlexDeg: 30, kneeFlexDeg: 30, bodyYawDeg: t, distanceM: 4 - (2 * t) / 45, offsetXM: 0.4 }),
  },
  {
    name: 'hanche 60° (corps qui pivote)',
    calc: CALC.hipFlex,
    truth: 60,
    pose: (t) => ({ hipFlexDeg: 60, kneeFlexDeg: 60, bodyYawDeg: t }),
  },
];
const TILTS = [0, 10, 15, 20, 25, 30, 35, 40, 45];
const err = (c: Case, t: number, mode: Mode, noise = false): number => {
  const p = c.pose(t);
  const q: SynthPose = noise ? { ...p, worldNoiseXY: 0.01, worldNoiseZ: 0.02, imageNoise: 0.0015 } : p;
  const ratios = mode.seg ? calibrate({ bodyYawDeg: p.bodyYawDeg ?? 0, distanceM: 3 }) : undefined;
  let s = 0;
  const n = noise ? 15 : 1;
  for (let k = 0; k < n; k++) {
    const r = c.calc(frameOf({ ...q, seed: 7 + k }, mode, ratios), 'L');
    s += Math.abs((r?.deg ?? NaN) - c.truth);
  }
  return s / n;
};

describe('robustesse à l’inclinaison hors plan (générateur synthétique, perspective)', () => {
  for (const c of CASES) {
    it(`${c.name} : 2D brut dérive, angle corrigé stable (± 5° jusqu’à 30°)`, () => {
      const rows = TILTS.map((t) => ({
        t,
        raw: err(c, t, RAW),
        world: err(c, t, WORLD),
        corr: err(c, t, CORR),
        fused: err(c, t, FUSED),
      }));
      if (process.env['OOP_TABLE']) console.table(rows.map((r) => ({ ...r, name: c.name })));
      for (const r of rows) {
        if (r.t <= 30) {
          expect(r.fused).toBeLessThanOrEqual(5);
          expect(r.world).toBeLessThanOrEqual(5);
        }
        // le 2D corrigé seul (repli sans worldLandmarks) n'est jamais pire que le brut
        expect(r.corr).toBeLessThanOrEqual(r.raw + 0.5);
      }
      // le 2D brut dérive plus que l'angle retenu
      const last = rows[rows.length - 1]!;
      expect(last.raw).toBeGreaterThan(last.fused + 1);
    });
  }

  it('avec bruit réaliste (z monde ± 2 cm, image ± 0,15 %) : fusion ≤ 5° jusqu’à 30°', () => {
    for (const c of CASES)
      for (const t of TILTS.filter((x) => x <= 30)) {
        const e = err(c, t, FUSED, true);
        if (process.env['OOP_TABLE']) console.log(c.name, t, e.toFixed(1), err(c, t, RAW, true).toFixed(1));
        expect(e).toBeLessThanOrEqual(5);
      }
  });

  it('signalement : outOfPlane au-delà de 25°, pas en deçà', () => {
    const ratios = calibrate({ bodyYawDeg: 0 });
    const at = (t: number) =>
      CALC.elbowAngle(frameOf({ shoulderElevDeg: 30, elbowFlexDeg: 90, elbowPlaneRotDeg: t }, FUSED, ratios), 'L');
    expect(at(0)?.outOfPlane).toBe(false);
    expect(at(15)?.outOfPlane).toBe(false);
    expect(at(40)?.outOfPlane).toBe(true);
    expect(at(40)?.tiltDeg).toBeGreaterThan(30);
  });

  it('non-régression : à 0° d’inclinaison, valeur identique au calcul 2D historique', () => {
    for (const c of CASES) {
      const p = c.pose(0);
      const raw = c.calc(frameOf(p, RAW), 'L')?.deg;
      const ratios = calibrate({ distanceM: 3 });
      for (const m of [WORLD, CORR, FUSED]) expect(c.calc(frameOf(p, m, ratios), 'L')?.deg).toBe(raw);
    }
  });

  it('cheville (fente) : inclinaison du tibia stable quand le corps pivote', () => {
    const pose = (t: number): SynthPose => ({ kneeFlexDeg: 0, hipFlexDeg: -35, bodyYawDeg: t });
    // tibia incliné de 35° vers l'arrière… on mesure la valeur absolue (fente : vers l'avant)
    const truth = Math.abs(CALC.ankleLunge(frameOf(pose(0), RAW), 'L')?.deg ?? NaN);
    const at = (t: number, m: Mode) => Math.abs(CALC.ankleLunge(frameOf(pose(t), m), 'L')?.deg ?? NaN);
    expect(Math.abs(at(30, WORLD) - truth)).toBeLessThanOrEqual(5);
    expect(Math.abs(at(30, RAW) - truth)).toBeGreaterThan(Math.abs(at(30, WORLD) - truth));
  });
});

describe('suivi des exercices (rep-tracker) : mêmes corrections', () => {
  it('coude et genou : métrique corrigée avec les worldLandmarks, inchangée sans eux', async () => {
    const { toPx, depthFor, SegmentCalibrator: Cal } = await import('./pose.ts');
    const { metric, metricOutOfPlane } = await import('./rep-tracker.ts');
    const cal = new Cal();
    for (let i = 0; i < 10; i++) {
      const r = renderPose({});
      depthFor(r.landmarks, r.cam.w, r.cam.h, r.world, cal);
    }
    const at = (t: number, withDepth: boolean) => {
      const r = renderPose({ shoulderElevDeg: 45, elbowFlexDeg: 90, hipFlexDeg: 60, kneeFlexDeg: 60, bodyYawDeg: t });
      const px = toPx(r.landmarks, r.cam.w, r.cam.h);
      const f = withDepth ? { ...px, ...depthFor(r.landmarks, r.cam.w, r.cam.h, r.world, cal) } : px;
      return { elbow: metric('elbow', f, 'L'), knee: metric('knee', f, 'L'), q: metricOutOfPlane('elbow', f, 'L') };
    };
    expect(at(0, true).elbow).toBe(at(0, false).elbow);
    expect(Math.abs(at(30, true).elbow - 90)).toBeLessThanOrEqual(5);
    expect(Math.abs(at(30, false).elbow - 90)).toBeGreaterThan(5);
    expect(Math.abs(at(30, true).knee - 120)).toBeLessThanOrEqual(5);
    expect(at(40, true).q?.outOfPlane).toBe(true);
    expect(at(0, false).q).toBeNull();
  });
});

describe('caméra par défaut', () => {
  it('focale cohérente (≈ 69° de champ horizontal)', () => {
    expect((2 * Math.atan(DEFAULT_CAMERA.w / 2 / DEFAULT_CAMERA.f) * 180) / Math.PI).toBeCloseTo(69, 0);
  });
});
