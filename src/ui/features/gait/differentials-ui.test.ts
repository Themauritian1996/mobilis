import { describe, expect, it } from 'vitest';
import { analyzeGait, assessGait, type GaitAnalysis, type GaitMetric, type Side } from '../../../domains/gait/index.ts';
import { generateGait, variantParams } from '../../../domains/gait/testing/synthetic.ts';
import { STRINGS as PROS_STRINGS } from '../prosthetics/strings.ts';
import { findingViews } from './present.ts';
import { differentialsHtml, findingsSection } from './sections.ts';
import { STRINGS } from './strings.ts';

/** Amputé transtibial gauche, côté sain droit : pied tombant « possible » avec vaulting observé (scénario du moteur). */
function vaultingAssessment() {
  const o: Record<string, number> = {
    'ankle_msw/R': -2.5,
    'heel_rise_pct/L': 28,
    'heel_rise_pct/R': 24,
    'ankle_mst/R': -4,
  };
  const an: GaitAnalysis[] = (['sagittal-left', 'frontal'] as const).map((view) => {
    const { frames, truth } = generateGait({
      ...variantParams('normal'),
      view,
      ...(view === 'frontal' ? { noise: 0.0007, standingS: 2 } : {}),
    });
    const a = analyzeGait({
      frames,
      view,
      patient: { heightCm: 175, prosthesis: { level: 'transtibial', side: 'L' } },
      options: { imageAspect: truth.imageAspect },
    });
    return {
      ...a,
      metrics: a.metrics.map((m): GaitMetric => {
        const v = o[`${m.id}/${m.side as Side}`];
        return v === undefined ? m : { ...m, value: v, ...(m.perCycle ? { perCycle: m.perCycle.map(() => v) } : {}) };
      }),
    };
  });
  return assessGait(an);
}

describe('diagnostics différentiels à l’écran', () => {
  const a = vaultingAssessment();
  const views = findingViews(a.findings, 'fr');
  const fd = views.find((v) => v.id === 'foot_drop_steppage' && v.side === 'R')!;

  it('le défaut est conservé (« possible ») avec deux diagnostics différentiels ordonnés', () => {
    expect(fd.status).toBe('possible');
    expect(fd.differentials.map((d) => d.id)).toHaveLength(2);
    expect(fd.differentials.map((d) => d.rank)).toEqual([1, 2]);
    expect(fd.differentialNotes).toEqual(expect.arrayContaining([expect.any(String)]));
  });

  it('le HTML affiche les deux hypothèses avec signes pour / contre, causes et validation clinique', () => {
    const html = differentialsHtml(fd.differentials);
    expect(html).toContain('Vaulting compensatoire');
    expect(html).toContain('Vrai pied tombant du côté sain');
    expect(html).toContain('Signes pour');
    expect(html).toContain('Signes contre');
    expect(html).toContain('élévation précoce du talon');
    expect(html).toContain('contact initial à plat');
    expect(html).toContain('Prothèse trop longue');
    expect(html).toContain('à valider par le clinicien');
    const card = findingsSection([fd], 0);
    expect(card).toContain('gc-ddx');
  });

  it('anciennes évaluations : differentials: string[] reste lisible (noms simples), sans bloc structuré', () => {
    const legacy = a.findings.map((f) => {
      const old: Record<string, unknown> = { ...f, differentials: ['Circumduction', 'Vaulting'] };
      delete old['differentialNotes'];
      return old as unknown as typeof f;
    });
    const v = findingViews(legacy, 'fr').find((x) => x.id === 'foot_drop_steppage' && x.side === 'R')!;
    expect(v.differentialNotes).toEqual(['Circumduction', 'Vaulting']);
    expect(v.differentials).toEqual([]);
  });

  it('statut « doute » : affiché comme incertain avec sa note, jamais comme un défaut retenu', () => {
    const only = (['sagittal-left', 'frontal'] as const).map((view) => {
      const { frames, truth } = generateGait({
        ...variantParams('normal'),
        pelvicDrop: { L: 4, R: -6 },
        view,
        ...(view === 'frontal' ? { noise: 0.0007, standingS: 2 } : {}),
      });
      return analyzeGait({ frames, view, patient: { heightCm: 175 }, options: { imageAspect: truth.imageAspect } });
    });
    const f = findingViews(assessGait(only).findings, 'fr').find((x) => x.id === 'hip_hiking' && x.side === 'L')!;
    expect(f.status).toBe('doubt');
    expect(f.uncertainReason).toBe('companion_missing');
    const html = findingsSection([f], 0);
    expect(html).toContain('gc-doubt-note');
    expect(html).toContain('Incertain');
  });
});

describe('textes en 6 langues', () => {
  const LANGS = ['fr', 'en', 'es', 'pt', 'ar', 'zh'] as const;
  const keyed = (S: Record<string, unknown>, re: RegExp) => Object.keys(S).filter((k) => re.test(k));

  it('gait/strings.ts : diagnostics différentiels, critères et statut « doute »', () => {
    const keys = keyed(STRINGS, /^(ddx_|crit_|role_companion$|fst_doubt$|find_doubt_note$)/);
    expect(keys.length).toBeGreaterThan(35);
    for (const k of keys) for (const l of LANGS) expect(STRINGS[k]![l]?.trim(), `${k}.${l}`).toBeTruthy();
  });

  it('prosthetics/strings.ts : diagnostics différentiels, critères et statut « doute »', () => {
    const keys = keyed(PROS_STRINGS, /^(ddx_|crit_|st_doubt$|doubtNote$)/);
    expect(keys.length).toBeGreaterThan(35);
    for (const k of keys) for (const l of LANGS) expect(PROS_STRINGS[k]![l]?.trim(), `${k}.${l}`).toBeTruthy();
  });

  it('chaque critère et cause des diagnostics différentiels du moteur a sa traduction', async () => {
    const { DIFFERENTIAL_RULES, hipHikingCompanions } = await import('../../../domains/gait/index.ts');
    for (const r of DIFFERENTIAL_RULES)
      for (const o of r.options) {
        expect(STRINGS[`ddx_name_${o.id}`], o.id).toBeDefined();
        expect(STRINGS[`ddx_how_${o.id}`], o.id).toBeDefined();
        for (const c of o.causes) expect(STRINGS[`ddx_cause_${c.id}`], c.id).toBeDefined();
        for (const c of [...o.supports, ...o.against]) expect(STRINGS[`crit_${c.id}`], c.id).toBeDefined();
      }
    for (const c of hipHikingCompanions) expect(STRINGS[`crit_${c.id}`], c.id).toBeDefined();
  });
});
