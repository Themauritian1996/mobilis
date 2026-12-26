import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Store from './store.ts';
import type { StoredSession } from './local/stored.ts';

type Doc = Record<string, unknown>;
type FbUser = { uid: string; email: string; displayName: string } | null;

/** Nuage simulé : `mode` = réseau normal, en panne (jamais de réponse, comme Firestore hors ligne) ou en erreur. */
const net = vi.hoisted(() => ({
  mode: 'ok' as 'ok' | 'hang' | 'fail',
  users: new Map<string, Record<string, unknown>>(),
  sessions: new Map<string, Map<string, Record<string, unknown>>>(),
  fire: (() => undefined) as (u: unknown) => void,
  gate: null as Promise<void> | null,
}));
vi.mock('../auth/firebase/index.ts', () => ({
  createFirebaseLoader: () => Object.assign(async () => ({}), { loaded: () => true }),
  createFirebaseAuth: () => ({
    onChange: (cb: (u: unknown) => void) => void (net.fire = cb),
    start: async () => undefined,
    signOut: async () => undefined,
  }),
}));
vi.mock('./firebase/index.ts', () => ({
  createLegacyCloudRepo: () => {
    const write = async (fn: () => void): Promise<void> => {
      if (net.mode === 'hang') return new Promise(() => undefined);
      if (net.mode === 'fail') throw new Error('unavailable');
      fn();
    };
    const of = (uid: string): Map<string, Doc> => net.sessions.get(uid) ?? net.sessions.set(uid, new Map()).get(uid)!;
    return {
      readUser: async (uid: string) => {
        const r = structuredClone({ user: net.users.get(uid) ?? null, sessions: [...of(uid).values()] });
        await net.gate;
        return r;
      },
      readUserDoc: async (uid: string) => {
        if (net.mode === 'hang') return new Promise(() => undefined);
        if (net.mode === 'fail') throw new Error('unavailable');
        return structuredClone(net.users.get(uid) ?? null);
      },
      removeShared: () => write(() => undefined),
      mergeUser: (uid: string, p: Doc) =>
        write(() => {
          const now = Date.now();
          net.users.set(uid, structuredClone({ ...net.users.get(uid), ...p, updated: now, stampedAt: now }));
        }),
      putSession: (uid: string, s: Doc & { id: string }) => write(() => void of(uid).set(s.id, structuredClone(s))),
      removeSession: (uid: string, id: string) => write(() => void of(uid).delete(id)),
    };
  },
}));

const mem = new Map<string, string>();
const user = (uid: string): FbUser => ({ uid, email: uid + '@x.y', displayName: uid });
const ses = (id: string, date = 1000): StoredSession => ({ id, date, items: [{ id: 'squat', pain: 2, sets: [] }] });
let S: typeof Store;

/** Redémarre l'app (mémoire vide, stockage de l'appareil conservé) et connecte `uid`. */
async function start(uid: string): Promise<Awaited<ReturnType<typeof Store.loadData>>> {
  vi.resetModules();
  S = await import('./store.ts');
  await S.initAuth(() => undefined);
  net.fire(user(uid));
  return S.loadData();
}
const settled = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

beforeEach(() => {
  mem.clear();
  net.mode = 'ok';
  net.gate = null;
  net.users.clear();
  net.sessions.clear();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  vi.stubGlobal('sessionStorage', { removeItem: () => undefined });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('store : hors ligne puis en ligne', () => {
  it('séance, niveau et journal saisis hors ligne : ni écran bloqué, ni perte au redémarrage, puis envoyés', async () => {
    await start('u1');
    await S.saveProfile({ role: 'patient', pathology: 'oa_knee', levels: { squat: 2 } });
    await S.saveSession(ses('s1'));
    net.mode = 'hang';
    vi.stubGlobal('navigator', { onLine: false });
    await S.saveSession(ses('s2', 2000));
    await S.saveProfile({ role: 'patient', pathology: 'oa_knee', levels: { squat: 3 } });
    await S.saveJournal({ day: '2026-01-02', pain: 4 });
    net.mode = 'ok';
    vi.stubGlobal('navigator', { onLine: true });
    const d = await start('u1');
    expect(d.sessions.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(d.profile!.levels).toEqual({ squat: 3 });
    expect(d.journal).toEqual([{ day: '2026-01-02', pain: 4 }]);
    await settled();
    expect([...net.sessions.get('u1')!.keys()]).toEqual(['s1', 's2']);
    expect(net.users.get('u1')).toMatchObject({ profile: { levels: { squat: 3 } }, journal: [{ day: '2026-01-02' }] });
    expect([...mem.keys()].filter((k) => k.startsWith('mobilis.pending'))).toEqual([]);
  });

  it('réseau annoncé mais muet : l’enregistrement rend la main', async () => {
    await start('u1');
    net.mode = 'hang';
    vi.useFakeTimers();
    try {
      const done = vi.fn();
      void S.saveSession(ses('s1')).then(done);
      await vi.advanceTimersByTimeAsync(3500);
      expect(done).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('séance supprimée hors ligne : elle ne revient pas', async () => {
    await start('u1');
    await S.saveSession(ses('s1'));
    await S.saveSession(ses('s2', 2000));
    net.mode = 'fail';
    await S.deleteSession('s1');
    net.mode = 'ok';
    expect((await start('u1')).sessions.map((s) => s.id)).toEqual(['s2']);
    await settled();
    expect([...net.sessions.get('u1')!.keys()]).toEqual(['s2']);
  });

  it('séance faite hors ligne avec la 2.0 (sans repère d’envoi) : gardée et envoyée à la première ouverture', async () => {
    net.sessions.set('u1', new Map([['a', ses('a', 1) as unknown as Doc]]));
    mem.set(
      'mobilis.data.u1',
      JSON.stringify({ profile: { name: 'x' }, sessions: [ses('a', 1), ses('b', 2)], journal: [] }),
    );
    const d = await start('u1');
    expect(d.sessions.map((s) => s.id)).toEqual(['a', 'b']);
    await settled();
    expect(net.sessions.get('u1')?.has('b')).toBe(true);
  });

  it('profil modifié plus tard sur un autre appareil : il prime, les mesures des deux sont gardées', async () => {
    await start('u1');
    await S.saveProfile({ role: 'patient', phase: 1, romLog: [] });
    net.mode = 'fail';
    await S.saveProfile({ role: 'patient', phase: 1, romLog: [{ ts: 1, test: 'a', deg: 10 }] });
    net.mode = 'ok';
    net.users.set('u1', {
      updated: Date.now() + 60_000,
      profile: { role: 'patient', phase: 2, romLog: [{ ts: 2, test: 'a', deg: 20 }] },
    });
    const d = await start('u1');
    expect(d.profile!.phase).toBe(2);
    expect((d.profile!['romLog'] as { ts: number }[]).map((r) => r.ts)).toEqual([1, 2]);
  });

  it('séance supprimée sur un autre appareil : la copie locale déjà envoyée ne la ressuscite pas', async () => {
    await start('u1');
    await S.saveSession(ses('s1'));
    await S.saveSession(ses('s2', 2000));
    net.sessions.get('u1')!.delete('s1');
    expect((await start('u1')).sessions.map((s) => s.id)).toEqual(['s2']);
  });
});

describe('store : supprimé depuis un autre appareil', () => {
  const copy20 = { profile: { role: 'patient', name: 'x' }, sessions: [ses('a', 1), ses('b', 2)], journal: [] };

  it('compte supprimé ailleurs, copie laissée par la 2.0 : rien n’est renvoyé', async () => {
    mem.set('mobilis.data.u1', JSON.stringify(copy20));
    for (let i = 0; i < 2; i++) {
      await start('u1');
      await settled();
      expect(net.users.size).toBe(0);
      expect(net.sessions.get('u1')!.size).toBe(0);
    }
  });

  it('rien en ligne mais séances de la 2.0 ici : jamais effacées quand le compte resert', async () => {
    mem.set('mobilis.data.u1', JSON.stringify(copy20));
    await start('u1');
    await S.saveSession(ses('c', 3));
    await S.saveProfile({ role: 'patient', name: 'x', days: [1] });
    await settled();
    const d = await start('u1');
    await settled();
    expect(d.sessions.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect([...net.sessions.get('u1')!.keys()].sort()).toEqual(['a', 'b', 'c']);
  });

  it('compte supprimé ailleurs, modifications en attente ici : abandonnées, même app restée ouverte', async () => {
    await start('u1');
    await S.saveProfile({ role: 'patient' });
    net.mode = 'fail';
    await S.saveSession(ses('a'));
    await S.saveProfile({ role: 'patient', days: [1] });
    net.mode = 'ok';
    net.users.clear();
    await start('u1');
    await settled();
    expect(net.users.size).toBe(0);
    expect(net.sessions.get('u1')!.size).toBe(0);
    // Resté ouvert
    await S.saveProfile({ role: 'patient' });
    expect(net.users.size).toBe(1); // choix explicite ici après la suppression : le compte resert
    net.users.clear();
    await S.saveProfile({ role: 'patient', days: [2] });
    expect(net.users.size).toBe(0);
  });

  it('nouveau compte jamais envoyé (hors ligne) : gardé et envoyé', async () => {
    net.gate = Promise.reject(new Error('unavailable'));
    net.gate.catch(() => undefined);
    net.mode = 'fail';
    await start('u1');
    await S.saveProfile({ role: 'patient', name: 'Neuf' });
    await S.saveSession(ses('a'));
    net.gate = null;
    net.mode = 'ok';
    await start('u1');
    await settled();
    expect(net.users.get('u1')).toMatchObject({ profile: { name: 'Neuf' } });
    expect(net.sessions.get('u1')!.has('a')).toBe(true);
  });

  it('dernière séance supprimée ailleurs : elle disparaît ici ; une séance pas encore envoyée reste', async () => {
    await start('u1');
    await S.saveProfile({ role: 'patient' });
    await S.saveSession(ses('a'));
    net.sessions.get('u1')!.clear();
    expect((await start('u1')).sessions).toEqual([]);
    net.mode = 'fail';
    await S.saveSession(ses('b'));
    net.mode = 'ok';
    expect((await start('u1')).sessions.map((s) => s.id)).toEqual(['b']);
  });

  it('séances jamais envoyées par la 2.0, aucune en ligne : gardées', async () => {
    net.users.set('u1', { profile: { role: 'patient' }, updated: 1 });
    mem.set('mobilis.data.u1', JSON.stringify(copy20));
    expect((await start('u1')).sessions.map((s) => s.id)).toEqual(['a', 'b']);
    await settled();
    expect(net.sessions.get('u1')!.size).toBe(2);
  });
});

describe('store : deux appareils', () => {
  /** Change d'appareil : chacun garde son propre stockage. */
  const disks = new Map<string, [string, string][]>();
  let here = 'A';
  async function on(id: string): Promise<Awaited<ReturnType<typeof Store.loadData>>> {
    disks.set(here, [...mem]);
    mem.clear();
    for (const [k, v] of disks.get(id) ?? []) mem.set(k, v);
    here = id;
    const d = await start('u1');
    await settled();
    return d;
  }
  const base = { role: 'patient', rxCode: 'ABC234', shareProgress: true, levels: { squat: 2 } };
  beforeEach(async () => {
    disks.clear();
    here = 'A';
    await start('u1');
    await S.saveProfile(base);
  });

  it('hors ligne, A coupe le partage et baisse un niveau ; B note seulement sa douleur : les choix de A restent', async () => {
    await on('B');
    await on('A');
    net.mode = 'fail';
    await S.saveProfile({ ...S.cachedProfile(), shareProgress: false, levels: { squat: 1 } });
    await new Promise((r) => setTimeout(r, 5));
    net.mode = 'ok';
    await on('B');
    await S.saveJournal({ day: '2026-01-02', pain: 4 });
    const d = await on('A');
    expect(d.profile).toMatchObject({ shareProgress: false, levels: { squat: 1 } });
    expect(d.journal).toHaveLength(1);
    expect(net.users.get('u1')).toMatchObject({ profile: { shareProgress: false, levels: { squat: 1 } } });
  });

  it.each(['resté ouvert', 'hors ligne'])(
    'partage refusé au programme 1 puis accepté au programme 2 sur B ; A %s : jamais accepté pour le programme 1',
    async (how) => {
      await S.saveProfile({ ...S.cachedProfile(), shareProgress: false });
      const stale = S;
      if (how === 'hors ligne') {
        net.mode = 'fail';
        await S.saveProfile({ ...S.cachedProfile(), days: [1] });
        net.mode = 'ok';
      }
      await on('B');
      await S.saveProfile({ ...S.cachedProfile(), rxCode: 'XYZ789', shareProgress: true });
      expect(net.users.get('u1')).toMatchObject({ profile: { rxCode: 'XYZ789', shareProgress: true } });
      if (how === 'hors ligne') await on('A');
      else await stale.saveProfile({ ...stale.cachedProfile(), days: [1] });
      for (const p of [net.users.get('u1')!['profile'], (how === 'hors ligne' ? S : stale).cachedProfile()] as Doc[])
        if (p['rxCode'] === 'ABC234') expect(p['shareProgress']).toBe(false);
        else expect(p).toMatchObject({ rxCode: 'XYZ789', shareProgress: true });
    },
  );

  it('A resté ouvert avec un ancien profil : son enregistrement ne rétablit pas le partage coupé sur B', async () => {
    const stale = S;
    await on('B');
    await S.saveProfile({ ...S.cachedProfile(), shareProgress: false });
    await stale.saveProfile({ ...stale.cachedProfile(), days: [1] });
    expect(net.users.get('u1')).toMatchObject({ profile: { shareProgress: false, days: [1] } });
    expect(stale.cachedProfile()!['shareProgress']).toBe(false);
  });

  it('appareil resté en 2.0 qui réécrit l’ancien profil : le partage coupé le reste, partout', async () => {
    const old = structuredClone(net.users.get('u1')!['profile']);
    await S.saveProfile({ ...S.cachedProfile(), shareProgress: false });
    net.users.set('u1', { ...net.users.get('u1'), profile: old, updated: Date.now() + 1000 }); // écriture 2.0
    expect((await on('C')).profile!['shareProgress']).toBe(false);
    expect(net.users.get('u1')).toMatchObject({ profile: { shareProgress: false } });
  });

  it('choix de partage illisible en ligne : le profil n’est pas envoyé, il reste en attente', async () => {
    net.mode = 'fail';
    await S.saveProfile({ ...S.cachedProfile(), days: [2] });
    net.mode = 'ok';
    expect(net.users.get('u1')!['profile']).not.toHaveProperty('days');
    expect((await on('A')).profile!.days).toEqual([2]);
    expect(net.users.get('u1')).toMatchObject({ profile: { days: [2] } });
  });
});

describe('store : changement de compte', () => {
  it('les abonnés ne voient jamais le profil du compte précédent', async () => {
    await start('u1');
    await S.saveProfile({ role: 'patient', rxCode: 'ABC234', shareProgress: true });
    const seen: unknown[] = [];
    S.onUserChange(() => seen.push(S.cachedProfile()));
    net.fire(user('u2'));
    expect(seen).toEqual([null]);
  });

  it('compte changé pendant la lecture : les données ne se mélangent pas', async () => {
    net.sessions.set('u1', new Map([['a', ses('a') as unknown as Doc]]));
    net.sessions.set('u2', new Map([['b', ses('b') as unknown as Doc]]));
    await start('u2');
    let open = (): void => undefined;
    net.gate = new Promise((r) => (open = r));
    net.fire(user('u1'));
    const slow = S.loadData();
    net.fire(user('u2'));
    const mine = S.loadData();
    open();
    expect((await mine).sessions.map((s) => s.id)).toEqual(['b']);
    expect((await slow).sessions.map((s) => s.id)).toEqual(['b']);
    expect(JSON.parse(mem.get('mobilis.data.u2')!).sessions.map((s: StoredSession) => s.id)).toEqual(['b']);
  });

  it('enregistrer avant la fin du chargement n’efface pas les données de l’appareil', async () => {
    mem.set('mobilis.data.u1', JSON.stringify({ profile: { role: 'patient' }, sessions: [ses('s1')], journal: [] }));
    vi.resetModules();
    S = await import('./store.ts');
    await S.initAuth(() => undefined);
    net.fire(user('u1'));
    await S.saveSession(ses('s2', 2000));
    expect((await S.loadData()).sessions.map((s) => s.id)).toEqual(['s1', 's2']);
  });
});

describe('sauvegarde et restauration', () => {
  it('les réglages d’affichage et de voix suivent ; jamais la clé IA ni les consentements', async () => {
    await start('u1');
    await S.saveProfile({ role: 'patient', pathology: 'oa_knee' });
    S.saveSettings({ textSize: 130, countPartial: false, weekStart: 1, geminiKey: 'SECRET', imageConsent: true });
    const file = S.exportData();
    expect(file).not.toContain('SECRET');
    expect(file).not.toContain('imageConsent');
    mem.clear();
    net.users.clear();
    await start('u2');
    await S.importData(file, { replaceProfile: true, otherAccount: true });
    expect(S.settings()).toMatchObject({ textSize: 130, countPartial: false, weekStart: 1, geminiKey: '' });
    // Fichier abîmé ou fusion dans un profil existant : réglages actuels gardés
    await S.importData(file.replace('130', '"x"'), { replaceProfile: true, otherAccount: true });
    S.saveSettings({ textSize: 100 });
    await S.importData(file, { otherAccount: true });
    expect(S.settings().textSize).toBe(100);
  });

  const shared = { role: 'patient', pathology: 'oa_knee', rxCode: 'ABC234', shareProgress: true };
  const withReport = { ...shared, reportShared: { code: 'ABC234', part: {} } };

  it('sauvegarde d’un autre compte : refusée sans accord, rien n’est modifié ni envoyé', async () => {
    await start('u1');
    await S.saveProfile(withReport);
    await S.saveSession(ses('s1'));
    const file = S.exportData();
    await start('u2');
    await S.saveProfile({ role: 'patient', name: 'Autre' });
    expect(S.backupOrigin(file)).toEqual({ same: false, from: 'u1@x.y' });
    await expect(S.importData(file)).rejects.toMatchObject({ code: S.OTHER_ACCOUNT });
    expect((await S.loadData()).sessions).toEqual([]);
    expect(net.sessions.get('u2')!.size).toBe(0);
  });

  it('acceptée : partage coupé et rapport oublié, dans un compte neuf comme dans un compte qui partageait', async () => {
    await start('u1');
    await S.saveProfile(withReport);
    const file = S.exportData();
    for (const mine of [null, { ...withReport, rxCode: 'XYZ789' }]) {
      net.users.delete('u2');
      mem.clear();
      await start('u2');
      if (mine) await S.saveProfile(mine);
      await S.importData(file, { replaceProfile: !mine, otherAccount: true });
      expect(net.users.get('u2')).toMatchObject({ profile: { shareProgress: false, reportShared: null } });
      expect((await start('u2')).profile!['shareProgress']).toBe(false);
    }
  });

  it('même compte : aucun accord demandé ; le consentement du compte reste, jamais celui du fichier', async () => {
    await start('u1');
    await S.saveProfile(withReport);
    const file = S.exportData();
    await S.importData(file);
    expect(S.cachedProfile()).toMatchObject({ shareProgress: true, reportShared: { code: 'ABC234' } });
    await S.saveProfile({ ...S.cachedProfile(), shareProgress: false, reportShared: null });
    await S.importData(file, { replaceProfile: true });
    expect(S.cachedProfile()).toMatchObject({ shareProgress: false, reportShared: null });
  });

  it('origine : appareil sans compte → compte en ligne demande l’accord ; anciens fichiers reconnus au courriel', async () => {
    await start('u1');
    const f = (o: object): string => JSON.stringify({ app: 'mobilis-backup', sessions: [], ...o });
    expect(S.backupOrigin(f({ user: 'local', uid: 'local' }))).toEqual({ same: false, from: null });
    expect(S.backupOrigin(f({ user: 'U1@x.y' })).same).toBe(true);
    expect(S.backupOrigin(f({ user: 'u2@x.y' })).same).toBe(false);
    expect(S.backupOrigin(f({})).same).toBe(false);
    expect(S.backupOrigin(f({ user: 'local' }), null).same).toBe(true);
    expect(S.backupOrigin(f({ user: 'u1@x.y' }), null).same).toBe(false);
  });
});
