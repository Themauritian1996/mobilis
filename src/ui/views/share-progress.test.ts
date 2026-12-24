// Résumé et rapport partagés avec le clinicien : rapport conservé, échec annoncé, renvoi après une coupure.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AppState from '../app-state.ts';
import type * as ReportView from './report.ts';
import type * as Store from '../../services/db/store.ts';

const net = vi.hoisted(() => ({
  ok: true,
  progress: new Map<string, Record<string, unknown>>(),
  fire: (() => undefined) as (u: unknown) => void,
}));
vi.mock('../../services/auth/firebase/index.ts', () => ({
  createFirebaseLoader: () => Object.assign(async () => ({}), { loaded: () => true }),
  createFirebaseAuth: () => ({
    onChange: (cb: (u: unknown) => void) => void (net.fire = cb),
    start: async () => undefined,
  }),
}));
vi.mock('../../services/db/firebase/index.ts', () => ({
  createLegacyCloudRepo: () => ({
    readUser: async () => ({ user: null, sessions: [] }),
    mergeUser: async () => undefined,
    putSession: async () => undefined,
    putProgress: async (code: string, _uid: string, s: Record<string, unknown>) => {
      if (!net.ok) throw new Error('unavailable');
      net.progress.set(code, structuredClone(s));
    },
  }),
}));

const mem = new Map<string, string>();
let A: typeof AppState;
let V: typeof ReportView;
let S: typeof Store;
const ts = Date.now() - 1000;
const profile = {
  role: 'patient',
  pathology: 'pfps',
  rxCode: 'ABC234',
  shareProgress: true,
  reportLog: [{ ts, fields: { pain: 3 }, pdfName: 'a.pdf' }],
};
const report = (code = 'ABC234'): unknown => (net.progress.get(code)?.['report'] as { fields?: unknown })?.fields;

beforeEach(async () => {
  mem.clear();
  net.ok = true;
  net.progress.clear();
  vi.resetModules();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('document', { documentElement: {}, addEventListener: () => undefined });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  S = await import('../../services/db/store.ts');
  A = await import('../app-state.ts');
  V = await import('./report.ts');
  await S.initAuth(() => undefined);
  net.fire({ uid: 'u1', email: 'a@b.c', displayName: 'A' });
  A.state.data = await S.loadData();
  await A.updateProfile(profile);
});

describe('rapport envoyé au clinicien', () => {
  it('reste sur la fiche, tel quel, après les synchronisations suivantes', async () => {
    expect(await V.sendReport()).toBe(true);
    // Nouveau rapport rempli mais PAS envoyé : jamais transmis
    await A.updateProfile({ reportLog: [...profile.reportLog, { ts: ts + 500, fields: { pain: 9 } }] });
    await A.syncProgress();
    expect(report()).toEqual({ pain: 3 });
  });

  it('jamais envoyé : la synchronisation ne le transmet pas', async () => {
    await A.syncProgress();
    expect(net.progress.get('ABC234')).toBeDefined();
    expect(report()).toBeUndefined();
  });

  it('oublié si le partage est retiré, même redonné ensuite', async () => {
    await V.sendReport();
    await A.updateProfile({ shareProgress: false });
    await A.updateProfile({ shareProgress: true });
    await A.syncProgress();
    expect(report()).toBeUndefined();
  });

  it('oublié si le programme change : jamais envoyé à un autre clinicien, ni au retour', async () => {
    await V.sendReport();
    await A.updateProfile({ rxCode: 'XYZ789' });
    await A.syncProgress();
    expect(net.progress.has('XYZ789')).toBe(true);
    expect(report('XYZ789')).toBeUndefined();
    await A.updateProfile({ rxCode: 'ABC234' });
    await A.syncProgress();
    expect(report()).toBeUndefined();
  });

  it('échec ou hors ligne : signalé comme non envoyé, puis nouvel essai possible', async () => {
    net.ok = false;
    expect(await V.sendReport()).toBe(false);
    vi.stubGlobal('navigator', { onLine: false });
    expect(await V.sendReport()).toBe(false);
    net.ok = true;
    vi.stubGlobal('navigator', { onLine: true });
    expect(report()).toBeUndefined();
    expect(await V.sendReport()).toBe(true);
    expect(report()).toEqual({ pain: 3 });
  });
});

describe('résumé resté sur l’appareil', () => {
  it('renvoyé à la prochaine ouverture en ligne, une seule fois', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await A.syncProgress();
    await A.resendProgress();
    expect(net.progress.size).toBe(0);
    vi.stubGlobal('navigator', { onLine: true });
    await A.resendProgress();
    expect(net.progress.has('ABC234')).toBe(true);
    net.progress.clear();
    await A.resendProgress();
    expect(net.progress.size).toBe(0);
  });

  it('partage retiré entre-temps : rien n’est envoyé', async () => {
    net.ok = false;
    await A.syncProgress();
    net.ok = true;
    await A.updateProfile({ shareProgress: false });
    await A.resendProgress();
    expect(net.progress.size).toBe(0);
    expect(S.progressPending()).toBe(false);
  });
});
