// Suivi 2.1 : règles de progression appliquées une seule fois, avec les plafonds du clinicien.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { adjustLevel, levelOf, painLimit, progressSummary, todaysProgram } from './program.ts';
import type * as Training from './training.ts';
import type { Profile, Session, SessionItem } from './types.ts';

let Tr: typeof Training;
beforeAll(async () => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
  vi.stubGlobal('document', { documentElement: {}, addEventListener: () => undefined });
  Tr = await import('./training.ts');
});

const ID = 'chin_tuck';
const DAY = 86400000;
const now = new Date(2026, 10, 12, 12).getTime();
const prof = (o: Partial<Profile> = {}): Profile => ({
  pathology: 'neck_mech',
  phase: 1,
  plan: { phase: 1, ids: [ID] },
  levels: { [ID]: 3 },
  ...o,
});
const past = (daysAgo: number, o: Partial<SessionItem> = {}): Session => ({
  id: 'p' + daysAgo,
  date: now - daysAgo * DAY,
  items: [{ id: ID, ts: now - daysAgo * DAY, pain: 1, difficulty: 2, sets: [], ...o }],
});
const set = (quality = 0.9): Training.SetRecord => ({
  side: null,
  plane: 'side',
  mode: 'reps',
  reps: 10,
  full: 10,
  partial: 0,
  holdSec: 0,
  quality,
  faults: {},
});

/** Une journée : essais successifs du même exercice, le niveau du profil suivant chaque essai (comme train.ts). */
function day(tries: { pain: number; difficulty: number }[], all: Session[], checkin?: string, start = 3) {
  let level = start;
  let items: SessionItem[] = [];
  for (const f of tries) {
    const p = prof({ levels: { [ID]: level } });
    const r = Tr.finishItem({ id: ID, level, sets: [set()], note: '', now, ...f }, p, all, checkin, items);
    level = r.adj.level;
    items = [r.item as unknown as SessionItem];
  }
  return { level, change: items[0]!.change, redo: items[0]!['redo'] };
}

describe('exercice refait le même jour', () => {
  const easy = { pain: 1, difficulty: 2 };
  it('la hausse du jour n’est donnée qu’une fois', () => {
    expect(day([easy], [past(2)])).toMatchObject({ level: 4, change: 1 });
    expect(day([easy, easy], [past(2)])).toEqual({ level: 4, change: 1, redo: 1 });
    expect(day([easy, easy, easy], [past(2)])).toEqual({ level: 4, change: 1, redo: 2 });
  });
  it('le dernier essai compte : hausse annulée s’il est trop difficile', () => {
    expect(day([easy, { pain: 1, difficulty: 5 }], [past(2)])).toMatchObject({ level: 2, change: -1 });
    expect(day([easy, { pain: 1, difficulty: 4 }], [past(2)])).toMatchObject({ level: 3, change: 0 });
  });
  it('« pire » au bilan du jour : une seule baisse ; un essai facile ne l’annule pas', () => {
    expect(day([easy, easy], [past(2)], 'worse')).toMatchObject({ level: 2, change: -1 });
    expect(day([{ pain: 9, difficulty: 3 }, easy], [past(2)])).toMatchObject({ level: 2, change: -1 });
    expect(day([{ pain: 9, difficulty: 3 }, easy], [past(2)], undefined, 1)).toMatchObject({ level: 1, change: 0 });
  });
  it('nouvelle douleur au niveau déjà baissé : baisse encore (sécurité)', () => {
    const hurt = { pain: 9, difficulty: 3 };
    expect(day([hurt, hurt], [past(2)])).toMatchObject({ level: 1, change: -2 });
  });
});

describe('essai interrompu puis repris', () => {
  it('les séries déjà faites restent au dossier', () => {
    const a = Tr.partialItem(ID, 3, [set(0.7), set(0.8)], [], 1)!;
    const b = Tr.partialItem(ID, 3, [set(0.9)], [a], 2)!;
    expect(b.sets.map((s) => s.quality)).toEqual([0.7, 0.8, 0.9]);
    const { item } = Tr.finishItem(
      { id: ID, level: 3, sets: [set(1)], pain: 1, difficulty: 3, note: '', now },
      prof(),
      [],
      undefined,
      [b],
    );
    expect(item.sets).toHaveLength(4);
    expect(item.partial).toBeUndefined();
  });
});

describe('règle « facile deux jours »', () => {
  it('séance ajoutée à la main sans difficulté : ce n’est pas « facile »', () => {
    const cur: SessionItem = { id: ID, ts: now, pain: 1, difficulty: 2, sets: [] };
    expect(adjustLevel(prof(), cur, [past(2, { difficulty: null, manual: true })]).change).toBe(0);
    expect(adjustLevel(prof(), cur, [past(2)]).change).toBe(1);
  });
});

describe('niveau maximal du clinicien', () => {
  it('jamais dépassé, même après un réglage manuel du patient', () => {
    const p = prof({ levels: { [ID]: 5 }, maxLevel: { [ID]: 3 } });
    expect(levelOf(p, ID)).toBe(3);
    expect(todaysProgram(p)[0]!.level).toBe(3);
  });
});

describe('limite de douleur post-op', () => {
  it('une seule valeur : affichée, appliquée à la progression et partagée avec le clinicien', () => {
    const d = new Date();
    const surgeryDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const p = prof({ pathology: 'oa_knee', protocol: { id: 'tka', surgeryDate } });
    const max = painLimit(p);
    const hurt = (pain: number): SessionItem => ({ id: ID, ts: Date.now(), pain, difficulty: 3, sets: [] });
    expect(adjustLevel(p, hurt(max), []).reason).not.toBe('pain');
    expect(adjustLevel(p, hurt(max + 1), []).reason).toBe('pain');
    expect(progressSummary(p, [])).toMatchObject({ protocol: { painMax: max } });
    expect(painLimit(prof({ protocol: null }))).toBe(4);
  });
});
