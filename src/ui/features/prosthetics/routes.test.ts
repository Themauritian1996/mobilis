import { describe, expect, it, vi } from 'vitest';

vi.mock('./patient-view.ts', () => ({ viewProsthesisPatient: () => undefined }));
vi.mock('./report-view.ts', () => ({
  viewProsthesisChecklist: () => undefined,
  viewProsthesisReport: () => undefined,
}));
const items: { id: string; labelKey: string; label?: () => string }[] = [];
vi.mock('../registry.ts', () => ({ registerRoute: () => undefined, registerNav: (n: never) => items.push(n) }));

describe('entrée de menu « prothèse »', () => {
  it('a un libellé traduit, jamais la clé brute', async () => {
    await import('./routes.ts');
    expect(items[0]?.label?.()).toMatch(/^(Prothèse|Prosthesis)$/);
  });
});
