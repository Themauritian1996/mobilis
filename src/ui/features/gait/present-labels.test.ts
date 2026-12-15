import { describe, expect, it } from 'vitest';
import { analyzeGait, assessGait, compareAssessments, DEFAULT_GAIT_CONFIG } from '../../../domains/gait/index.ts';
import { generateGait, variantParams } from '../../../domains/gait/testing/synthetic.ts';
import { compareConfigFor } from './compare.ts';
import {
  deltaRows,
  determinantViews,
  findingName,
  findingViews,
  jointPhaseTable,
  localizeSideTags,
  sideAbbrev,
} from './present.ts';

describe('comparaison A/B : marge inconnue', () => {
  it('affiche « — » et jamais « ± 0 » quand aucune erreur de mesure n’est connue', () => {
    const g = (seed: number) =>
      analyzeGait({
        frames: generateGait(variantParams('normal', { fps: 60, seed })).frames,
        view: 'sagittal-left',
        patient: { heightCm: 175 },
      });
    const cmp = compareAssessments([g(1)], [g(2)]);
    const zero = new Set(cmp.metrics.filter((m) => m.margin === 0).map((m) => `${m.id}|${m.side ?? ''}`));
    expect(zero.size).toBeGreaterThan(0);
    for (const r of deltaRows(cmp))
      if (zero.has(`${r.id}|${r.side ?? ''}`)) {
        expect(r.margin).toBe('—');
        expect(r.significant).toBe(false);
      }
  });
});

// Audit v2 : « Seuils non validés : ankle_msw_plantarflexed (proposed_heuristic) » et « Défauts liés :
// foot_drop_steppage (…) » affichaient des identifiants internes à l'écran.
const assessment = assessGait(
  (['sagittal-left', 'sagittal-right'] as const).map((view) =>
    analyzeGait({
      frames: generateGait(variantParams('foot_drop', { view, fps: 60 })).frames,
      view,
      patient: { heightCm: 175 },
    }),
  ),
);
const ID = /^[a-z]+(_[a-z0-9]+)+$/;

describe('libellés lisibles (aucun identifiant interne)', () => {
  it('seuils non validés : texte du critère', () => {
    const views = findingViews(assessment.findings, 'fr');
    const all = views.flatMap((v) => v.unvalidated);
    expect(all.length).toBeGreaterThan(0);
    for (const s of all) {
      expect(s).not.toMatch(ID);
      expect(s).not.toContain('proposed_heuristic');
    }
  });
  it('défauts liés aux déterminants : nom du défaut', () => {
    const linked = determinantViews(assessment.determinants, 'fr').flatMap((d) => d.linkedFindings);
    expect(linked.length).toBeGreaterThan(0);
    for (const f of linked) expect(f.name).not.toMatch(ID);
    expect(findingName('foot_drop_steppage', 'fr')).toBe('Pied tombant et démarche en steppage');
    expect(findingName('foot_drop_steppage', 'en')).toBe('Foot drop / steppage gait');
  });
});

describe('localisation des côtés (L)/(R) dans les explications (#19)', () => {
  it('remplace (L)/(R) et (L, …)/(R, …) selon la langue sans toucher à (LR)', () => {
    expect(sideAbbrev('L', 'fr')).toBe('G');
    expect(sideAbbrev('R', 'fr')).toBe('D');
    expect(sideAbbrev('L', 'en')).toBe('L');
    expect(sideAbbrev('L', 'es')).toBe('I');
    expect(sideAbbrev('L', 'pt')).toBe('E');
    expect(localizeSideTags('Cheville au contact initial (L) et (R) en phase (LR)', 'fr')).toBe(
      'Cheville au contact initial (G) et (D) en phase (LR)',
    );
    expect(localizeSideTags('Pied tombant (L, probable) ; genou raide (R, possible)', 'fr')).toBe(
      'Pied tombant (G, probable) ; genou raide (D, possible)',
    );
    expect(localizeSideTags('Ankle at initial contact (L) and (R)', 'en')).toBe('Ankle at initial contact (L) and (R)');
  });

  it('les explications des déterminants et articulations × phases en français ne contiennent aucun (L) ou (R) brut', () => {
    const dets = determinantViews(assessment.determinants, 'fr', 'fr-CA');
    const texts = [
      ...dets.map((d) => d.explanation),
      ...dets.flatMap((d) => d.indicators.flatMap((i) => [i.label, i.explanation])),
      ...jointPhaseTable(assessment.jointPhases, 'fr-CA', 'fr').rows.flatMap((r) =>
        r.cells.flatMap((c) => (c ? [c.label, c.explanation] : [])),
      ),
    ];
    expect(texts.some((s) => /\([GD](?:\)|, )/.test(s))).toBe(true);
    for (const s of texts) expect(s).not.toMatch(/\([LR](?:\)|, )/);
  });
});

describe('comparaison A/B : transmission de la configuration de cycles (#14)', () => {
  it('reprend capture.targetCycles ou conditions.targetCycles et conserve le minimum par défaut', () => {
    expect(compareConfigFor({}, {}, {}, {}).minCyclesPerSide).toBe(DEFAULT_GAIT_CONFIG.minCyclesPerSide);
    expect(
      compareConfigFor(
        {},
        { capture: { views: ['sagittal-left'], fps: {}, durationsS: {}, targetCycles: 5 } },
        {},
        { capture: { views: ['sagittal-left'], fps: {}, durationsS: {}, targetCycles: 4 } },
      ).minCyclesPerSide,
    ).toBe(5);
    expect(
      compareConfigFor({ conditions: { targetCycles: '6' } }, {}, { conditions: { targetCycles: '3' } }, {})
        .minCyclesPerSide,
    ).toBe(6);
    expect(compareConfigFor({ conditions: { targetCycles: '1' } }, {}, {}, {}).minCyclesPerSide).toBe(
      DEFAULT_GAIT_CONFIG.minCyclesPerSide,
    );
  });
});
