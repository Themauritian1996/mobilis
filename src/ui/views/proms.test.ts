import { afterEach, describe, expect, it, vi } from 'vitest';
import { clinicPanelProm, homeCardProm, importPromLicense, packTexts, rxExtrasProm, viewProm } from './proms.ts';
import * as store from '../../../www/js/store.js';
import { state } from '../app-state.ts';

describe('proms (vue)', () => {
  it('rxExtrasProm normalise le plan et copie en profondeur les textes et questionnaires', () => {
    const rx = {
      prom: [{ id: 'a', every: '4', first: '7' }, { id: 'b' }],
      promTexts: { a: { items: [] } },
      promCustom: [{ id: 'c_1' }],
    };
    const out = rxExtrasProm(rx as never);
    expect(out.promPlan).toEqual([
      { id: 'a', every: 4, first: 7 },
      { id: 'b', every: 0, first: 0 },
    ]);
    expect(out.promTexts).toEqual(rx.promTexts);
    expect(out.promTexts).not.toBe(rx.promTexts);
    expect(rxExtrasProm(null)).toEqual({ promPlan: [], promTexts: {}, promCustom: [] });
  });

  it('packTexts ne garde que les textes valides des instruments sous licence du plan', () => {
    const embedded = { a: { items: [1] }, z: { items: [2] } }; // instruments inconnus : ignorés
    expect(packTexts([{ id: 'a' }, { id: 'b' }], embedded)).toEqual({});
    expect(packTexts(null, embedded)).toEqual({});
  });

  it('cartes vides : pas de profil → pas de carte ; pas de résultats → pas de panneau', () => {
    expect(homeCardProm(null)).toBe('');
    expect(homeCardProm({})).toBe('');
    expect(clinicPanelProm(null)).toBe('');
    expect(clinicPanelProm({ prom: [] })).toBe('');
  });

  it('clinicPanelProm affiche le nom, le départ et le dernier score', () => {
    const html = clinicPanelProm({
      prom: [{ name: { fr: 'Test', en: 'Test' }, baseline: 10, last: 4, delta: -6, improvement: 1, series: [[1, 10]] }],
    });
    expect(html).toContain('prom-clin');
    expect(html).toContain('>10<');
    expect(html).toContain('>4<');
    expect(html).toContain('prom-delta pos');
  });

  it('importPromLicense refuse un fichier invalide', () => {
    expect(importPromLicense('pas du json').ok).toBe(false);
  });
});

/** Écran minimal : un seul élément par sélecteur, assez pour cliquer dans le questionnaire. */
function fakeRoot() {
  const els = new Map<string, { onclick?: () => void; dataset: Record<string, string>; focus: () => void }>();
  const one = (sel: string) => {
    if (!els.has(sel)) els.set(sel, { dataset: {}, focus: () => undefined });
    return els.get(sel)!;
  };
  const digits = Array.from({ length: 11 }, (_, v) => ({ dataset: { v: String(v) } }) as { onclick?: () => void });
  const root = {
    innerHTML: '',
    querySelector: (sel: string) => (sel === '#pr' ? null : one(sel)),
    querySelectorAll: (sel: string) => (sel === '[data-v]' ? digits : []),
  };
  return { root: root as unknown as HTMLElement, digits, next: () => one('[data-next]').onclick?.() };
}

describe('enregistrement d’une passation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    state.data = null;
  });

  it('double appui sur « Terminer » : une seule passation, et la réponse 0 est gardée', async () => {
    vi.stubGlobal('document', { addEventListener: () => undefined, removeEventListener: () => undefined });
    state.data = { profile: { role: 'patient' }, sessions: [], journal: [] } as never;
    const saved: { promLog?: { score: number }[] }[] = [];
    vi.spyOn(store, 'saveProfile').mockImplementation(async (p: unknown) => {
      saved.push(p as (typeof saved)[number]);
      await Promise.resolve();
    });
    vi.spyOn(store, 'loadData').mockImplementation(
      () => Promise.resolve({ profile: saved[saved.length - 1], sessions: [], journal: [] }) as never,
    );
    const f = fakeRoot();
    viewProm(f.root, 'sleep');
    f.digits[0]!.onclick!();
    f.next();
    f.next();
    await new Promise((r) => setTimeout(r, 20));
    expect(saved).toHaveLength(1);
    expect(saved[0]!.promLog!.map((l) => l.score)).toEqual([0]);
  });
});
