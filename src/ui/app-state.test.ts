import { afterEach, describe, expect, it } from 'vitest';
import { inTrial, navRole, nextExercise, profile, sessions, state, todaySession } from './app-state.ts';

afterEach(() => {
  state.data = null;
});

describe('app-state', () => {
  it('sans données : pas de profil, de séance ni d’exercice suivant', () => {
    expect(profile()).toBeUndefined();
    expect(sessions()).toEqual([]);
    expect(nextExercise()).toBeNull();
    expect(inTrial()).toBe(false);
  });

  it('todaySession(true) crée une séance vide du jour', () => {
    const s = todaySession(true);
    expect(s?.items).toEqual([]);
    expect(s?.checkin).toBeNull();
    expect(todaySession()).toBeUndefined();
  });

  it('deux séances aujourd’hui (deux appareils, saisie manuelle) : tout ce qui est fait est fait', () => {
    const it_ = (id: string, partial = false) => ({ id, sets: [], ...(partial ? { partial } : {}) });
    const now = Date.now();
    state.data = {
      profile: { role: 'patient' },
      sessions: [
        { id: 'm1', date: now, manual: true, items: [it_('a'), it_('b')] },
        { id: 's1', date: now, items: [it_('b', true), it_('c')] },
      ],
      journal: [],
    };
    const s = todaySession()!;
    expect(s.items.filter((i) => !i['partial']).map((i) => i.id)).toEqual(['a', 'b', 'c']);
    // Pour enregistrer : la vraie séance, sans copie des exercices de l'autre
    expect(todaySession(true)!.id).toBe('s1');
    expect(todaySession(true)!.items.map((i) => i.id)).toEqual(['b', 'c']);
  });

  it('un clinicien avec une pathologie est en « mode test patient »', () => {
    state.data = { profile: { role: 'clinician', pathology: 'frozen' }, sessions: [], journal: [] };
    expect(inTrial()).toBe(true);
    expect(navRole()).toBe('patient');
    state.data = { profile: { role: 'clinician' }, sessions: [], journal: [] };
    expect(navRole()).toBe('clinician');
  });
});
