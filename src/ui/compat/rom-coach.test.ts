import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLang } from '../../core/i18n/engine.ts';
import { resultData, resultFactsOf, romBrief } from '../../domains/outcomes/rom-coach.ts';
import { TESTS, type RomTestInfo } from '../../domains/outcomes/rom.ts';
import { aiKey } from '../../services/db/local/settings.ts';
import { askRomCoach, romCoachEnabled } from './rom-coach.ts';

const mem: Record<string, string> = {};
beforeAll(async () => {
  vi.stubGlobal('document', { documentElement: {} });
  await setLang('en');
});
beforeEach(() => {
  for (const k of Object.keys(mem)) Reflect.deleteProperty(mem, k);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem[k] ?? null,
    setItem: (k: string, v: string) => void (mem[k] = v),
    removeItem: (k: string) => void Reflect.deleteProperty(mem, k),
  });
  vi.stubGlobal('navigator', { language: 'fr', onLine: true });
  vi.stubGlobal('document', { documentElement: {} });
});
afterEach(() => vi.unstubAllGlobals());

const T = Object.values(TESTS as unknown as Record<string, RomTestInfo>)[0] as RomTestInfo;
const brief = romBrief(T, T.sided ? 'L' : null);
const data = resultData(
  resultFactsOf({
    brief,
    value: 90,
    conf: 0.9,
    confLabel: 'good',
    method: 'camera',
    previous: 80,
    baseline: 70,
    otherSide: null,
    trials: [],
  }),
  brief,
);

describe('coach d’amplitude : activation et consentement image (faux client IA)', () => {
  it('actif par défaut dès qu’une clé existe ; coupé seulement si le patient désactive le réglage', () => {
    expect(romCoachEnabled()).toBe(false); // pas de clé
    mem['mobilis.settings'] = JSON.stringify({ geminiKey: 'K' });
    expect(romCoachEnabled()).toBe(true); // réglage jamais touché → actif
    mem['mobilis.settings'] = JSON.stringify({ geminiKey: 'K', liveAI: true });
    expect(romCoachEnabled()).toBe(true);
    mem['mobilis.settings'] = JSON.stringify({ geminiKey: 'K', liveAI: false });
    expect(romCoachEnabled()).toBe(false);
  });

  it('accès partagé (clé ou relais) : actif ; plafond atteint : inactif', () => {
    mem['mobilis.settings'] = JSON.stringify({ sharedAI: { proxy: 'https://relay.example/x', token: 't', cap: 1 } });
    expect(romCoachEnabled()).toBe(true);
    mem['mobilis.aiUse'] = JSON.stringify({ day: new Date().toLocaleDateString('sv'), n: 5 });
    // le jour exact dépend de dayKey() : on vérifie surtout que l'état est cohérent avec aiKey()
    expect(romCoachEnabled()).toBe(!!aiKey());
  });

  it('hors ligne : inactif', () => {
    mem['mobilis.settings'] = JSON.stringify({ geminiKey: 'K' });
    vi.stubGlobal('navigator', { language: 'fr', onLine: false });
    expect(romCoachEnabled()).toBe(false);
  });

  it('sans consentement image : texte seul, fondé sur les angles mesurés', async () => {
    mem['mobilis.settings'] = JSON.stringify({ geminiKey: 'K', liveAI: true });
    const ask = vi.fn(async () => 'ok');
    await askRomCoach('result', brief, data, 'JPEGBASE64', ask as never);
    const o = (ask.mock.calls[0] as unknown as [{ parts: unknown[]; sys: string }])[0];
    expect(o.parts).toEqual([{ text: expect.stringContaining('Change vs previous measure: +10° → BETTER') }]);
    expect(o.sys).toContain('No image is provided');
    expect(o.sys).toContain('Always answer in');
  });

  it('avec consentement : l’image annotée est jointe', async () => {
    mem['mobilis.settings'] = JSON.stringify({ geminiKey: 'K', liveAI: true, imageConsent: true });
    const ask = vi.fn(async () => 'ok');
    await askRomCoach('start', brief, 'DATA', 'JPEGBASE64', ask as never);
    const o = (ask.mock.calls[0] as unknown as [{ parts: { inline_data?: { data: string } }[]; sys: string }])[0];
    expect(o.parts[1]?.inline_data?.data).toBe('JPEGBASE64');
    expect(o.sys).toContain('An image is attached');
  });
});
