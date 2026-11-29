import { describe, expect, it } from 'vitest';
import { assessProstheticGait } from '../prosthetics/index.ts';
import { buildProstheticReport, parseProstheticAssessment } from '../prosthetics/report.ts';
import { stateOf } from '../prosthetics/compare.ts';
import { analyzeGait } from './analyze.ts';
import { assessGait } from './assess.ts';
import { generateGait, variantParams, type SyntheticParams, type Variant } from './testing/synthetic.ts';
import type { AmputationLevel, GaitAnalysis, GaitMetric, GaitView, Side } from './types.ts';

// ------------------------------------------------------------------------------------------------ Outils

const cache = new Map<string, GaitAnalysis[]>();
/** Deux vues (sagittale gauche + frontale) d'une variante synthétique, éventuellement avec une prothèse déclarée. */
function views(
  v: Variant,
  over: Partial<SyntheticParams> = {},
  prosthesis?: { level: AmputationLevel; side: Side },
): GaitAnalysis[] {
  const k = `${v}|${JSON.stringify(over)}|${JSON.stringify(prosthesis)}`;
  if (!cache.has(k))
    cache.set(
      k,
      (['sagittal-left', 'frontal'] as GaitView[]).map((view) => {
        const { frames, truth } = generateGait({
          ...variantParams(v),
          ...over,
          view,
          ...(view === 'frontal' ? { noise: 0.0007, standingS: 2 } : {}),
        });
        return analyzeGait({
          frames,
          view,
          patient: { heightCm: 175, ...(prosthesis ? { prosthesis } : {}) },
          options: { imageAspect: truth.imageAspect },
        });
      }),
    );
  return cache.get(k)!;
}

type Override = Partial<Record<`${string}/${Side}`, number>>;

/** Remplace des métriques (valeur et valeurs par cycle) pour construire un scénario clinique précis. */
function withMetrics(analyses: readonly GaitAnalysis[], o: Override): GaitAnalysis[] {
  return analyses.map((a) => ({
    ...a,
    metrics: a.metrics.map((m): GaitMetric => {
      const v = o[`${m.id}/${m.side}` as `${string}/${Side}`];
      if (v === undefined) return m;
      return { ...m, value: v, ...(m.perCycle ? { perCycle: m.perCycle.map(() => v) } : {}) };
    }),
  }));
}

const finding = (a: ReturnType<typeof assessGait>, id: string, side: Side) =>
  a.findings.find((f) => f.id === id && f.side === side)!;

// ------------------------------------------------------------------------------------------------ 1. Pied tombant du côté sain + vaulting

/**
 * Amputé transtibial gauche (côté sain = droit). Pied tombant « possible » du côté sain : cheville en bande « doute »
 * (−2,5°) + compensation retenue par le moteur (décollement précoce du talon controlatéral). Vaulting observé : talon
 * sain qui monte tôt en appui (24 %), cheville saine en flexion plantaire en mi-appui.
 */
const vaulting: Override = {
  'ankle_msw/R': -2.5,
  'heel_rise_pct/L': 28,
  'heel_rise_pct/R': 24,
  'ankle_mst/R': -4,
};

describe('défaut = compensation possible : diagnostics différentiels (pied tombant sain + vaulting chez l’amputé)', () => {
  const base = views('normal', {}, { level: 'transtibial', side: 'L' });

  it('garde le résultat (« possible ») et l’affiche avec DEUX diagnostics différentiels explicites', () => {
    const a = assessGait(withMetrics(base, vaulting));
    const f = finding(a, 'foot_drop_steppage', 'R');
    expect(f.status).toBe('possible');
    expect(f.differentials.map((d) => d.id).sort()).toEqual(['compensatory_vaulting', 'true_foot_drop_sound']);
    expect(f.differentials.map((d) => d.rank)).toEqual([1, 2]);
    // Le statut du défaut est le même que sans diagnostics différentiels (aucune prothèse déclarée).
    const sans = assessGait(withMetrics(views('normal'), vaulting));
    expect(finding(sans, 'foot_drop_steppage', 'R').status).toBe('possible');
    expect(finding(sans, 'foot_drop_steppage', 'R').differentials).toEqual([]);
  });

  it('(a) vaulting : signes en APPUI sain (talon, plantiflexion mi-appui) ; (b) pied tombant : signes en OSCILLATION', () => {
    const f = finding(assessGait(withMetrics(base, vaulting)), 'foot_drop_steppage', 'R');
    const a = f.differentials.find((d) => d.id === 'compensatory_vaulting')!;
    const b = f.differentials.find((d) => d.id === 'true_foot_drop_sound')!;
    expect(a.kind).toBe('compensation');
    expect(b.kind).toBe('primary');
    const st = (l: typeof a.supports, id: string) => l.find((c) => c.id === id)!.status;
    expect(st(a.supports, 'ddx_sound_heel_rise_early')).toBe('confident');
    expect(st(a.supports, 'ddx_sound_ankle_pf_midstance')).toBe('doubt');
    expect(a.supports.find((c) => c.id === 'ddx_sound_heel_rise_early')!.value).toBe(24);
    // Pied tombant : dorsiflexion absente en oscillation moyenne = en « doute » ; contact à plat absent.
    expect(st(b.supports, 'ddx_sound_no_swing_dorsiflexion')).toBe('doubt');
    expect(st(b.supports, 'ddx_sound_flat_forefoot_contact')).toBe('absent');
    // Chaque hypothèse est contredite par les signes de l'autre.
    expect(a.against.map((c) => c.id)).toEqual(b.supports.map((c) => c.id));
    expect(b.against.map((c) => c.id)).toEqual(a.supports.map((c) => c.id));
    // Vaulting mieux soutenu que le pied tombant dans ce scénario ; lecture, pas un diagnostic.
    expect(a.lean).toBe('favoured');
    expect(b.lean).toBe('less_likely');
    expect(a.net).toBeGreaterThan(b.net);
    for (const d of f.differentials) {
      expect(d.requiresClinicianValidation).toBe(true);
      expect(d.refs.length).toBeGreaterThan(0);
      expect(d.causes.length).toBeGreaterThan(0);
    }
    expect(a.causes.map((c) => c.id)).toEqual(['prosthesis_too_long', 'knee_flexion_insufficient', 'suspension']);
    expect(a.unvalidatedThresholds.length).toBeGreaterThan(0);
  });

  it('vrai pied tombant sain (dorsiflexion absente, contact à plat, steppage) : classé en premier', () => {
    const o: Override = {
      ...vaulting,
      'heel_rise_pct/R': 47, // pas d’élévation précoce du talon sain ; le vaulting reste signalé par le talon prothétique
      'ankle_mst/R': 6,
      'ankle_msw/R': -9,
      'ankle_ic/R': -12,
      'peak_knee_flexion_swing/R': 85,
    };
    const f = finding(assessGait(withMetrics(base, o)), 'foot_drop_steppage', 'R');
    expect(f.status === 'probable' || f.status === 'possible').toBe(true);
    expect(f.differentials[0]!.id).toBe('true_foot_drop_sound');
    expect(f.differentials[0]!.lean).toBe('favoured');
    expect(f.differentials[1]!.id).toBe('compensatory_vaulting');
    expect(f.differentials[1]!.lean).toBe('less_likely');
  });

  it('ne s’applique pas : côté prothétique, sans vaulting, ou défaut absent', () => {
    // côté prothétique = droit : le pied tombant du côté droit n’est plus « du côté sain »
    const rightProsthesis = views('normal', {}, { level: 'transtibial', side: 'R' });
    expect(
      finding(assessGait(withMetrics(rightProsthesis, vaulting)), 'foot_drop_steppage', 'R').differentials,
    ).toEqual([]);
    // aucun vaulting : le défaut (possible via une autre compensation) n’a pas de diagnostics différentiels
    const noVault: Override = {
      'ankle_msw/R': -2.5,
      'heel_rise_pct/R': 47,
      'heel_rise_pct/L': 47,
      'peak_knee_flexion_swing/R': 90,
    };
    const f = finding(assessGait(withMetrics(base, noVault)), 'foot_drop_steppage', 'R');
    expect(f.status).toBe('possible');
    expect(f.differentials).toEqual([]);
    // marche normale : défaut absent, aucun diagnostic différentiel
    expect(finding(assessGait(base), 'foot_drop_steppage', 'R').differentials).toEqual([]);
  });

  it('rapport prothétique : les deux diagnostics différentiels sont affichés avec pour / contre', () => {
    const p = assessProstheticGait(withMetrics(base, vaulting), { level: 'transtibial', side: 'L' });
    expect(p.soundSideDifferentials).toHaveLength(1);
    expect(p.soundSideDifferentials[0]!.id).toBe('foot_drop_steppage');
    const rep = buildProstheticReport(p);
    expect(rep.differentials).toHaveLength(1);
    const d = rep.differentials[0]!;
    expect(d.side).toBe('right');
    expect(d.status).toBe('possible');
    expect(d.options.map((o) => o.id).sort()).toEqual(['compensatory_vaulting', 'true_foot_drop_sound']);
    const a = d.options.find((o) => o.id === 'compensatory_vaulting')!;
    expect(a.supports.find((l) => l.text.includes('élévation précoce du talon'))!.value).toBe('24 %');
    expect(a.against.length).toBeGreaterThan(0);
    expect(rep.refs).toContain('physiopedia_amputee_gait');
    // aller-retour de la sérialisation (document `assessments.result.prosthetic`)
    const back = parseProstheticAssessment(JSON.parse(JSON.stringify({ prosthetic: p })));
    expect(back!.soundSideDifferentials).toHaveLength(1);
    expect(buildProstheticReport(back!, 'en').differentials[0]!.options[0]!.name).toMatch(/vaulting|foot drop/i);
    // sans données : aucune section
    expect(buildProstheticReport(assessProstheticGait([], { level: 'transtibial', side: 'L' })).differentials).toEqual(
      [],
    );
  });
});

// ------------------------------------------------------------------------------------------------ 2. Hip hiking : signe d'accompagnement exigé

describe('hip hiking : signe d’accompagnement exigé par la littérature', () => {
  const HIKE = { pelvicDrop: { L: 4, R: -4 } } as const; // hémibassin gauche plus haut pendant l’oscillation gauche (≈ −3,8°)
  const hh = (an: GaitAnalysis[]) => finding(assessGait(an), 'hip_hiking', 'L');

  it('genou raide + élévation pelvienne → hip hiking retenu (signe d’accompagnement présent)', () => {
    const f = hh(views('stiff_knee', HIKE));
    expect(f.criteria.find((c) => c.id === 'swing_hemipelvis_higher')!.status).toBe('confident');
    expect(f.criteria.find((c) => c.id === 'companion_stiff_knee')!.status).not.toBe('absent');
    expect(['probable', 'possible']).toContain(f.status);
    expect(f.uncertainReason).toBeNull();
    expect(f.why.map((c) => c.id)).toContain('companion_stiff_knee');
    expect(f.estimate).toBe(true);
  });

  it('élévation pelvienne SEULE (genou, hanche, cheville, circumduction normaux) → « doute », jamais retenu', () => {
    const only = views('normal', { pelvicDrop: { L: 4, R: -6 } });
    const f = hh(only);
    expect(f.criteria.find((c) => c.id === 'swing_hemipelvis_higher')!.status).not.toBe('absent');
    for (const id of [
      'companion_stiff_knee',
      'companion_low_hip_flexion',
      'companion_no_dorsiflexion',
      'companion_circumduction',
    ])
      expect(f.criteria.find((c) => c.id === id)!.status, id).toBe('absent');
    expect(f.status).toBe('doubt');
    expect(f.uncertainReason).toBe('companion_missing');
    expect(f.score).toBeLessThan(0.35);
    const a = assessGait(only);
    // jamais retenu : le déterminant « bascule pelvienne » ne lui est pas lié
    expect(a.determinants.find((d) => d.id === 'pelvic_list')!.linkedFindings.map((l) => l.id)).not.toContain(
      'hip_hiking',
    );
  });

  it('marche normale : pas d’élévation → absent (pas « doute »)', () => {
    expect(hh(views('normal')).status).toBe('absent');
  });

  it('chaque signe d’accompagnement suffit (circumduction, membre long/vaulting, hanche, dorsiflexion absente, genou)', () => {
    const only = views('normal', { pelvicDrop: { L: 4, R: -6 } });
    const cases: [string, Override][] = [
      ['companion_circumduction', { 'foot_lateral_excursion_swing/L': 0.06 }],
      ['companion_long_limb_vaulting', { 'heel_rise_pct/R': 25 }],
      ['companion_low_hip_flexion', { 'peak_hip_flexion_swing/L': 12 }],
      ['companion_no_dorsiflexion', { 'ankle_msw/L': -8 }],
      ['companion_stiff_knee', { 'peak_knee_flexion_swing/L': 30 }],
    ];
    for (const [id, o] of cases) {
      const f = hh(withMetrics(only, o));
      expect(f.criteria.find((c) => c.id === id)!.status, id).not.toBe('absent');
      expect(['probable', 'possible'], id).toContain(f.status);
    }
  });

  it('seuils : « doute » de la mesure frontale + signe → possible ; « confiant » + signe → probable', () => {
    const only = views('normal', { pelvicDrop: { L: 4, R: -6 } });
    const doubtBand = hh(withMetrics(only, { 'pelvic_obliquity_swing/L': -2, 'peak_knee_flexion_swing/L': 30 }));
    expect(doubtBand.criteria.find((c) => c.id === 'swing_hemipelvis_higher')!.status).toBe('doubt');
    expect(doubtBand.status).toBe('possible');
    const confident = hh(withMetrics(only, { 'pelvic_obliquity_swing/L': -6, 'peak_knee_flexion_swing/L': 30 }));
    expect(confident.criteria.find((c) => c.id === 'swing_hemipelvis_higher')!.status).toBe('confident');
    expect(confident.status).toBe('probable');
  });

  it('prothèse : hip hiking prothétique sans signe d’accompagnement → doute, avec signe → retenu', () => {
    const lone = views('normal', { pelvicDrop: { L: 4, R: -6 } });
    const pa = assessProstheticGait(lone, { level: 'transtibial', side: 'L' });
    const d0 = pa.deviations.find((d) => d.id === 'prosthetic_hip_hiking')!;
    expect(d0.status).toBe('doubt');
    expect(stateOf(d0.status)).toBe('doubt');
    const rep = buildProstheticReport(pa);
    expect(rep.counts.doubt).toBe(1);
    expect(rep.entries.find((e) => e.id === 'prosthetic_hip_hiking')!.confidence).toBe('low');
    // prothèse trop longue : vaulting sain (talon sain précoce) = signe d’accompagnement
    const d1 = assessProstheticGait(withMetrics(lone, { 'heel_rise_pct/R': 26 }), {
      level: 'transtibial',
      side: 'L',
    }).deviations.find((d) => d.id === 'prosthetic_hip_hiking')!;
    expect(['probable', 'possible']).toContain(d1.status);
    expect(d1.why.map((c) => c.id)).toContain('companion_long_limb_vaulting');
  });
});
