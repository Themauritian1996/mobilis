import { describe, expect, it } from 'vitest';
import { analyzeGait } from '../../../domains/gait/index.ts';
import { generateGait, variantParams } from '../../../domains/gait/testing/synthetic.ts';
import { keyMeasures, significantRows, type DeltaRow } from './present.ts';
import { deltaSection } from './sections.ts';

const row = (id: string, significant: boolean): DeltaRow => ({
  id,
  side: null,
  unit: 'm/s',
  a: '1',
  b: '1,2',
  delta: '+0,2',
  margin: '± 0,1',
  marginSource: 'x',
  significant,
  towardNorm: significant ? true : null,
  estimate: false,
  improved: significant,
  worsened: false,
});

describe('écran de résultats « résumé d’abord » et A/B', () => {
  it('keyMeasures : vitesse, cadence, pas G/D, symétrie, qualité', () => {
    const { frames, truth } = generateGait(variantParams('normal', { view: 'sagittal-left' }));
    const a = analyzeGait({
      frames,
      view: 'sagittal-left',
      patient: { heightCm: 175 },
      options: { imageAspect: truth.imageAspect },
    });
    const k = keyMeasures([a]);
    expect(k.speed?.value).toBeGreaterThan(0.5);
    expect(k.cadence?.value).toBeGreaterThan(60);
    expect(k.stepLength.L?.value ?? k.stepLength.R?.value).toBeGreaterThan(0.2);
    expect(['high', 'medium', 'low']).toContain(k.quality);
  });

  it('A/B : seuls les changements significatifs sont visibles par défaut, bouton pour tout afficher', () => {
    const rows = [row('gait_speed', true), row('cadence', false), row('step_time', false)];
    expect(significantRows(rows)).toHaveLength(1);
    const html = deltaSection(rows);
    expect(html).toContain('data-all="0"');
    expect(html).toContain('data-a="delta-all"');
    expect(html).toContain('class="nsig"');
    expect(html).toContain('2');
  });

  it('A/B sans changement significatif : message et bouton', () => {
    const html = deltaSection([row('cadence', false)]);
    expect(html).toContain('role="status"');
    expect(html).toContain('delta-all');
  });
});
