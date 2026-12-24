// Résumé et rapport partagés avec le clinicien : rapport conservé, échec annoncé, renvoi après une coupure.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AppState from '../app-state.ts';
import type * as ReportView from './report.ts';
import type * as Store from '../../services/db/store.ts';

const net = vi.hoisted(() => ({
  ok: true,
  users: new Map<string, Record<string, unknown>>(),
  /** Retient un envoi du suivi jusqu'à ce qu'on l'ouvre (course avec un retrait). */
  hold: null as Promise<void> | null,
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
    readUser: async (uid: string) => ({ user: structuredClone(net.users.get(uid) ?? null), sessions: [] }),
    readUserDoc: async (uid: string) => {
      if (!net.ok) throw new Error('unavailable');
      return structuredClone(net.users.get(uid) ?? null);
    },
    mergeUser: async (uid: string, p: Record<string, unknown>) => {
      if (!net.ok) throw new Error('unavailable');
      const now = Date.now();
      net.users.set(uid, structuredClone({ ...net.users.get(uid), ...p, updated: now, stampedAt: now }));
    },
    putSession: async () => undefined,
    putProgress: async (code: string, _uid: string, s: Record<string, unknown>) => {
      if (!net.ok) throw new Error('unavailable');
      await net.hold;
      net.progress.set(code, structuredClone(s));
    },
    removeShared: async (code: string) => {
      if (!net.ok) throw new Error('unavailable');
      net.progress.delete(code);
      return 1;
    },
    deleteAccount: async (uid: string, codes: string[]) => {
      for (const c of codes) net.progress.delete(c);
      net.users.delete(uid);
      return codes.length;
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
  net.users.clear();
  net.hold = null;
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('document', { documentElement: {}, addEventListener: () => undefined });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubGlobal('sessionStorage', { removeItem: () => undefined });
  await open();
  await A.updateProfile(profile);
});

/** Ouvre (ou rouvre) l'app sur cet appareil, connectée à `u1`. */
async function open(): Promise<void> {
  vi.resetModules();
  S = await import('../../services/db/store.ts');
  A = await import('../app-state.ts');
  V = await import('./report.ts');
  await S.initAuth(() => undefined);
  net.fire({ uid: 'u1', email: 'a@b.c', displayName: 'A' });
  A.state.data = await S.loadData();
}
const settled = (): Promise<void> => new Promise((r) => setTimeout(r, 5));
const codes = (): string[] => [...net.progress.keys()];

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

describe('partage retiré : la fiche du clinicien est supprimée', () => {
  it('partage coupé, programme changé ou retiré', async () => {
    await A.syncProgress();
    expect(codes()).toEqual(['ABC234']);
    await A.updateProfile({ shareProgress: false });
    expect(codes()).toEqual([]);

    await A.updateProfile({ shareProgress: true });
    await A.syncProgress();
    await A.updateProfile({ rxCode: 'XYZ789' });
    await A.syncProgress();
    expect(codes()).toEqual(['XYZ789']);
    await A.updateProfile({ rxCode: null });
    expect(codes()).toEqual([]);
  });

  it('rapport envoyé sans partage automatique, puis programme importé sans partage : supprimé aussi', async () => {
    await A.updateProfile({ shareProgress: false });
    await V.sendReport();
    expect(codes()).toEqual(['ABC234']);
    await S.saveProfile({ ...profile, shareProgress: false, reportShared: null });
    expect(codes()).toEqual([]);
  });

  it('un autre réglage ne retire rien', async () => {
    await A.syncProgress();
    await A.updateProfile({ days: [1, 2] });
    expect(codes()).toEqual(['ABC234']);
  });

  it('hors ligne : retrait rejoué à la prochaine ouverture', async () => {
    await A.syncProgress();
    net.ok = false;
    vi.stubGlobal('navigator', { onLine: false });
    await A.updateProfile({ shareProgress: false });
    expect(codes()).toEqual(['ABC234']);
    net.ok = true;
    vi.stubGlobal('navigator', { onLine: true });
    await open();
    await settled();
    expect(codes()).toEqual([]);
    await A.syncProgress();
    await A.resendProgress();
    expect(codes()).toEqual([]);
  });

  it('retiré pendant un envoi : la fiche n’est pas recréée, le rapport pas mémorisé', async () => {
    let release = (): void => undefined;
    net.hold = new Promise((r) => (release = r));
    const sending = V.sendReport();
    await settled();
    await A.updateProfile({ shareProgress: false });
    release();
    expect(await sending).toBe(false);
    await settled();
    expect(codes()).toEqual([]);
    expect(A.profile()!['reportShared'] ?? null).toBeNull();
  });

  it('coupé ou programme changé sur un autre appareil : celui resté ouvert n’envoie plus rien', async () => {
    const old = net.users.get('u1')!;
    const at = Date.now() + 1000;
    const cut = { ...(old['profile'] as object), shareProgress: false, shareAt: at };
    net.users.set('u1', { ...old, profile: cut, consent: { share: false, at } });
    await A.syncProgress();
    expect(codes()).toEqual([]);
    expect(A.profile()!['shareProgress']).toBe(false);

    await A.updateProfile({ shareProgress: true });
    const moved = net.users.get('u1')!;
    net.users.set('u1', { ...moved, profile: { ...(moved['profile'] as object), rxCode: 'XYZ789' } });
    await A.syncProgress();
    expect(codes()).toEqual([]);
  });

  it('partage redonné avant la fin du retrait : la nouvelle fiche reste', async () => {
    await A.syncProgress();
    net.ok = false;
    await A.updateProfile({ shareProgress: false });
    net.ok = true;
    await A.updateProfile({ shareProgress: true });
    await A.syncProgress();
    await settled();
    expect(codes()).toEqual(['ABC234']);
    await open();
    await settled();
    expect(codes()).toEqual(['ABC234']);
  });

  it('« Supprimer mes données » vide tous les programmes déjà partagés, même depuis un autre appareil', async () => {
    await A.syncProgress();
    await A.updateProfile({ rxCode: 'XYZ789' });
    await A.syncProgress();
    net.progress.set('ABC234', {}); // suppression précédente restée sans effet
    mem.clear();
    await open();
    await S.deleteCloudData();
    expect(codes()).toEqual([]);
  });
});
