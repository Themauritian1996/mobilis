import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXERCISES } from '../../domains/rehab/data/exercises.ts';
import { enrichLiveContext, startLiveCoach } from './live.ts';

// platform/speech.ts teste `window` au chargement
vi.hoisted(() => {
  (globalThis as { window?: unknown }).window = {};
});

const mem: Record<string, string> = {};
class FakeSocket {
  static last: FakeSocket | null = null;
  readyState = 1;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => Promise<void>) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.last = this;
  }
  send(s: string): void {
    this.sent.push(s);
  }
  close(): void {
    this.readyState = 3;
  }
}

beforeEach(() => {
  for (const k of Object.keys(mem)) Reflect.deleteProperty(mem, k);
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem[k] ?? null,
    setItem: (k: string, v: string) => void (mem[k] = v),
    removeItem: (k: string) => void Reflect.deleteProperty(mem, k),
  });
  vi.stubGlobal('navigator', { language: 'fr', onLine: true });
  vi.stubGlobal('document', { documentElement: {}, createElement: () => ({}) });
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ctx = () => ({
  ex: EXERCISES.thumb_opp as never,
  plane: 'hand',
  exercise: 'Thumb opposition',
  condition: 'Hand',
  target: 10,
  painLimit: 4,
  steps: ['x'],
  keys: ['y'],
});

describe('coach en direct : contexte exact et verdicts du compteur local', () => {
  it('le contexte porte la fiche de l’exercice de la bibliothèque et les règles « rien hors données »', () => {
    const c = enrichLiveContext(ctx());
    expect(c.brief).toContain('Name: Thumb opposition (French: Opposition du pouce)');
    expect(c.brief).toContain('Touch each fingertip with the thumb tip');
    expect(c.brief).toContain('NOT a single thumb–index ring');
    expect(c.brief).toContain('Do not cite a specific repetition number');
    // le coach en direct ne cite jamais de numéro de répétition ; il refuse « rond parfait pouce-index »
    expect(c.verify?.('Forme un rond parfait avec le pouce et l’index.', null).ok).toBe(false);
    expect(c.verify?.('Ta huitième répétition était belle.', null).ok).toBe(false);
    expect(c.verify?.('Touche chaque bout de doigt doucement.', null).ok).toBe(true);
  });

  it('repVerdict : verdict dans le CHECK, système « jamais de félicitation », légende filtrée', async () => {
    mem['mobilis.settings'] = JSON.stringify({ geminiKey: 'K' });
    const texts: unknown[] = [];
    const coach = startLiveCoach({
      context: ctx(),
      getState: () => ({ reps: 3, target: 10, tracked: true, faults: [] }),
      onText: (t, f) => texts.push([t, f]),
      onState: () => undefined,
    });
    const sock = FakeSocket.last as FakeSocket;
    sock.onopen?.();
    const setup = JSON.parse(sock.sent[0] as string).setup.systemInstruction.parts[0].text as string;
    expect(setup).toContain('Name: Thumb opposition');
    expect(setup).toContain('NEVER praise');
    await sock.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
    coach.repVerdict({ n: 3, status: 'rejected', romPct: 35, reason: 'range reached 35% of the prescribed range' });
    await vi.advanceTimersByTimeAsync(3000);
    const check = sock.sent.map((s) => JSON.parse(s)).find((m) => m.realtimeInput?.text)?.realtimeInput.text as string;
    expect(check).toContain('local counter: REJECTED, range reached 35% of the prescribed range');
    expect(check).toContain('Do NOT praise it');
    expect(check).toContain('Local counter: 0 valid, 0 partial, 1 rejected');
    // le modèle félicite quand même : la légende est masquée (jamais affichée comme une remarque valide)
    await sock.onmessage?.({
      data: JSON.stringify({
        serverContent: { outputTranscription: { text: 'Excellent, continue comme ça!' }, turnComplete: true },
      }),
    });
    expect(texts.at(-1)).toEqual(['', 'drop']);
    coach.stop();
  });

  it('un verdict négatif pendant que le modèle parle coupe sa parole et relance un CHECK', async () => {
    mem['mobilis.settings'] = JSON.stringify({ geminiKey: 'K' });
    const coach = startLiveCoach({
      context: ctx(),
      getState: () => ({ reps: 1, target: 10, tracked: true, faults: [] }),
      onText: () => undefined,
      onState: () => undefined,
    });
    const sock = FakeSocket.last as FakeSocket;
    sock.onopen?.();
    await sock.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
    await vi.advanceTimersByTimeAsync(3000); // première vérification (occupé jusqu'à turnComplete)
    const before = sock.sent.length;
    coach.repVerdict({ n: 1, status: 'partial', romPct: 40 });
    await vi.advanceTimersByTimeAsync(3500);
    const checks = sock.sent
      .slice(before)
      .map((s) => JSON.parse(s))
      .filter((m) => m.realtimeInput?.text);
    expect(checks.length).toBeGreaterThan(0);
    expect(checks[0].realtimeInput.text).toContain('PARTIAL');
    coach.stop();
  });
});
