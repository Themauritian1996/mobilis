import { beforeAll, describe, expect, it, vi } from 'vitest';
import { setLang } from '../../core/i18n/engine.ts';
import {
  MoveMonitor,
  RomVoiceQueue,
  allowedNumbers,
  changeOf,
  localMoveText,
  localResultText,
  moveData,
  resultData,
  resultFactsOf,
  romBrief,
  romPrompt,
  startData,
  startFactsOf,
  verifyRomText,
  type VoicePort,
} from './rom-coach.ts';
import { TESTS, Voicer, testInfo, type RomTestInfo } from './rom.ts';

beforeAll(async () => {
  vi.stubGlobal('document', { documentElement: {} });
  await setLang('en');
});

const T = testInfo(Object.keys(TESTS)[0] as string) as RomTestInfo;
const sd = T.sided ? 'R' : null;
const brief = romBrief(T, sd);

const facts = (over: { previous?: number | null; baseline?: number | null; value?: number } = {}) =>
  resultFactsOf({
    brief,
    value: over.value ?? 130,
    conf: 0.8,
    confLabel: 'good',
    method: 'camera',
    previous: over.previous === undefined ? 120 : over.previous,
    baseline: over.baseline === undefined ? 100 : over.baseline,
    otherSide: 150,
    trials: [
      { deg: 128, conf: 0.8, confLabel: 'good' },
      { deg: 130, conf: 0.8, confLabel: 'good' },
    ],
  });

describe('coach d’amplitude : prompts', () => {
  it('résultat : fiche du test + comparaisons calculées localement + règles ; sans consentement : pas d’image', () => {
    const r = facts();
    const p = romPrompt('result', brief, resultData(r, brief), false);
    expect(p.text).toContain(`Name: ${T.name.en}`);
    expect(p.text).toContain('Change vs previous measure: +10° → BETTER');
    expect(p.text).toContain('Change vs first measure: +30° → BETTER');
    expect(p.system).toContain('No image is provided: rely only on the measurements.');
    expect(p.system).toContain('Never invent or compute numbers');
    const withImg = romPrompt('result', brief, resultData(r, brief), true);
    expect(withImg.system).toContain('An image is attached');
  });

  it('variation dans l’erreur de mesure = inchangée ; première mesure ; départ ; mouvement', () => {
    expect(changeOf(2)).toBe('same');
    expect(changeOf(-6)).toBe('worse');
    expect(changeOf(null)).toBeNull();
    expect(resultData(facts({ previous: 129, baseline: null }), brief)).toContain(
      'unchanged (within the camera measurement error)',
    );
    expect(resultData(facts({ previous: null, baseline: null }), brief)).toContain('none (first measure)');
    const s = startFactsOf({ issues: ['startHigh', 'wrongSide'], near: 'L', deg: 42 }, { ratio: 0.3 });
    const d = startData(s, brief);
    expect(d).toContain('above the accepted start range');
    expect(d).toContain('wrong side of the body faces the phone');
    expect(d).toContain('Side of the body facing the camera: left.');
    const m = new MoveMonitor(brief, 15);
    expect(moveData(m.facts('fast', 1, 3), brief)).toContain('too fast');
  });
});

describe('coach d’amplitude : vérification du texte', () => {
  const r = facts();
  const ok = allowedNumbers(r, brief);
  const chg = { prev: changeOf(r.vsPrevious), base: changeOf(r.vsBaseline) };
  it('chiffres : seulement ceux des données', () => {
    expect(verifyRomText('Tu es à 130°, soit 10° de plus que la dernière fois.', brief, 'result', ok, chg).ok).toBe(
      true,
    );
    const bad = verifyRomText('Tu es à 142°. Belle progression.', brief, 'result', ok, chg);
    expect(bad.reasons).toContain('number');
    expect(bad.text).toBe('Belle progression.');
    expect(verifyRomText('Tu es à 142°.', brief, 'result', ok, chg).ok).toBe(false);
  });
  it('sens de la comparaison conforme au calcul local', () => {
    const worse = facts({ value: 110, previous: 120, baseline: 100 });
    const w = verifyRomText('Great progress since last time!', brief, 'result', allowedNumbers(worse, brief), {
      prev: changeOf(worse.vsPrevious),
      base: changeOf(worse.vsBaseline),
    });
    expect(w.ok).toBe(false);
    expect(verifyRomText('You lost some range compared with last time.', brief, 'result', ok, chg).ok).toBe(false);
  });
  it('autre test ou diagnostic → rejeté ; abrège à 2 phrases', () => {
    const other = Object.values(TESTS as unknown as Record<string, RomTestInfo>).find(
      (x) => x.id !== T.id && x.name.en.length > 10,
    );
    expect(verifyRomText(`Better than your ${other?.name.en} result.`, brief, 'result', ok, chg).ok).toBe(false);
    expect(verifyRomText('This looks like a capsulitis.', brief, 'result', ok, chg).ok).toBe(false);
    expect(verifyRomText('One. Two. Three.', brief, 'result', ok, chg).text).toBe('One. Two.');
  });
  it('repli local : comparaison à la mesure précédente et à la norme', () => {
    expect(localResultText(r, brief)).toContain('You gained');
    expect(localResultText(facts({ previous: null }), brief)).toContain('first measurement');
    expect(localResultText(facts({ previous: 131 }), brief)).toContain('Unchanged');
    expect(localMoveText('fast')).toBe('Slower: control the movement.');
    expect(localMoveText('started')).toBeNull();
  });
});

describe('moments du mouvement', () => {
  it('départ, vitesse excessive, mouvement qui n’avance pas ; silence pendant le maintien ; écart minimal', () => {
    const m = new MoveMonitor(brief, 15);
    let t = 0;
    const feed = (deg: number, state = 'moving'): string | null => {
      t += 100;
      return m.push({ now: t, deg, vis: 0.9, outOfPlane: false, state });
    };
    const got: (string | null)[] = [];
    for (let d = 0; d <= 20; d += 2) got.push(feed(d)); // 20°/s : départ du mouvement, pas trop rapide
    expect(got).toContain('started');
    expect(got.filter(Boolean)).toHaveLength(1);
    t += 8000; // écart minimal passé
    const fast: (string | null)[] = [];
    for (let d = 20; d <= 120; d += 20) fast.push(feed(d)); // 200°/s
    expect(fast).toContain('fast');
    expect(feed(130, 'holding')).toBeNull();
    // mouvement qui n'avance pas
    const m2 = new MoveMonitor(brief, 60);
    let t2 = 0;
    const out: (string | null)[] = [];
    for (let i = 0; i < 100; i++) {
      t2 += 200;
      out.push(m2.push({ now: t2, deg: i < 5 ? i * 4 : 16, vis: 0.9, outOfPlane: false, state: 'moving' }));
    }
    expect(out).toContain('stalled');
  });
});

describe('file de voix unique', () => {
  it('la parole IA attend la fin de la consigne locale, ne la chevauche jamais, et une consigne locale la périme', () => {
    const spoken: string[] = [];
    const port: VoicePort = { speak: (txt, o) => spoken.push(`${o.lang}:${txt}`) };
    const voicer = new Voicer({});
    const q = new RomVoiceQueue(voicer, port);
    expect(q.local('intro', 'Mets-toi de profil.', 1000)).toBe(true);
    q.ai({ key: 'ai1', text: 'Un conseil', now: 1100, maxAgeMs: 10000 });
    expect(spoken).toEqual(['app:Mets-toi de profil.']); // voix occupée : l'IA attend
    expect(q.tick(1500)).toBe(false);
    expect(q.tick(5000)).toBe(true); // voix libre
    expect(spoken.at(-1)).toBe('ai:Un conseil');
    // consigne locale en attente d'IA → l'IA périmée est abandonnée
    q.ai({ key: 'ai2', text: 'Autre conseil', now: 5100, maxAgeMs: 10000 });
    expect(q.hasPending).toBe(true);
    q.localMarked('res1', 'Noté', 5200);
    expect(q.hasPending).toBe(false);
    // trop vieille ou plus valide
    q.localMarked('res2', 'Noté encore', 20000);
    q.ai({ key: 'ai3', text: 'Vieux', now: 20050, maxAgeMs: 100 });
    q.tick(30000);
    expect(spoken).not.toContain('ai:Vieux');
    q.ai({ key: 'ai4', text: 'Invalide', now: 40000, valid: () => false });
    expect(spoken).not.toContain('ai:Invalide');
  });
});
