// Suivi 2.1 : semaines, séances comptées, résumé partagé avec le clinicien (scénarios de l'audit du suivi).
import { describe, expect, it } from 'vitest';
import { progressSummary, weekNumber, weeklyStats } from './program.ts';
import type { Profile, Session } from './types.ts';

const at = (d: number, h = 12): number => new Date(2026, 10, d, h).getTime(); // novembre 2026 ; le 2 est un lundi
const ses = (id: string, date: number, pain: number | null | undefined = 2): Session => ({
  id,
  date,
  items: [{ id: 'squat', ts: date, pain, sets: [] }],
});
const prof: Profile = { startDate: at(2, 18), joinedAt: at(2, 18), days: [1, 3, 5], pathology: 'oa_knee', phase: 1 };

describe('semaines et séances comptées', () => {
  it('programme créé un lundi à 18 h : la séance du lundi suivant à 10 h est dans la semaine 2', () => {
    expect(weekNumber(prof, at(8, 23))).toBe(1);
    expect(weekNumber(prof, at(9, 10))).toBe(2);
    const rows = weeklyStats(
      prof,
      [at(2, 19), at(4), at(6), at(9, 10)].map((d, i) => ses('s' + i, d)),
    );
    expect(rows.slice(0, 2).map((r) => r.sessions)).toEqual([3, 1]);
  });

  it('nouveau programme : les séances du précédent n’entrent pas dans sa semaine 1', () => {
    const old = [1, 2, 3, 4, 5].map((i) => ses('o' + i, at(2) - i * 86400000 * 7, 9));
    const w1 = weeklyStats(prof, [...old, ses('n', at(2, 9))])[0]!;
    expect([w1.sessions, w1.pain]).toEqual([1, 2]);
  });

  it('deux séances le même jour : une seule séance faite sur les prévues', () => {
    const list = [ses('a', at(4, 9)), ses('b', at(4, 18)), ses('c', at(6))];
    expect(weeklyStats(prof, list)[0]!.sessions).toBe(2);
    expect(progressSummary(prof, list, at(7)).sessions7).toBe(2);
  });

  it('7 derniers jours : jamais 8 jours', () => {
    const daily = [1, 2, 3, 4, 5, 6, 7].map((d) => ses('s' + d, at(d, 18)));
    expect(progressSummary(prof, [...daily, ses('s8', at(8, 10))], at(8, 12)).sessions7).toBe(7);
  });
});

describe('résumé partagé avec le clinicien', () => {
  it('dernières séances triées par date ; douleur non saisie ignorée, jamais NaN ni 0', () => {
    const mixed = ses('m', at(6), 6);
    mixed.items.push({ id: 'bridge', pain: null, sets: [] }, { id: 'dnf', sets: [] });
    const list = [mixed, ses('late', at(3), 4), ses('none', at(5), null)]; // séance du 3 saisie après coup
    expect(progressSummary(prof, list, at(7)).last).toEqual([
      { date: at(6), n: 3, pain: 6 },
      { date: at(5), n: 1, pain: null },
      { date: at(3), n: 1, pain: 4 },
    ]);
  });
});
