// Suivi 2.1 : la revue hebdomadaire change UNE phase à la fois (l'accueil la rappelle à chaque affichage).
import { describe, expect, it } from 'vitest';
import { nextPhaseInfo, weeklyReview } from './program.ts';
import type { Profile, Session } from './types.ts';

const DAY = 86400000;
const now = new Date(2026, 10, 12, 12).getTime();
const week = (pain: number, t = now): Session[] =>
  [1, 3].map((d) => ({ id: 's' + d, date: t - d * DAY, items: [{ id: 'squat', pain, sets: [] }] }));
/** Affichages successifs de l'accueil (home.ts : weeklyMaybe). */
function openHome(p: Profile, sessions: Session[], times: number, t = now): Profile {
  for (let i = 0; i < times; i++) {
    const { phase } = weeklyReview(p, sessions, t);
    if (phase !== p.phase) p = { ...p, phase, phaseAt: t };
  }
  return p;
}
const prof = (phase: number): Profile => ({ pathology: 'neck_mech', phase, startDate: now - 60 * DAY });

describe('revue hebdomadaire', () => {
  it('retour après une pause : phase 1 → 2, pas directement 3 ; la 3 vient une semaine plus tard', () => {
    const p = openHome(prof(1), week(1), 3);
    expect(p.phase).toBe(2);
    expect(nextPhaseInfo(p, week(1), now).weeksLeft).toBe(1);
    const later = now + 7 * DAY;
    expect(openHome(p, week(1, later), 3, later).phase).toBe(3);
  });
  it('douleur forte : recule d’une phase, pas de deux', () => {
    expect(openHome(prof(3), week(10), 3).phase).toBe(2);
  });
  it('nouveau programme du clinicien : l’attente de l’ancien ne s’applique pas', () => {
    const p: Profile = { ...prof(1), phaseAt: now - 2 * DAY, rxAt: now - DAY };
    expect(weeklyReview(p, week(1), now).phase).toBe(2);
  });
});
