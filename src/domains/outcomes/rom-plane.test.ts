// Régressions du cas réel « Épaule — abduction » (APK 2.0.2, de face) : repos lu 25–35°, « Fais face à la caméra »
// affiché en permanence alors que le patient est de face, essais jamais validés. Séries SYNTHÉTIQUES (générateur de pose
// en perspective, image physique) à angles connus, de face et de profil, avec et sans rotation hors plan.
import { describe, expect, it } from 'vitest';
import { measure, TESTS } from './data/romtests.ts';
import { HoldDetector, PlaneCue, findHold, measureFrame, planeCueText, planeIssues, type HoldSample } from './rom.ts';
import { renderPose, type SynthPose } from '../../vision/testing/synthetic-pose.ts';
import { PLANE_TH, trunkMisalign, type RomFrame } from '../../vision/goniometry.ts';
import { SegmentCalibrator } from '../../vision/out-of-plane.ts';

const FRONT = 90; // bodyYawDeg : 90 = de face, 0 = de profil
type R = NonNullable<ReturnType<typeof measure>>;

function frame(p: SynthPose, world = true): RomFrame {
  const r = renderPose({ physical: true, ...p });
  return { lm: r.landmarks, w: r.cam.w, h: r.cam.h, ...(world ? { world: r.world } : {}) };
}
const m = (id: string, p: SynthPose, world = true): R => {
  const r = measure(id, frame(p, world), p.side ?? 'L');
  expect(r).not.toBeNull();
  return r as R;
};
/** Vérité clinique de l'abduction : angle du bras projeté dans le plan frontal du tronc. */
const frontalTruth = (elev: number, fwd: number): number => {
  const e = (elev * Math.PI) / 180,
    ph = ((90 - fwd) * Math.PI) / 180;
  return (Math.atan2(Math.sin(e) * Math.sin(ph), Math.cos(e)) * 180) / Math.PI;
};

describe('abduction d’épaule (de face) : convention clinique, plan frontal du tronc', () => {
  it('angles connus 0 / 10 / 45 / 90 / 150°, deux côtés, avec et sans worldLandmarks (± 1°)', () => {
    for (const side of ['L', 'R'] as const)
      for (const a of [0, 10, 45, 90, 150])
        for (const world of [true, false]) {
          const r = m('sh_abd', { side, bodyYawDeg: FRONT, shoulderElevDeg: a, shoulderPlaneDeg: 90 }, world);
          expect(Math.abs(r.deg - a)).toBeLessThanOrEqual(1);
          expect(r.outOfPlane ?? false).toBe(false);
        }
  });
  it('référence = ligne médiane du tronc : hanches plus étroites que les épaules sans biais (avant : +6,7°)', () => {
    const r = m('sh_abd', { bodyYawDeg: FRONT, shoulderElevDeg: 0 }, false);
    expect(Math.abs(r.deg)).toBeLessThan(0.5);
  });
  it('bras au repos légèrement EN AVANT du tronc : lu ≈ 0° (avant : angle 3D gonflé à 21–31°), aucune consigne', () => {
    for (const fwd of [10, 20, 30]) {
      const r = m('sh_abd', { bodyYawDeg: FRONT, shoulderElevDeg: fwd, shoulderPlaneDeg: 0 });
      expect(Math.abs(r.deg)).toBeLessThan(4);
      expect(r.trunkOff).toBe(false);
      expect(r.limbOff).toBe(false);
    }
  });
  it('tronc tourné jusqu’à 25° : projection 3D dans le plan frontal (± 2°) ; au-delà de 30° → trunkOff', () => {
    for (const a of [10, 45, 90, 150])
      for (const y of [0, 15, 25]) {
        const r = m('sh_abd', { bodyYawDeg: FRONT - y, shoulderElevDeg: a, shoulderPlaneDeg: 90 });
        expect(Math.abs(r.deg - a)).toBeLessThanOrEqual(2);
        expect(r.trunkOff).toBe(false);
      }
    const r = m('sh_abd', { bodyYawDeg: FRONT - 40, shoulderElevDeg: 90, shoulderPlaneDeg: 90 });
    expect(r.trunkOff).toBe(true);
    expect(r.limbOff).toBe(false);
    expect(Math.abs(r.deg - 90)).toBeLessThanOrEqual(2);
  });
  it('abduction avec dérive vers l’avant : angle du plan frontal ; membre hors plan signalé, PAS le tronc', () => {
    for (const a of [45, 90, 150])
      for (const d of [20, 40, 60]) {
        const r = m('sh_abd', { bodyYawDeg: FRONT, shoulderElevDeg: a, shoulderPlaneDeg: 90 - d });
        expect(Math.abs(r.deg - frontalTruth(a, d))).toBeLessThanOrEqual(6);
        expect(r.trunkOff).toBe(false);
        if (d < PLANE_TH.limbWarnDeg - 10) expect(r.limbOff).toBe(false);
        if (d > PLANE_TH.limbWarnDeg + 10 && a <= 90) expect(r.limbOff).toBe(true);
      }
    const drift = m('sh_abd', { bodyYawDeg: FRONT, shoulderElevDeg: 90, shoulderPlaneDeg: 30 });
    expect(drift.limbOff).toBe(true);
    expect(drift.q).toBeLessThan(1);
  });
  it('rotation du tronc mesurée par l’axe des épaules : l’inclinaison en profondeur (caméra haute) ne compte pas', () => {
    const f = frame({ bodyYawDeg: FRONT, camUpM: 1.2, distanceM: 2 });
    expect(trunkMisalign(f, 'front')).toBeLessThan(3);
    expect(trunkMisalign(frame({ bodyYawDeg: FRONT - 35 }), 'front')).toBeGreaterThan(30);
  });
});

describe('flexion d’épaule (de profil) : plan sagittal du tronc', () => {
  it('angles connus, corps tourné jusqu’à 30° (± 2°)', () => {
    for (const a of [0, 45, 90, 150])
      for (const y of [0, 15, 30]) {
        const r = m('sh_flex', { bodyYawDeg: y, shoulderElevDeg: a, shoulderPlaneDeg: 0 });
        expect(Math.abs(r.deg - a)).toBeLessThanOrEqual(2);
      }
  });
  it('bras au repos écarté sur le côté : lu ≈ 0° (avant : angle 3D gonflé à 25–36°)', () => {
    for (const ab of [10, 20, 30]) {
      const r = m('sh_flex', { bodyYawDeg: 0, shoulderElevDeg: ab, shoulderPlaneDeg: 90 });
      expect(Math.abs(r.deg)).toBeLessThan(2);
      expect(r.outOfPlane ?? false).toBe(false);
    }
  });
  it('flexion très écartée : membre hors plan ; profil perdu (45°) : tronc', () => {
    expect(m('sh_flex', { bodyYawDeg: 0, shoulderElevDeg: 90, shoulderPlaneDeg: 45 }).limbOff).toBe(true);
    const t = m('sh_flex', { bodyYawDeg: 45, shoulderElevDeg: 90 });
    expect(t.trunkOff).toBe(true);
  });
});

describe('autres tests : angles connus, de profil, avec et sans rotation hors plan', () => {
  const cases: [string, number, (y: number) => SynthPose][] = [
    ['el_flex', 90, (y) => ({ bodyYawDeg: y, shoulderElevDeg: 20, elbowFlexDeg: 90 })],
    ['el_flex', 140, (y) => ({ bodyYawDeg: y, shoulderElevDeg: 20, elbowFlexDeg: 140 })],
    ['hip_flex', 60, (y) => ({ bodyYawDeg: y, hipFlexDeg: 60, kneeFlexDeg: 60 })],
    ['hip_flex', 110, (y) => ({ bodyYawDeg: y, hipFlexDeg: 110, kneeFlexDeg: 110 })],
    ['kn_flex', 90, (y) => ({ bodyYawDeg: y, hipFlexDeg: 30, kneeFlexDeg: 90 })],
    ['kn_flex', 130, (y) => ({ bodyYawDeg: y, hipFlexDeg: 30, kneeFlexDeg: 130 })],
  ];
  it('valeur juste de profil (± 1°) et jusqu’à 35° de rotation avec worldLandmarks (± 3°)', () => {
    for (const [id, truth, pose] of cases) {
      expect(Math.abs(m(id, pose(0)).deg - truth)).toBeLessThanOrEqual(1);
      expect(Math.abs(m(id, pose(35)).deg - truth)).toBeLessThanOrEqual(3);
    }
  });
  it('cheville (fente) : inclinaison du tibia à ± 1° de profil, ± 3° corps tourné de 35°', () => {
    for (const a of [20, 35, 45]) {
      expect(Math.abs(Math.abs(m('an_df', { bodyYawDeg: 0, hipFlexDeg: a }).deg) - a)).toBeLessThanOrEqual(1);
      expect(Math.abs(Math.abs(m('an_df', { bodyYawDeg: 35, hipFlexDeg: a }).deg) - a)).toBeLessThanOrEqual(3);
    }
  });
  it('rotation externe (de face, coude à 90°) : ± 6° de 0 à 80°', () => {
    for (const a of [0, 30, 60, 80]) {
      const r = m('sh_er', { bodyYawDeg: FRONT, elbowFlexDeg: 90, elbowPlaneRotDeg: -a });
      expect(Math.abs(r.deg - a)).toBeLessThanOrEqual(6);
    }
  });
  it('segment hors plan (coude) avec tronc de profil : consigne de MEMBRE, pas d’orientation', () => {
    const r = m('el_flex', { bodyYawDeg: 0, shoulderElevDeg: 30, elbowFlexDeg: 90, elbowPlaneRotDeg: 40 });
    expect(r.outOfPlane).toBe(true);
    expect(r.trunkOff).toBe(false);
    expect(r.limbOff).toBe(true);
  });
});

describe('consigne d’orientation : hystérésis, priorité, texte', () => {
  const T = TESTS['sh_abd'] as { id: string; view: string };
  it('affichée après 0,5 s de condition vraie, effacée après 0,5 s de condition fausse', () => {
    const c = new PlaneCue();
    expect(c.push(0, { trunk: true, limb: false })).toBeNull();
    expect(c.push(300, { trunk: true, limb: false })).toBeNull();
    expect(c.push(500, { trunk: true, limb: false })).toBe('trunk');
    expect(c.push(600, { trunk: false, limb: false })).toBe('trunk');
    expect(c.push(1000, { trunk: false, limb: false })).toBe('trunk');
    expect(c.push(1100, { trunk: false, limb: false })).toBeNull();
  });
  it('images isolées hors plan (≤ 0,5 s) : jamais de consigne', () => {
    const c = new PlaneCue();
    for (let t = 0; t < 5000; t += 50) expect(c.push(t, { trunk: t % 400 === 0, limb: t % 300 === 0 })).toBeNull();
  });
  it('une seule consigne, le tronc avant le membre', () => {
    const c = new PlaneCue();
    for (let t = 0; t <= 600; t += 50) c.push(t, { trunk: false, limb: true });
    expect(c.shown).toBe('limb');
    for (let t = 650; t <= 1200; t += 50) c.push(t, { trunk: true, limb: true });
    expect(c.shown).toBe('trunk');
    for (let t = 1250; t <= 1800; t += 50) c.push(t, { trunk: false, limb: true });
    expect(c.shown).toBe('limb');
  });
  it('planeIssues : indicateurs de la mesure, sinon rapport épaules / tronc ; textes', () => {
    expect(planeIssues(T, { deg: 40, vis: 1, trunkOff: false, limbOff: true, outOfPlane: true }, 0.7)).toEqual({
      trunk: false,
      limb: true,
    });
    expect(planeIssues(T, { deg: 40, vis: 1, trunkOff: true, limbOff: false, outOfPlane: true }, 0.7).trunk).toBe(true);
    expect(planeIssues(T, { deg: 40, vis: 1 }, 0.2)).toEqual({ trunk: true, limb: false });
    expect(planeIssues(T, { deg: 40, vis: 1 }, 0.7)).toEqual({ trunk: false, limb: false });
    expect(planeCueText(T, 'trunk')).toMatch(/face/i);
    expect(planeCueText(T, 'limb')).toMatch(/côté|side/i);
    expect(planeCueText({ id: 'el_flex', view: 'side' }, 'trunk')).not.toBe(planeCueText(T, 'trunk'));
  });
});

describe('maintien : plateau robuste', () => {
  // 20 Hz : repos, montée, maintien `hold` (avec pente `slope` °/s et bruit), retour
  let seed = 3;
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646 - 0.5;
  };
  function series({ start = 8, peak = 85, hold = 2.5, slope = 0, noise = 0, spikes = 0 } = {}): HoldSample[] {
    const out: HoldSample[] = [];
    let t = 0;
    const push = (deg: number): void => {
      out.push({ t, deg: deg + noise * 2 * rnd(), vis: 0.9 });
      t += 50;
    };
    for (let i = 0; i < 20; i++) push(start);
    for (let i = 0; i < 30; i++) push(start + ((peak - start) * (i + 1)) / 30);
    for (let i = 0; i < hold * 20; i++) push(peak + (slope * i) / 20 + (spikes && i % 9 === 4 ? spikes : 0));
    for (let i = 0; i < 24; i++) push(peak - ((peak - start) * (i + 1)) / 24);
    return out;
  }
  it('montée lente pendant le maintien (3°/s) : validé, valeur = maximum stable (≈ fin du plateau)', () => {
    const r = findHold(series({ slope: 3, noise: 1 }), { minTravel: 20 });
    expect(r).not.toBeNull();
    expect(r?.deg).toBeGreaterThan(85 + 3);
    expect(r?.deg).toBeLessThanOrEqual(85 + 3 * 2.5 + 1.5);
  });
  it('valeurs aberrantes isolées (± 12° une image sur 9) : le maintien n’est pas coupé', () => {
    const r = findHold(series({ spikes: 12, noise: 1 }), { minTravel: 20 });
    expect(r).not.toBeNull();
    expect(Math.abs((r?.deg ?? 0) - 85)).toBeLessThan(2.5);
  });
  it('montée continue rapide (8°/s) : pas un maintien', () => {
    expect(findHold(series({ slope: 8, hold: 3 }), { minTravel: 20 })).toBeNull();
  });
  it('plateau plus haut dans le MÊME essai (sans retour au repos) : remplace le précédent (upgrade)', () => {
    const s: HoldSample[] = [];
    let t = 0;
    const add = (deg: number, n: number): void => {
      for (let i = 0; i < n; i++) s.push({ t: (t += 50), deg, vis: 0.9 });
    };
    add(10, 20);
    add(35, 40); // 2 s à 35°
    add(80, 40); // monte à 80° et tient
    add(150, 50); // monte encore et tient
    add(10, 30); // retour au repos
    add(140, 40); // second essai
    const det = new HoldDetector({ minTravel: 20 });
    const fired = s.map((x) => det.push(x)).filter((x) => x.state === 'fired');
    expect(fired.map((x) => !!x.result?.upgrade)).toEqual([false, true, true, false]);
    expect(det.results.map((r) => Math.round(r.deg))).toEqual([150, 140]);
  });
});

describe('série synthétique du cas réel : repos bras en avant, abduction avec dérive vers l’avant, montée lente', () => {
  it('repos lu < 8°, essai validé à la bonne valeur, aucune consigne « Fais face »', () => {
    const T = { id: 'sh_abd', view: 'front' };
    const seg = new SegmentCalibrator();
    const det = new HoldDetector({ minTravel: TESTS['sh_abd']?.minTravel ?? 20 });
    const cue = new PlaneCue();
    const rest: number[] = [];
    let shownTrunk = false;
    const results: number[] = [];
    let t = 0;
    const step = (p: SynthPose, phase: string): void => {
      const r = renderPose({ physical: true, seed: t, worldNoiseZ: 0.015, imageNoise: 0.001, ...p });
      const f = measureFrame(T, 'L', r.landmarks, r.cam.w, r.cam.h, r.world, seg, null);
      seg.add(r.landmarks, r.cam.w, r.cam.h);
      if (!f.r) return;
      if (phase === 'rest') rest.push(f.r.deg);
      if (cue.push(t, planeIssues(T, f.r, f.ratio)) === 'trunk') shownTrunk = true;
      const st = det.push({ t, deg: f.r.deg, vis: f.r.vis, ratio: f.ratio, q: f.r.q ?? 1 });
      if (st.state === 'fired' && st.result) {
        if (st.result.upgrade) results[results.length - 1] = st.result.deg;
        else results.push(st.result.deg);
      }
      t += 50;
    };
    const base = { bodyYawDeg: FRONT };
    // repos 2 s : bras 15° en avant du tronc
    for (let i = 0; i < 40; i++) step({ ...base, shoulderElevDeg: 15, shoulderPlaneDeg: 0 }, 'rest');
    // abduction jusqu'à 85° en 1,5 s, plan dérivant de 30° vers l'avant
    for (let i = 1; i <= 30; i++)
      step({ ...base, shoulderElevDeg: 15 + (70 * i) / 30, shoulderPlaneDeg: 60 + (30 * (30 - i)) / 30 }, 'up');
    // maintien 2,5 s avec montée lente de 85 à 91°
    for (let i = 0; i < 50; i++) step({ ...base, shoulderElevDeg: 85 + (6 * i) / 50, shoulderPlaneDeg: 70 }, 'hold');
    // retour
    for (let i = 1; i <= 20; i++) step({ ...base, shoulderElevDeg: 91 - (76 * i) / 20, shoulderPlaneDeg: 80 }, 'down');
    rest.sort((a, b) => a - b);
    expect(rest[Math.floor(rest.length / 2)]).toBeLessThan(8);
    expect(shownTrunk).toBe(false);
    expect(results).toHaveLength(1);
    const truth = frontalTruth(90, 20); // fin du maintien ≈ 90° d'élévation, plan à 20° en avant
    expect(Math.abs((results[0] ?? 0) - truth)).toBeLessThanOrEqual(5);
  });
});
