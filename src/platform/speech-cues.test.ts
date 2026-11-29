import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as Speech from './speech.ts';

// speech.ts lit `window` / `localStorage` à l'import : navigateur minimal simulé avant le chargement.
let S: typeof Speech;
beforeAll(async () => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
  vi.stubGlobal('document', { documentElement: {}, addEventListener: () => undefined });
  S = await import('./speech.ts');
});

describe('consigne de rejet en mode consignes essentielles', () => {
  it('« slow » reste tue en essentiel, mais est dite quand elle provoque un rejet', () => {
    expect(S.cueAllowed('slow', 'essential')).toBe(false);
    expect(S.cueAllowed('slow', 'essential', true)).toBe(true);
    expect(S.cueAllowed('good', 'essential', false)).toBe(false);
    expect(S.cueAllowed('slow', 'all')).toBe(true);
  });
});
