import { beforeAll, describe, expect, it, vi } from 'vitest';
import { doseOf, exerciseIds, weeklyReview } from '../../domains/rehab/program.ts';
import type { Profile, Session } from '../../domains/rehab/types.ts';
import type * as Onboarding from './onboarding.ts';

// Les modules legacy lisent `window` / `localStorage` à l'import : navigateur minimal simulé avant le chargement.
let O: typeof Onboarding;
beforeAll(async () => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
  vi.stubGlobal('document', { documentElement: {}, addEventListener: () => undefined });
  O = await import('./onboarding.ts');
});

describe('onboarding (vue)', () => {
  it('bodyMap : un point par articulation, la région choisie est marquée', () => {
    const html = O.bodyMap('knee');
    expect(html.match(/class="bm-dot/g)).toHaveLength(17);
    expect(html.match(/bm-dot on/g)).toHaveLength(2);
    expect(O.bodyMap(null)).not.toContain('bm-dot on');
  });

  it('daysPicker : un bouton par jour, les jours choisis sont pressés', () => {
    const html = O.daysPicker([1, 3]);
    expect(html.match(/data-day="/g)).toHaveLength(7);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2);
  });

  it('rxExtras : dose rattachée aux exercices du programme seulement, plans vides par défaut', () => {
    const out = O.rxExtras({
      phase: 1,
      ids: ['a'],
      levels: { a: 3 },
      dose: { a: { reps: 8 }, z: { reps: 5 } },
      report: { every: 4 },
    });
    expect(out['rxDose']).toEqual({ a: { reps: 8, lv: 3 } });
    expect(out['reportPlan']).toEqual({ every: 4 });
    expect(out['promPlan']).toEqual([]);
    expect(O.rxExtras({ phase: 1, ids: [] })['reportPlan']).toBeNull();
  });

  it('layName / medName : identifiant inconnu → texte vide', () => {
    expect(O.layName('inconnu')).toBe('');
    expect(O.medName('inconnu')).toBe('');
  });

  describe('programme importé sans pathologie (créé depuis un plan)', () => {
    // Condition du routeur : un patient sans pathologie est renvoyé à l'onboarding.
    const loops = (p: Record<string, unknown>): boolean => p['role'] === 'patient' && !p['pathology'];

    it("n'est pas renvoyé en boucle vers l'onboarding : pathologie générique", () => {
      const p = O.rxToProfile({ phase: 1, ids: ['a', 'b'], region: 'knee' }, undefined, { name: 'X' });
      expect(p['role']).toBe('patient');
      expect(p['pathology']).toBe(O.CUSTOM_PATHOLOGY_ID);
      expect(loops(p)).toBe(false);
      expect(p['plan']).toEqual({ phase: 1, ids: ['a', 'b'] });
      expect(O.layName(O.CUSTOM_PATHOLOGY_ID)).not.toBe('');
    });

    it('programmes avec pathologie ou protocole : comportement v1.15 inchangé', () => {
      const withPath = O.rxToProfile({ phase: 2, ids: ['a'], pathology: 'frozen' }, undefined);
      expect(withPath['pathology']).toBe('frozen');
      expect(O.rxPathologyId({ pathology: 'frozen', ids: [] })).toBe('frozen');
      // protocole sans pathologie : la pathologie vient de la région du protocole (protocolPathology), pas de la générique
      expect(O.rxPathologyId({ ids: ['a'], protocol: { id: 'x' } })).toBeNull();
      // programme vide sans pathologie : toujours onboarding (rien à pratiquer)
      expect(O.rxPathologyId({ ids: [] })).toBeNull();
    });
  });

  describe('mise à jour du programme par le clinicien', () => {
    type AnyRx = Parameters<typeof Onboarding.rxNews>[0];
    type AnyProf = Parameters<typeof Onboarding.rxNews>[1];
    const [A, B, C] = ['squat', 'cat_camel', 'chin_tuck'] as const;
    const rx = (o: Partial<AnyRx> = {}): AnyRx => ({
      code: 'ABC234',
      version: 1,
      phase: 1,
      pathology: 'pfps',
      ids: [A, B],
      levels: { [A]: 2, [B]: 2 },
      dose: { [B]: { sets: 3, reps: 10, rest: 30 } },
      days: [1, 3, 5],
      auto: true,
      nextVisit: '2026-12-01',
      ...o,
    });
    /** Patient qui a progressé et réglé son programme depuis la version 1. */
    const patient = (o: Record<string, unknown> = {}): AnyProf =>
      ({
        ...O.rxToProfile(rx(), undefined, { name: 'X' }),
        phase: 2,
        phaseAt: Date.now(),
        levels: { [A]: 4, [B]: 3 },
        doseOver: { [A]: { sets: 1, rest: 60 }, [B]: { sets: 2, reps: 6, rest: 90 } },
        days: [2, 4],
        perWeek: 2,
        side: 'L',
        ...o,
      }) as AnyProf;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const update = (o: Partial<AnyRx>, p = patient()): any => ({
      ...p,
      ...O.rxNews(rx({ version: 2, ...o }), p),
    });

    it('note seule : rien d’autre ne change', () => {
      const p = patient();
      const n = update({ notes: 'Bravo' }, p);
      expect(n['rxNotes']).toBe('Bravo');
      for (const k of ['phase', 'plan', 'levels', 'doseOver', 'rxDose', 'days', 'side', 'nextVisit', 'phaseAt'])
        expect(n[k], k).toEqual((p as Record<string, unknown>)[k]);
    });

    it('rendez-vous retiré : retiré chez le patient, le reste gardé', () => {
      const n = update({ nextVisit: null as never });
      expect(n['nextVisit']).toBeNull();
      expect(n['levels']).toEqual({ [A]: 4, [B]: 3 });
      expect(O.rxToProfile(rx({ nextVisit: null as never }), patient())['nextVisit']).toBeNull();
    });

    it('niveau changé pour un exercice : la valeur du clinicien l’emporte, l’autre exercice garde tout', () => {
      const n = update({ levels: { [A]: 1, [B]: 2 } });
      expect(n['levels']).toEqual({ [A]: 1, [B]: 3 });
      expect(n['doseOver']).toEqual({ [A]: { rest: 60 }, [B]: { sets: 2, reps: 6, rest: 90 } });
      expect(n['phase']).toBe(2);
    });

    it('dose changée : le patient reçoit exactement cette valeur, à son niveau, le reste de son réglage est gardé', () => {
      const p = patient();
      const n = update({ dose: { [B]: { sets: 3, reps: 5, rest: 30 } } }, p);
      expect(n['levels']).toEqual({ [A]: 4, [B]: 3 });
      expect(n['doseOver'][B]).toEqual({ sets: 2, rest: 90 });
      expect(doseOf(n as never, B, 3)).toMatchObject({ reps: 5, sets: 2, rest: 90 });
      // Une note ensuite : la dose du clinicien ne bouge pas
      const again = {
        ...n,
        ...O.rxNews(rx({ version: 3, dose: { [B]: { sets: 3, reps: 5, rest: 30 } }, notes: 'x' }), n as never),
      };
      expect(doseOf(again as never, B, 3)).toMatchObject({ reps: 5, sets: 2, rest: 90 });
    });

    it('exercice ajouté ou retiré : nouvelle liste et phase du clinicien, progression des autres gardée', () => {
      const n = update({ ids: [A, C], levels: { [A]: 2, [C]: 3 }, dose: {} });
      expect(n['plan']).toEqual({ phase: 1, ids: [A, C] });
      expect(n['phase']).toBe(1);
      expect(n['levels']).toMatchObject({ [A]: 4, [C]: 3 });
      expect(n['rxDose']).toEqual({});
    });

    it('liste ou phase du clinicien : la revue hebdomadaire ne les annule pas à l’accueil, puis reprend après 7 jours', () => {
      const DAY = 86400000;
      const now = Date.now();
      const week = (t: number): Session[] =>
        [1, 3].map((d) => ({ id: 's' + d, date: t - d * DAY, items: [{ id: A, pain: 0, sets: [] }] }));
      for (const base of [{}, { rxBase: undefined }]) {
        const p = patient({ startDate: now - 60 * DAY, phaseAt: 0, ...base });
        const n = update({ ids: [A, C], levels: { [A]: 2, [C]: 2 }, dose: {} }, p) as Profile;
        expect(weeklyReview(n, week(now), now).phase).toBe(1);
        expect(exerciseIds(n)).toEqual([A, C]);
        expect(weeklyReview(n, week(now + 7 * DAY), now + 7 * DAY).phase).toBe(2);
      }
    });

    it('niveau maximal abaissé : respecté tout de suite', () => {
      expect(update({ maxLevel: { [A]: 3 } })['levels']).toEqual({ [A]: 3, [B]: 3 });
    });

    it('jours et côté : seulement si le clinicien les change', () => {
      expect(update({ days: [1, 2] })['days']).toEqual([1, 2]);
      expect(update({ side: 'R' })).toMatchObject({ side: 'R', sides: {} });
    });

    it('ancien profil sans prescription mémorisée : tout le programme s’applique, puis il est mémorisé', () => {
      const n = update({ notes: 'x' }, patient({ rxBase: undefined }));
      expect(n['levels']).toEqual({ [A]: 2, [B]: 2 });
      expect(n['phase']).toBe(1);
      expect(update({ version: 3 }, { ...n, levels: { [A]: 5, [B]: 2 } } as AnyProf)['levels']).toEqual({
        [A]: 5,
        [B]: 2,
      });
    });

    it('nouveau programme : les réglages de l’ancien ne masquent pas les doses du clinicien ; jamais de clé IA mémorisée', () => {
      const p = O.rxToProfile(rx({ ai: { key: 'SECRET' } }), patient());
      expect(p['doseOver']).toEqual({});
      expect(JSON.stringify(p)).not.toContain('SECRET');
    });
  });
});
