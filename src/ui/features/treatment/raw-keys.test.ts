import { describe, expect, it } from 'vitest';
import { referenceLabel } from '../../../domains/treatment/catalogues.ts';
import { GOAL_TEMPLATES } from '../../../domains/treatment/data/goals.ts';
import { STRINGS } from './strings.ts';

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
});
