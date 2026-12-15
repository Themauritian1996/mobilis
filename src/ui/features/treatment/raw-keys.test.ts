import { describe, expect, it, vi } from 'vitest';
import { referenceLabel } from '../../../domains/treatment/catalogues.ts';
import { GOAL_TEMPLATES } from '../../../domains/treatment/data/goals.ts';
import {
  CAMERA_ELBOW_ERROR,
  CAMERA_LIMITS,
  DEVICE_KINDS,
  deviceGuide,
  PRINCIPLE,
} from '../../../domains/treatment/index.ts';
import { STRINGS } from './strings.ts';

vi.mock('../../../platform/speech.ts', () => ({ speak: () => undefined }));

const { cleanDeviceText } = await import('./devices-view.ts');
const { cleanPlanText, gm } = await import('./plan-view.ts');

const RAW_SNAKE = /^[a-z]+_[a-z0-9_]+$/;
const RAW_REF = /\b[a-z]{2,}(?:19|20)\d{2}\b/;

// Audit v2 #20 : clés brutes (« ankle_msw », « yi1996 », « (to_verify) ») restantes dans le plan et les aides.
describe('plan et aides techniques : aucune clé brute', () => {
  it('chaque métrique d’objectif a un libellé gm_* dans les six langues', () => {
    const ids = new Set(GOAL_TEMPLATES.map((g) => g.metricId));
    for (const id of ids) {
      const e = STRINGS[`gm_${id}`];
      expect(e, id).toBeDefined();
      for (const l of ['fr', 'en', 'es', 'pt', 'ar', 'zh'] as const)
        expect(e![l]?.length, `${id}/${l}`).toBeGreaterThan(0);
    }
  });

  it('référence hors catalogue : « Auteur (année) » et non l’identifiant', () => {
    expect(referenceLabel('zzz2000')).toBe('Zzz (2000)');
    expect(referenceLabel('yi1996')).not.toBe('yi1996');
    expect(referenceLabel('sehgal2021')).not.toBe('sehgal2021');
  });

  it('toutes les métriques des objectifs suggérés (ankle_msw, ankle_ic…) ont un libellé humain propre', () => {
    expect(gm('ankle_msw')).toBe('Cheville en oscillation moyenne');
    expect(gm('ankle_ic')).toBe('Cheville au contact initial');
    for (const tpl of GOAL_TEMPLATES) {
      const label = gm(tpl.metricId);
      expect(label).not.toMatch(RAW_SNAKE);
      expect(label).not.toContain('_');
    }
  });

  it('aides techniques : aucun marqueur (to_verify) ni identifiant de référence brut (yi1996, sehgal2021…)', () => {
    const cleanedPrinciple = cleanDeviceText(PRINCIPLE);
    expect(cleanedPrinciple).not.toContain('yi1996');
    expect(cleanedPrinciple).toContain('Yi CH, Kim JM (1996)');

    for (const lim of [...CAMERA_LIMITS, CAMERA_ELBOW_ERROR.source]) {
      const s = cleanDeviceText(lim);
      expect(s).not.toContain('to_verify');
      expect(s).not.toMatch(RAW_REF);
    }

    for (const kind of DEVICE_KINDS) {
      const g = deviceGuide(kind);
      const texts = [
        ...g.rules.map((r) => r.rule),
        ...g.warnings,
        ...g.indications,
        ...(g.formulaNotice ? [g.formulaNotice] : []),
      ];
      for (const raw of texts) {
        const cleaned = cleanDeviceText(raw);
        expect(cleaned).not.toContain('to_verify');
        expect(cleaned).not.toMatch(RAW_REF);
      }
    }
  });

  it('plan de traitement : cleanPlanText nettoie to_verify et les identifiants de référence des marges d’erreur', () => {
    const cleaned = cleanPlanText('stenum2021 (< 0,10 m/s) ≥ MDC 0,08 m/s (perera2006, to_verify)');
    expect(cleaned).not.toContain('to_verify');
    expect(cleaned).not.toMatch(RAW_REF);
    expect(cleaned).toContain('à vérifier');
  });

  it('niveaux de confiance des règles traduits dans les 6 langues', () => {
    for (const key of ['conf_high', 'conf_medium', 'conf_low'] as const) {
      const entry = STRINGS[key];
      expect(entry).toBeDefined();
      for (const lang of ['fr', 'en', 'es', 'pt', 'ar', 'zh'] as const) {
        expect(entry?.[lang]).toBeTruthy();
      }
    }
  });
});
