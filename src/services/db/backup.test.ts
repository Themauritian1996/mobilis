import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Backup from './backup.ts';
import type * as Store from './store.ts';
import type { AccountRecords } from './records-account.ts';
import type { RecordsKv } from './local/records-kv.ts';

const h = vi.hoisted(() => ({ records: null as unknown }));
vi.mock('./records-install.ts', () => ({ accountRecords: () => h.records }));

const mem = new Map<string, string>();
let S: typeof Store;
let B: typeof Backup;
let kv: RecordsKv;
let who: { uid: string; local?: boolean };
const rec = (): AccountRecords => h.records as AccountRecords;
const T0 = '2026-11-01T10:00:00.000Z';
const T1 = '2026-11-02T10:00:00.000Z';
const doc = (id: string, o: Record<string, unknown> = {}): never =>
  ({ schemaVersion: 1, id, createdAt: T0, updatedAt: T0, ...o }) as never;

/** Appareil neuf (stockage vide), sans compte (`local`) ou connecté à `uid`. */
async function device(uid = 'local'): Promise<void> {
  mem.clear();
  who = uid === 'local' ? { uid, local: true } : { uid };
  vi.resetModules();
  const { createMemoryRecordsKv } = await import('./local/records-kv.ts');
  const { createAccountRecords } = await import('./records-account.ts');
  S = await import('./store.ts');
  B = await import('./backup.ts');
  kv = createMemoryRecordsKv();
  h.records = createAccountRecords({
    kv,
    currentUser: () => who,
    onUserChange: () => undefined,
    remoteFor: () => null,
    shareTarget: async () => null,
    enabled: () => true,
    autoSyncMs: null,
  });
  S.signInLocal(() => undefined);
  await S.loadData();
}
const replace = { replaceProfile: true };

beforeEach(async () => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  vi.stubGlobal('document', { documentElement: { lang: 'fr' } });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await device();
  await S.saveProfile({ role: 'clinician', name: 'Dre X' });
});

/** Clinicien sans compte : un patient, une évaluation, sa propre fiche et une étude. */
async function clinicFile(): Promise<string> {
  mem.set('mobilis.flags', JSON.stringify({ gait: true }));
  await rec().db.set('patients', 'p1', doc('p1', { displayName: 'Jean' }));
  await rec().db.set('patients', 'local', doc('local', { displayName: 'Moi' }));
  await rec().db.set('assessments', 'a1', doc('a1', { patientId: 'p1', kind: 'gait', metrics: [], findings: [] }));
  await rec().db.set('assessments', 'a2', doc('a2', { patientId: 'local', kind: 'gait', metrics: [], findings: [] }));
  await rec().db.set('studies', 's1', doc('s1', { name: 'E', patientIds: ['p1', 'local'] }));
  return B.exportBackup();
}

describe('sauvegarde : dossiers cliniques', () => {
  it('clinicien sans compte, appareil réinstallé : dossiers retrouvés et module réactivé', async () => {
    const file = await clinicFile();
    await device();
    const r = await B.importBackup(file, replace);
    expect(r).toMatchObject({ profile: true, records: { restored: 5, kept: 0, skipped: 0 } });
    expect(await rec().db.get('patients', 'p1')).toMatchObject({ displayName: 'Jean', ownerUid: 'local' });
    expect(await rec().db.get('assessments', 'a1')).toMatchObject({ patientId: 'p1', updatedAt: T0 });
    expect(JSON.parse(mem.get('mobilis.flags')!)).toEqual({ gait: true });
    expect((await kv.entries('mobilis.v2.local.')).length).toBe(5); // enregistrés, pas seulement en mémoire
  });

  it('jamais un document existant aussi récent ou plus récent ; un plus ancien est mis à jour', async () => {
    const file = await clinicFile();
    await device();
    await rec().db.set('patients', 'p1', doc('p1', { displayName: 'Récent', updatedAt: T1 }));
    await rec().db.set('studies', 's1', doc('s1', { name: 'Vieux', updatedAt: '2026-10-01T00:00:00.000Z' }));
    expect((await B.importBackup(file)).records).toEqual({ restored: 4, kept: 1, skipped: 0 });
    expect(await rec().db.get('patients', 'p1')).toMatchObject({ displayName: 'Récent' });
    expect(await rec().db.get('studies', 's1')).toMatchObject({ name: 'E' });
    expect((await B.importBackup(file)).records).toEqual({ restored: 0, kept: 5, skipped: 0 });
  });

  it('appareil sans compte → compte en ligne : réattribués, la fiche personnelle suit', async () => {
    const file = await clinicFile();
    await device('u1');
    expect((await B.importBackup(file, replace)).records.restored).toBe(5);
    expect(await rec().db.get('patients', 'u1')).toMatchObject({ displayName: 'Moi', ownerUid: 'u1' });
    expect(await rec().db.get('assessments', 'a2')).toMatchObject({ patientId: 'u1', ownerUid: 'u1' });
    expect(await rec().db.get('studies', 's1')).toMatchObject({ patientIds: ['p1', 'u1'] });
  });

  it('dossiers d’un autre compte en ligne : ignorés et comptés', async () => {
    await device('u1');
    await rec().db.set('patients', 'p1', doc('p1'));
    const file = await B.exportBackup();
    for (const other of ['u2', 'local']) {
      await device(other);
      expect((await B.importBackup(file, replace)).records).toEqual({ restored: 0, kept: 0, skipped: 1 });
      expect(await rec().db.query('patients')).toEqual([]);
    }
    await device('u1');
    expect((await B.importBackup(file, replace)).records.restored).toBe(1);
  });

  it('éléments abîmés ou d’un autre propriétaire : ignorés, le reste est restauré', async () => {
    const f = JSON.parse(await clinicFile());
    f.records.docs.push(
      null,
      { col: 'inconnue', doc: { id: 'x' } },
      { col: 'plans', doc: {} },
      { col: 'patients', doc: { ...f.records.docs[0].doc, id: 'z', ownerUid: 'uX' } },
    );
    await device();
    expect((await B.importBackup(JSON.stringify(f), replace)).records).toEqual({ restored: 5, kept: 0, skipped: 4 });
  });

  it('stockage plein : non compté comme restauré, et pas affiché comme s’il l’était', async () => {
    const file = await clinicFile();
    await device();
    kv.set = async () => {
      throw new Error('plein');
    };
    expect((await B.importBackup(file, replace)).records).toEqual({ restored: 0, kept: 0, skipped: 5 });
    expect(await rec().db.query('patients')).toEqual([]);
  });

  it('fichiers d’avant (sans dossiers) : toujours lisibles', async () => {
    const old = S.exportData();
    await device();
    expect(await B.importBackup(old, replace)).toMatchObject({
      profile: true,
      records: { restored: 0, kept: 0, skipped: 0 },
    });
  });
});

describe('sauvegarde : programmes du clinicien sans compte', () => {
  it('restaurés avec un lien valide ; jamais la clé IA', async () => {
    const ai = { mode: 'key', key: 'SECRETKEY' };
    await S.saveRx({ clinician: 'Dre X', phase: 1, ids: ['squat'], label: 'Genou', ai });
    const file = await B.exportBackup();
    expect(file).not.toContain('SECRETKEY');
    const packedBefore = (await S.listMyRx())[0]!['packed'] as string;
    expect(file).not.toContain(packedBefore);
    await device();
    await B.importBackup(file, replace);
    const [rx] = await S.listMyRx();
    expect(rx).toMatchObject({ label: 'Genou', ids: ['squat'] });
    expect((await S.lookupRx(rx!['packed'] as string)) as object).toMatchObject({ rx: { label: 'Genou' } });
  });
});
