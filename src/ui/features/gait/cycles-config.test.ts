import { describe, expect, it } from 'vitest';
import type { GaitView } from '../../../domains/gait/index.ts';
import { generateGait, variantParams } from '../../../domains/gait/testing/synthetic.ts';
import { analyzeCapture, engineConfig, type ViewRecording } from './analysis.ts';
import { defaultsFromPatient, rememberedCycles, validateForm } from './model.ts';

// Audit v2 (spec §10.6) : « ≥ 3 cycles valides par côté ; nombre de cycles configurable ». Le formulaire acceptait 1 ou
// 2 cycles et le réglage ne servait qu'à la fin automatique : les règles exigeaient toujours 3 cycles.
const views: GaitView[] = ['sagittal-left', 'sagittal-right'];
const recs: ViewRecording[] = views.map((view) => {
  const { frames, truth } = generateGait(variantParams('foot_drop', { view, fps: 60, cycles: 6 }));
  return { view, frames, aspect: truth.imageAspect };
});
const settings = (n: string) => {
  const v = validateForm({ ...defaultsFromPatient(null), heightCm: '175', targetCycles: n });
  if (!v.ok) throw new Error(JSON.stringify(v.errors));
  return v.settings;
};
const footDropL = (n: string) =>
  analyzeCapture(recs, settings(n), null, 2026).assessment.findings.find(
    (f) => f.id === 'foot_drop_steppage' && f.side === 'L',
  )?.status;

describe('cycles valides exigés par côté', () => {
  it('moins de 3 cycles refusé par le formulaire', () => {
    for (const n of ['1', '2'])
      expect(validateForm({ ...defaultsFromPatient(null), heightCm: '175', targetCycles: n })).toMatchObject({
        ok: false,
        errors: { targetCycles: 'range' },
      });
  });
  it('le réglage est transmis aux règles du moteur', () => {
    expect(engineConfig({ targetCycles: 3 }).minCyclesPerSide).toBe(3);
    expect(engineConfig({ targetCycles: 8 }).minCyclesPerSide).toBe(8);
    expect(footDropL('3')).toBe('probable');
    // 6 cycles enregistrés (≈ 5 valides) : en exiger 10 rend le défaut « données insuffisantes »
    expect(footDropL('10')).toBe('insufficient_data');
  });
});

describe('cycles mémorisés par patient (#14)', () => {
  const a = (performedAt: string, targetCycles: string, ownerUid = 'clin', kind = 'gait') =>
    ({ kind, patientId: 'p1', ownerUid, performedAt, conditions: { targetCycles } }) as never;
  it('dernier réglage du clinicien ; la capture du patient (3 par défaut) ne l’écrase pas', () => {
    expect(rememberedCycles([])).toBeNull();
    expect(
      rememberedCycles([
        a('2026-01-01', '4'),
        a('2026-02-01', '6'),
        a('2026-03-01', '3', 'p1'),
        a('2026-04-01', '9', 'clin', 'rom'),
      ]),
    ).toBe('6');
    expect(rememberedCycles([a('2026-01-01', '1')])).toBeNull(); // ancien réglage sous le minimum
  });
});
