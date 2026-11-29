import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Speech from './speech.ts';

// APK : le plugin Capacitor TextToSpeech REJETTE une langue absente du moteur Android (ex. fr-CA) : on doit retomber sur fr-FR.
const speakMock = vi.fn();
const stopMock = vi.fn(async () => undefined);
vi.mock('./files.ts', () => ({
  isNative: () => true,
  cap: async () => ({ TextToSpeech: { speak: speakMock, stop: stopMock } }),
}));

let S: typeof Speech;
const mem: Record<string, string> = {};
beforeAll(async () => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', { documentElement: {}, addEventListener: () => undefined });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem[k] ?? null,
    setItem: (k: string, v: string) => void (mem[k] = v),
    removeItem: (k: string) => void Reflect.deleteProperty(mem, k),
  });
  S = await import('./speech.ts');
});
beforeEach(() => {
  speakMock.mockReset();
  for (const k of Object.keys(mem)) Reflect.deleteProperty(mem, k);
});
afterEach(() => vi.restoreAllMocks());

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('voix native (APK)', () => {
  it('speak() et speakAI() passent par le plugin natif', async () => {
    speakMock.mockResolvedValue(undefined);
    S.speak('Bonjour');
    S.speakAI('Texte IA');
    await flush();
    expect(speakMock.mock.calls.map((c) => (c[0] as { text: string }).text)).toEqual(['Bonjour', 'Texte IA']);
  });

  it('langue non prise en charge : essaie la variante suivante au lieu de se taire', async () => {
    speakMock.mockImplementation(async (o: { lang: string }) => {
      if (o.lang === 'fr-CA') throw new Error('This language is not supported.');
    });
    const h = await S.nativeSpeak('Salut', 'fr', true);
    expect(speakMock.mock.calls.map((c) => (c[0] as { lang: string }).lang)).toEqual(['fr-CA', 'fr-FR']);
    expect(h).toMatchObject({ ok: true, via: 'native', lang: 'fr-FR' });
    // la variante qui marche est mémorisée
    speakMock.mockClear();
    await S.nativeSpeak('Encore', 'fr', false);
    expect((speakMock.mock.calls[0]?.[0] as { lang: string }).lang).toBe('fr-FR');
  });

  it('aucune variante disponible : échec visible (voiceHealth), pas de silence muet', async () => {
    speakMock.mockRejectedValue(new Error('This language is not supported.'));
    const h = await S.nativeSpeak('Hello', 'en', true);
    expect(h.ok).toBe(false);
    expect(h.error).toBe('lang');
    expect(S.voiceHealth().error).toBe('lang');
  });

  it('une interruption (stop) ne relance pas une parole périmée', async () => {
    speakMock.mockRejectedValue(new Error('Utterance interrupted'));
    await S.nativeSpeak('Périmé', 'fr', false);
    expect(speakMock).toHaveBeenCalledTimes(1);
  });

  it('testVoice : même chemin que le coach, langue du coach pour la phrase IA', async () => {
    speakMock.mockResolvedValue(undefined);
    const h = await S.testVoice('Test', { ai: true });
    expect(h.ok).toBe(true);
    expect(speakMock).toHaveBeenCalledTimes(1);
  });

  it('consigne de rejet : coupe la parole du coach en direct ; une autre consigne se tait', async () => {
    speakMock.mockResolvedValue(undefined);
    S.setLiveTalking(true);
    expect(S.cue('good')).toBe(false);
    expect(S.cue('slow', { rejection: true })).toBe(true);
    await flush();
    expect(speakMock).toHaveBeenCalled();
    S.setLiveTalking(false);
  });
});
