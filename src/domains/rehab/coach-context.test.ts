import { beforeAll, describe, expect, it, vi } from 'vitest';
import { setLang } from '../../core/i18n/engine.ts';
import { EXERCISES } from './data/exercises.ts';
import {
  buildSetPrompt,
  citedReps,
  exerciseBrief,
  exerciseByName,
  exerciseId,
  factsOf,
  praises,
  setFactsInputOf,
  verdictFromRepRecord,
  verifyCoachText,
  verifySetComment,
  type ExerciseLike,
  type RepVerdict,
} from './coach-context.ts';
import { createCoachComments } from './coach.ts';

beforeAll(async () => {
  vi.stubGlobal('document', { documentElement: {} });
  await setLang('en');
});

const thumb = EXERCISES.thumb_opp as unknown as ExerciseLike;
const wrist = EXERCISES.wrist_rom as unknown as ExerciseLike;

// 10 répétitions de l'opposition du pouce : 9 valides, la 8e partielle
const rep = (n: number, over: Partial<RepVerdict> = {}): RepVerdict => ({
  n,
  status: 'valid',
  romPct: 100,
  durSec: 2.1,
  faults: [],
  ...over,
});
const reps10: RepVerdict[] = Array.from({ length: 10 }, (_, i) =>
  i === 7 ? rep(8, { status: 'partial', romPct: 48, reason: 'range reached 48% of the prescribed range' }) : rep(i + 1),
);
const allValid: RepVerdict[] = Array.from({ length: 10 }, (_, i) => rep(i + 1));

const setData = (perRep: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: 'set',
  exercise: 'Thumb opposition',
  condition: 'Hand',
  plane: 'hand',
  mode: 'reps',
  target: 10,
  set: 2,
  totalSets: 2,
  painLimit: 4,
  faults: {},
  perRep,
  ...extra,
});

describe('fiche de l’exercice (bibliothèque)', () => {
  it('identifiant par identité ou par nom ; fiche = description clinique, points clés, critères, précisions', () => {
    expect(exerciseId(thumb)).toBe('thumb_opp');
    expect(exerciseByName('Opposition du pouce')).toBe('thumb_opp');
    expect(exerciseByName('Thumb opposition')).toBe('thumb_opp');
    const b = exerciseBrief(thumb, 'x', { hPinch: 'thumb-to-fingertip distance' }, 'hand');
    expect(b.nameFr).toBe('Opposition du pouce');
    expect(b.steps.join(' ')).toContain('Touch each fingertip with the thumb tip');
    expect(b.validity.join(' ')).toContain('thumb-to-fingertip distance');
    expect(b.note).toContain('SEQUENCE');
  });
});

describe('prompt construit : opposition du pouce', () => {
  it('contient l’exercice exact, la précision « pas un rond pouce-index », les données par répétition et les règles', () => {
    const p = buildSetPrompt(
      setData(
        reps10.map((r) => ({
          n: r.n,
          status: r.status,
          rangePct: r.romPct,
          sec: r.durSec,
          faults: [],
          reason: r.reason,
        })),
      ),
    );
    if (process.env['SHOW_PROMPT']) console.log(`${p.system}\n\n${p.text}`);
    expect(p.text).toContain('Name: Thumb opposition (French: Opposition du pouce)');
    expect(p.text).toContain('Touch each fingertip with the thumb tip, making an “O”.');
    expect(p.text).toContain('NOT a single thumb–index ring');
    expect(p.text).toContain('#8 PARTIAL');
    expect(p.text).toContain('Counts: 9 valid, 1 partial, 0 rejected (target 10).');
    expect(p.system).toContain('Do not cite a specific repetition number');
    expect(p.system).toContain('Reply in English');
    expect(p.system).toContain('1 to 2 short spoken sentences');
  });
});

describe('vérification locale du texte', () => {
  const facts = (reps: RepVerdict[], ex: ExerciseLike = thumb) =>
    factsOf({ brief: exerciseBrief(ex), reps, targetReps: 10, faults: {} });

  it('rejette « former un rond parfait pouce-index » pour l’opposition du pouce (4 langues)', () => {
    const f = facts(allValid);
    for (const txt of [
      'Make sure to form a perfect circle with your thumb and index.',
      'Assure-toi de bien former un rond parfait en touchant ton pouce et ton index.',
      'Forma un círculo perfecto con el pulgar y el índice.',
      '把拇指和食指捏成一个圆圈。',
    ])
      expect(verifyCoachText(txt, f).ok, txt).toBe(false);
    expect(verifyCoachText('Nice, smooth touches on each finger.', f).ok).toBe(true);
  });

  it('rejette un numéro de répétition absent des données ou sans fait notable (« huitième répétition »)', () => {
    const f = facts(allValid, wrist);
    expect(verifyCoachText('La huitième répétition était excellente.', f).ok).toBe(false);
    expect(verifyCoachText('Your 8th rep was the best.', f).ok).toBe(false);
    expect(verifyCoachText('Rep 12 was great.', f).ok).toBe(false);
    // abrège : la phrase fautive est retirée, le reste est gardé
    const v = verifyCoachText('Belle série. La huitième répétition était parfaite. Continue ainsi.', f);
    expect(v.ok).toBe(true);
    expect(v.text).toBe('Belle série. Continue ainsi.');
    expect(v.reasons).toContain('rep_number');
    // citée à bon droit : la répétition 8 est partielle dans les données
    const f2 = facts(reps10);
    expect(verifyCoachText('The 8th repetition was too small, go further.', f2).ok).toBe(true);
    expect(verifyCoachText('La huitième répétition était trop courte.', f2).ok).toBe(true);
    expect(verifyCoachText('La neuvième répétition était trop courte.', f2).ok).toBe(false);
  });

  it('reconnaît les numéros de répétition en fr / en / es / pt / zh / ar', () => {
    expect(citedReps('la huitième répétition')).toContain(8);
    expect(citedReps('8e répétition')).toContain(8);
    expect(citedReps('répétition n°3')).toContain(3);
    expect(citedReps('on the eighth rep')).toContain(8);
    expect(citedReps('repetición 4')).toContain(4);
    expect(citedReps('a oitava repetição')).toContain(8);
    expect(citedReps('第8次')).toContain(8);
    expect(citedReps('第三次')).toContain(3);
    expect(citedReps('التكرار 5')).toContain(5);
    // « quatrième doigt » n’est pas une répétition ; « 30° » non plus
    expect(citedReps('touche le quatrième doigt')).toEqual([]);
    expect(citedReps('tu as gagné 30° aujourd’hui')).toEqual([]);
  });

  it('rejette un autre exercice, un compte ou un pourcentage hors données', () => {
    const f = facts(reps10);
    expect(verifyCoachText('Pense à ta rétraction cervicale (menton rentré).', f).ok).toBe(false);
    expect(verifyCoachText('You did 7 full repetitions.', f).ok).toBe(false);
    expect(verifyCoachText('You did 10 of 10 repetitions.', f).ok).toBe(true);
    expect(verifyCoachText('You did 12 repetitions.', f).ok).toBe(false);
    expect(verifyCoachText('You did 9 repetitions with a full range.', f).ok).toBe(true);
    expect(verifyCoachText('You reached 95% of the range.', f).ok).toBe(false);
    expect(verifyCoachText('You reached 100% of the range on most.', f).ok).toBe(true);
  });

  it('ne félicite pas une répétition refusée / partielle', () => {
    const f = facts(reps10);
    const last: RepVerdict = rep(8, { status: 'partial' });
    expect(verifyCoachText('Excellent, continue comme ça!', f, { lastVerdict: last }).ok).toBe(false);
    expect(verifyCoachText('Go a little further on the next one.', f, { lastVerdict: last }).ok).toBe(true);
    expect(verifyCoachText('Excellent, continue comme ça!', f, { lastVerdict: rep(9) }).ok).toBe(true);
    expect(praises('Super boulot !')).toBe(true);
    expect(praises('Ralentis un peu.')).toBe(false);
  });

  it('abrège à 2 phrases et vide → rejeté', () => {
    const f = facts(allValid);
    expect(verifyCoachText('Un. Deux. Trois.', f).text).toBe('Un. Deux.');
    expect(verifyCoachText('   ', f)).toMatchObject({ ok: false });
  });
});

describe('verdict d’une répétition (API du coach en direct)', () => {
  it('statut explicite > rejected > full ; raison construite quand elle manque', () => {
    expect(verdictFromRepRecord({ n: 1, full: true }).status).toBe('valid');
    expect(verdictFromRepRecord({ n: 2, full: false, meas: { romPct: 40 } })).toMatchObject({
      status: 'partial',
      romPct: 40,
    });
    expect(verdictFromRepRecord({ n: 3, full: true, rejected: true, reason: 'wrong movement' })).toMatchObject({
      status: 'rejected',
      reason: 'wrong movement',
    });
    expect(verdictFromRepRecord({ n: 4, full: true, status: 'partial' }).status).toBe('partial');
    const v = verdictFromRepRecord({
      n: 5,
      full: false,
      dur: 0.4,
      faults: ['slow'],
      meas: { romPct: 70, minRepSec: 1 },
    });
    expect(v.reason).toContain('too fast');
    expect(v.reason).toContain('range reached 70%');
  });
});

describe('résumé de série : faux client IA, filtrage et repli local', () => {
  const data = setData(
    allValid.map((r) => ({ n: r.n, status: r.status, rangePct: r.romPct, sec: r.durSec, faults: [] })),
    { exerciseId: 'thumb_opp' },
  );
  it('setFactsInputOf lit les répétitions réelles', () => {
    const i = setFactsInputOf(data);
    expect(i.reps).toHaveLength(10);
    expect(i.brief.id).toBe('thumb_opp');
  });

  it('texte conforme → gardé ; texte à contresens → repli local sans jamais être dit', async () => {
    const answers = [
      'Beautiful controlled touches, keep it up.',
      'Form a perfect circle with thumb and index.',
      'Your 8th rep was weak.',
    ];
    let i = 0;
    const ask = vi.fn(async () => answers[i++] as string);
    const c = createCoachComments({ ask, capped: () => false });
    expect(await c.coachComment(data)).toMatchObject({
      source: 'gemini',
      text: 'Beautiful controlled touches, keep it up.',
    });
    const bad = await c.coachComment(data);
    expect(bad.source).toBe('local');
    expect(bad.rejected).toContain('forbidden_advice');
    const bad2 = await c.coachComment(data);
    expect(bad2).toMatchObject({ source: 'local' });
    expect(bad2.rejected).toContain('rep_number');
    expect(verifySetComment(data, 'All good').ok).toBe(true);
  });
});
