import { beforeAll, describe, expect, it, vi } from 'vitest';
import { setLang } from '../../core/i18n/engine.ts';
import {
  mergeRepsWithRejects,
  rejectReasonText,
  repEventInfo,
  verdictFromReject,
  verdictOfCountedRep,
  type SetRepRow,
} from './rep-verdicts.ts';
import type * as Training from './training.ts';

// Les modules legacy lisent `window` / `localStorage` à l'import : navigateur minimal simulé avant le chargement.
let Tr: typeof Training;
beforeAll(async () => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
  vi.stubGlobal('document', { documentElement: {}, addEventListener: () => undefined });
  await setLang('en');
  Tr = await import('./training.ts');
});

const rej = { reason: 'slow', reasons: ['slow', 'trunk'], dur: 0.4, peak: 0.9 };
const rep = (n: number, full: boolean): SetRepRow => ({
  n,
  full,
  dur: 2,
  faults: [],
  meas: { romPct: full ? 100 : 55, minRepSec: 1 },
});

describe('verdict d’un mouvement refusé', () => {
  it('est « rejected », porte la raison et les défauts, jamais une amplitude', () => {
    const v = verdictFromReject(rej, 1);
    expect(v.status).toBe('rejected');
    expect(v.n).toBe(1);
    expect(v.durSec).toBe(0.4);
    expect(v.romPct).toBeNull();
    expect(v.reason).toMatch(/not counted/);
    expect(v.faults?.length).toBe(2);
    expect(rejectReasonText({ reason: 'slow', dur: 1 })).toMatch(/not counted/);
  });
  it('l’évènement du coach en direct transmet statut, raison et durée', () => {
    const info = repEventInfo(verdictFromReject(rej, 2));
    expect(info).toMatchObject({ n: 2, status: 'rejected', dur: 0.4, romPct: null });
    expect(info.reason).toBeTruthy();
  });
});

describe('verdict d’une répétition comptée', () => {
  it('valide : pas de raison ; partielle : raison et statut', () => {
    const ok = repEventInfo(verdictOfCountedRep(rep(1, true), 1));
    expect(ok.status).toBe('valid');
    expect(ok.reason).toBeUndefined();
    expect(ok.romPct).toBe(100);
    const part = repEventInfo(verdictOfCountedRep(rep(2, false), 2));
    expect(part.status).toBe('partial');
    expect(part.reason).toMatch(/range reached 55%/);
    expect(part.dur).toBe(2);
  });
});

describe('fusion répétitions + mouvements refusés', () => {
  it('numérote les refus à la suite des répétitions et les marque rejetés', () => {
    const rows = mergeRepsWithRejects([rep(1, true), rep(2, false)], [rej, { reason: 'trunk', dur: 1.2 }]);
    expect(rows.map((r) => r.n)).toEqual([1, 2, 3, 4]);
    expect(rows.filter((r) => r.rejected).length).toBe(2);
    expect(rows[2]).toMatchObject({ status: 'rejected', full: false });
    expect(rows[3]?.faults).toEqual(['trunk']);
  });
  it('sans refus ni répétition : liste vide ; entrées absentes tolérées', () => {
    expect(mergeRepsWithRejects(undefined, undefined)).toEqual([]);
    expect(mergeRepsWithRejects([rep(1, true)], undefined)).toHaveLength(1);
  });
  it('setSummaryData lit status / reason des refus et transmet le côté', () => {
    const rows = mergeRepsWithRejects([rep(1, true)], [rej]);
    const data = Tr.setSummaryData({
      exercise: 'X',
      condition: 'Y',
      sum: {
        mode: 'reps',
        reps: 1,
        full: 1,
        partial: 0,
        holdSec: 0,
        quality: 0.5,
        faults: {},
        reps_detail: rows as never,
      },
      level: 1,
      dose: { type: 'reps', reps: 10, sets: 3 } as never,
      holdTarget: 0,
      painMax: 4,
      set: 0,
      totalSets: 3,
      moveOk: null,
      side: 'left',
    });
    const per = data['perRep'] as { n: number; status: string; reason?: string }[];
    expect(per).toHaveLength(2);
    expect(per[1]).toMatchObject({ n: 2, status: 'rejected' });
    expect(per[1]?.reason).toMatch(/not counted/);
    expect(data['side']).toBe('left');
  });
});
