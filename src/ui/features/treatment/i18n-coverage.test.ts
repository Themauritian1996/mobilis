import { afterAll, describe, expect, it, vi } from 'vitest';
import { setLang } from '../../../../www/js/i18n.js';
import { DETERMINANTS, GAIT_FINDINGS } from '../../../domains/gait/index.ts';
import { PROSTHETIC_CATALOG } from '../../../domains/prosthetics/index.ts';
import { PROTOCOL_TEMPLATES } from '../../../domains/research/index.ts';
import { defaultCatalogues, defaultExerciseCatalogue } from '../../../domains/treatment/catalogues.ts';
import {
  adviseAdjustment,
  buildDeviceAction,
  CAMERA_ELBOW_ERROR,
  CAMERA_LIMITS,
  DEVICE_KINDS,
  DEVICE_LABEL,
  deviceGuide,
  holdSide,
  PRINCIPLE,
} from '../../../domains/treatment/devices.ts';
import { proposePlan } from '../../../domains/treatment/propose.ts';
import type { PlanSource } from '../../../domains/treatment/types.ts';
import { CONTENT as RS_CONTENT, tx as rsTx } from '../research/content.ts';
import { STRINGS as RS_STRINGS } from '../research/strings.ts';
import { CONTENT, tx } from './content.ts';
import { STRINGS as TX_STRINGS } from './strings.ts';

const LANGS = ['fr', 'en', 'es', 'pt', 'ar', 'zh'] as const;
const OTHERS = ['es', 'pt', 'ar', 'zh'] as const;
/** Identiques au français à juste titre : mot, abréviation ou gabarit identiques dans la langue cible. */
const SAME_AS_FR = new Set<string>([
  'research.rs_sideShortR/es', // « D » : initiale de « derecha »
  'research.rs_sideShortR/pt', // « D » : initiale de « direita »
  'research.rs_thr_mdc/ar', // sigle international MDC
  'research.rs_thr_mdc/zh',
]);

vi.stubGlobal('document', { documentElement: {} });

const same: string[] = [];
function check(key: string, texts: readonly (string | undefined)[]): void {
  texts.forEach((v, i) => {
    expect(v?.trim(), `${key}/${LANGS[i]}`).toBeTruthy();
    if (i > 1 && v === texts[0] && !SAME_AS_FR.has(`${key}/${LANGS[i]}`)) same.push(`${key}/${LANGS[i]}=${v}`);
  });
}

afterAll(() => setLang('fr'));

describe('clinicien : six langues (recherche, suivi, plan, aides)', () => {
  it('chaque clé d’interface et de contenu existe dans les six langues, sans reprise du français', () => {
    for (const [name, strings] of [
      ['research', RS_STRINGS],
      ['treatment', TX_STRINGS],
    ] as const)
      for (const [k, v] of Object.entries(strings))
        check(
          `${name}.${k}`,
          LANGS.map((l) => v[l]),
        );
    for (const r of [...CONTENT, ...RS_CONTENT]) check(r[0], r);
    expect(same).toEqual([]);
  });

  it('chaque texte affiché par les aides et le plan a une traduction', () => {
    const texts = new Set<string>([PRINCIPLE, ...CAMERA_LIMITS, CAMERA_ELBOW_ERROR.source]);
    for (const kind of DEVICE_KINDS) {
      const g = deviceGuide(kind);
      for (const s of [
        DEVICE_LABEL[kind].fr,
        ...g.landmarks.map((l) => l.text),
        ...g.sequence.map((s) => s.text),
        ...g.rules.map((r) => r.rule),
        ...g.warnings,
        ...g.indications,
        ...(g.formulaNotice ? [g.formulaNotice] : []),
        ...(['left', 'right', 'bilateral', undefined] as const).map((a) => holdSide(kind, a).text),
      ])
        texts.add(s);
    }
    for (const f of GAIT_FINDINGS) texts.add(f.name_fr);
    for (const d of DETERMINANTS) texts.add(d.name_fr);
    for (const d of PROSTHETIC_CATALOG.deviations) {
      texts.add(d.name_fr);
      for (const s of d.suggestions_prosthetist) texts.add(s);
      if (d.assistiveDevice) texts.add(d.assistiveDevice);
    }
    for (const g of defaultCatalogues().goals) {
      texts.add(g.label);
      if (g.note) texts.add(g.note);
    }
    const missing = [...texts].filter((s) => !CONTENT.some((r) => r[0].replace(/’/g, "'") === s.replace(/’/g, "'")));
    expect(missing).toEqual([]);
  });

  it('les phrases composées (suggestions, objectifs, conseils) sont entièrement traduites', async () => {
    const cat = defaultCatalogues();
    const findings = Object.values(cat.findings).map((f) => ({
      id: f.id,
      kind: f.kind,
      name_fr: f.name_fr,
      side: 'L' as const,
      status: 'probable' as const,
      score: 1,
      determinants: [],
      references: [],
      unvalidatedThresholds: [],
    }));
    const source: PlanSource = {
      id: 'a1',
      performedAt: '2026-01-01T00:00:00Z',
      kind: 'gait',
      findings,
      determinants: DETERMINANTS.map((d) => ({ id: d.id, status: 'affected' as const, linkedFindings: [] })),
      metrics: [],
    };
    const plan = proposePlan([source], cat, defaultExerciseCatalogue(), { patientId: 'p' });
    const composed: string[] = [];
    for (const a of plan.actions) {
      if (!a.exerciseId) composed.push(a.label);
      for (const s of [a.rationale, a.detail, a.condition]) if (s) composed.push(s);
    }
    for (const g of plan.goals) composed.push(g.label);
    for (const flexionDeg of [5, 17, 25, 33, 60]) {
      const advice = adviseAdjustment({ flexionDeg });
      composed.push(advice.message);
      for (const kind of DEVICE_KINDS)
        composed.push(
          buildDeviceAction({
            id: 'x',
            kind,
            hold: holdSide(kind, 'left'),
            advice,
            flexionDeg,
            assessmentId: 'as_1',
          }).detail!,
        );
    }
    composed.push('Programme issu du plan de marche (révision 2).', 'Plan de marche — révision 2');
    // En chinois et en arabe, aucun mot français ne doit subsister (noms d'auteurs sans accent).
    const french =
      /[àâéèêîôùûç]|\b(côté|le|la|les|des|du|de|ou|au|aux|si|sur|avec|pour|membre|hanche|genou|cheville|canne|coude|mesure)\b/i;
    for (const lang of ['ar', 'zh'] as const) {
      await setLang(lang);
      const left = composed.map(tx).filter((s) => french.test(s));
      expect(left, lang).toEqual([]);
    }
    await setLang('fr');
    expect(composed.map(tx)).toEqual(composed);
  });

  it('gabarits d’étude : noms, mesures, échéances et conditions traduits', async () => {
    for (const lang of OTHERS) {
      await setLang(lang);
      for (const tpl of PROTOCOL_TEMPLATES)
        for (const s of [
          tpl.name.fr,
          tpl.description.fr,
          ...tpl.measures.map((m) => m.label),
          ...tpl.timepoints.map((t) => t.label).filter((l) => l !== 'T0'),
          ...tpl.conditions,
        ])
          expect(rsTx(s), `${lang}: ${s}`).not.toBe(s);
    }
  });
});
