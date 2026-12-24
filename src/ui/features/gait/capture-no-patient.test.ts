import { describe, expect, it, vi } from 'vitest';

const go = vi.fn();
vi.mock('../../app-state.ts', () => ({ go, profile: () => ({ role: 'clinician' }) }));
vi.mock('./ui.ts', () => ({ ensureCss: () => undefined, spinner: () => 'spinner', t: (k: string) => k }));
vi.mock('./camera.ts', () => ({ openCaptureOverlay: () => undefined }));

describe('#/marche sans patient', () => {
  it('renvoie au choix du patient au lieu de rester sur « Chargement… »', async () => {
    const { renderCapture } = await import('./capture.ts');
    const root = { innerHTML: '' };
    await renderCapture({ root } as never);
    expect(go).toHaveBeenCalledWith('#/patients');
    expect(root.innerHTML).toBe('');
  });
});
