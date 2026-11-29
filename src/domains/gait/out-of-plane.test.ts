import { describe, expect, it } from 'vitest';
import { analyzeGait, measureCustomAngle, prepareRecording } from './analyze.ts';
import { LM } from './landmarks.ts';
import { lowPass, mean, resample } from './signal.ts';
import { generateGait, variantParams, type SyntheticTruth } from './testing/synthetic.ts';
import type { GaitAnalysis, GaitAnalysisOptions } from './types.ts';

const CUT = 10;
const WORLD = { noiseXY: 0.01, noiseZ: 0.02 };

function run(yaw: number, world: boolean, oop: GaitAnalysisOptions['outOfPlane'] = {}) {
  const { frames, truth } = generateGait(
    variantParams('normal', {
      view: 'sagittal-left',
      baseWidth: 0.191 * 1.75 * 0.85,
      fps: 60,
      cycles: 5,
      walkYawDeg: yaw,
      ...(world ? { world: WORLD } : {}),
    }),
  );
  // focale du générateur (0,9 hauteur d'image) en fraction du grand côté
  const options: GaitAnalysisOptions = {
    imageAspect: truth.imageAspect,
    cutoffHz: CUT,
    outOfPlane: { focalRatio: 0.9 / truth.imageAspect, ...oop },
  };
  const analysis = analyzeGait({ frames, view: 'sagittal-left', patient: { heightCm: 175 }, options });
  return { analysis, truth, frames, options };
}

/** Erreur moyenne de la courbe moyenne (cycle normalisé) et erreur au pic de flexion, côté proche (L). */
function curveError(
  a: GaitAnalysis,
  truth: SyntheticTruth,
  joint: 'hip' | 'knee' | 'ankle',
): { mean: number; peak: number } {
  const fps = truth.params.fps;
  const times = truth.angles.L.hip.map((_, i) => i / fps);
  const T = 120 / truth.params.cadence;
  const end = truth.events.reduce((m, e) => Math.max(m, e.t), 0);
  const steady = truth.events.filter(
    (e) => e.type === 'IC' && e.side === 'L' && e.t > truth.walkStartS + 0.5 * T && e.t < end - 0.2 * T,
  );
  const raw = truth.angles.L[joint];
  const off = mean(raw.slice(0, fps));
  const ref = lowPass(
    raw.map((v) => v - off),
    CUT,
    fps,
  );
  const curves: number[][] = [];
  for (let k = 0; k + 1 < steady.length; k++) curves.push(resample(times, ref, steady[k]!.t, steady[k + 1]!.t));
  const tm = Array.from({ length: 101 }, (_, i) => mean(curves.map((c) => c[i]!)));
  const est = a.curves.find((c) => c.id === `${joint}_angle` && c.side === 'L');
  if (!est || !est.mean.length) return { mean: NaN, peak: NaN };
  const err = est.mean.map((v, i) => Math.abs(v - tm[i]!));
  return { mean: mean(err), peak: Math.abs(Math.max(...est.mean) - Math.max(...tm)) };
}

const YAWS = [0, 10, 15, 20, 25, 30, 35];

describe('marche en vue latérale : trajectoire oblique (plan de marche incliné, perspective)', () => {
  it('angles corrigés stables jusqu’à 30° (monde et trajectoire), 2D brut qui dérive', () => {
    const rows: Record<string, number | string>[] = [];
    for (const yaw of YAWS) {
      const rawA = run(yaw, false, { correct: false });
      const wA = run(yaw, true);
      const tA = run(yaw, false);
      for (const joint of ['hip', 'knee', 'ankle'] as const) {
        const r = curveError(rawA.analysis, rawA.truth, joint);
        const w = curveError(wA.analysis, wA.truth, joint);
        const t = curveError(tA.analysis, tA.truth, joint);
        rows.push({
          yaw,
          joint,
          rawMean: +r.mean.toFixed(2),
          rawPeak: +r.peak.toFixed(2),
          worldMean: +w.mean.toFixed(2),
          worldPeak: +w.peak.toFixed(2),
          trajMean: +t.mean.toFixed(2),
          trajPeak: +t.peak.toFixed(2),
          plane: wA.analysis.outOfPlane?.planeDeg?.toFixed(1) ?? '—',
          planeTraj: tA.analysis.outOfPlane?.planeDeg?.toFixed(1) ?? '—',
        });
      }
    }
    if (process.env['OOP_TABLE']) console.table(rows);
    for (const r of rows)
      if ((r['yaw'] as number) <= 30) {
        expect(r['worldMean'] as number).toBeLessThan(5);
        expect(r['trajMean'] as number).toBeLessThan(5);
        expect(r['worldPeak'] as number).toBeLessThan(5);
        expect(r['trajPeak'] as number).toBeLessThan(5);
      }
    // le 2D brut dérive : pic de flexion du genou sous-estimé à 30–35°, l'angle corrigé non
    for (const yaw of [30, 35]) {
      const k = rows.find((r) => r['yaw'] === yaw && r['joint'] === 'knee')!;
      expect(k['rawPeak'] as number).toBeGreaterThan(5);
      expect(k['worldPeak'] as number).toBeLessThan((k['rawPeak'] as number) * (yaw === 30 ? 0.7 : 0.5));
      expect(k['trajPeak'] as number).toBeLessThan((k['rawPeak'] as number) * (yaw === 30 ? 0.7 : 0.5));
    }
  });

  it('non-régression : marche parallèle à la caméra → aucun changement (avec ou sans worldLandmarks)', () => {
    const a = run(0, false, { correct: false }).analysis;
    const b = run(0, false).analysis;
    const c = run(0, true).analysis;
    expect(b.outOfPlane?.corrected).toBe(false);
    expect(c.outOfPlane?.corrected).toBe(false);
    expect(b.curves).toEqual(a.curves);
    expect(b.metrics.filter((m) => m.unit === '°')).toEqual(a.metrics.filter((m) => m.unit === '°'));
    expect(c.curves).toEqual(a.curves);
    expect(c.outOfPlane?.obliqueCycles).toBe(0);
  });

  it('cycles obliques signalés au-delà de 25°, exclus sur demande', () => {
    const marked = run(35, true).analysis;
    expect(marked.outOfPlane?.obliqueCycles).toBeGreaterThan(0);
    expect(marked.warnings.some((w) => w.startsWith('Trajectoire oblique'))).toBe(true);
    const excl = run(35, true, { excludeOblique: true }).analysis;
    expect(excl.cycles.some((c) => c.rejectReason?.startsWith('trajectoire oblique'))).toBe(true);
    expect(run(15, true).analysis.outOfPlane?.obliqueCycles).toBe(0);
  });

  it('mesure personnalisée (module recherche) : même correction', () => {
    const def = {
      id: 'knee3',
      a: LM.leftHip,
      b: LM.leftKnee,
      c: LM.leftAnkle,
      side: 'L' as const,
      at: 'MSw' as const,
      reference: 'fromStanding' as const,
    };
    const prep = (yaw: number) => {
      const r = run(yaw, true);
      return prepareRecording({
        frames: r.frames,
        view: 'sagittal-left',
        patient: { heightCm: 175 },
        options: r.options,
      });
    };
    const ref = measureCustomAngle(prep(0), def).value ?? NaN;
    const p30 = prep(30);
    const corr = measureCustomAngle(p30, def);
    const noFwd: typeof p30 = { input: p30.input, track: p30.track, ctx: p30.ctx, standing: p30.standing };
    const raw = measureCustomAngle(noFwd, def);
    // genou en oscillation moyenne : valeur corrigée proche de celle de la marche parallèle, cycles homogènes
    expect(Math.abs((corr.value ?? NaN) - ref)).toBeLessThan(3);
    expect(corr.sd ?? NaN).toBeLessThan((raw.sd ?? NaN) / 2);
  });
});
