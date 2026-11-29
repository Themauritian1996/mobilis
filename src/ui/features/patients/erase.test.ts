import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createMemoryRecordsKv } from '../../../services/db/local/records-kv.ts';
import type * as Settings from './settings.ts';

let S: typeof Settings;
beforeAll(async () => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', { documentElement: {}, addEventListener: () => undefined });
  S = await import('./settings.ts');
});

const memStorage = (seed: Record<string, string>) => {
  const m = new Map(Object.entries(seed));
  return {
    m,
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => void m.delete(k),
  };
};

describe('suppression Loi 25 des dossiers v2 (audit #11, #24)', () => {
  it('échec en ligne hors réseau : signalé (ERASE_ONLINE_FAILED), rien d’effacé sur l’appareil', async () => {
    const kv = createMemoryRecordsKv({ 'mobilis.v2.u1.patients.p1': '{}' });
    const denied = Object.assign(new Error('Missing or insufficient permissions'), { code: 'permission-denied' });
    const eraseMine = vi.fn(async () => {
      throw Object.assign(new Error('x'), { cause: denied });
    });
    await expect(S.eraseRecordsWith({ eraseMine, kv, storage: undefined }, { remote: true })).rejects.toMatchObject({
      code: S.ERASE_ONLINE_FAILED,
    });
    expect(eraseMine).toHaveBeenCalledTimes(1);
    expect(Object.keys(kv.dump())).toEqual(['mobilis.v2.u1.patients.p1']);
  });

  it('erreur réseau en ligne : relancée telle quelle', async () => {
    const off = Object.assign(new Error('Failed to fetch'), { code: 'unavailable' });
    const kv = createMemoryRecordsKv();
    await expect(
      S.eraseRecordsWith({ eraseMine: async () => Promise.reject(off), kv, storage: undefined }, { remote: true }),
    ).rejects.toBe(off);
  });

  it('effacer l’appareil : dossiers v2 de toutes les portées, notes d’étude et demande mémorisée', async () => {
    const kv = createMemoryRecordsKv({
      'mobilis.v2.u1.patients.p1': '{}',
      'mobilis.v2.local.patients.p2': '{}',
      'mobilis.v2.anon.assessments.a1': '{}',
      'autre.cle': '1',
    });
    const storage = memStorage({
      'mobilis.research.notes.st1': 'note',
      'mobilis.v2link.u1': 'ABC234',
      'mobilis.flags': '{}',
    });
    const eraseMine = vi.fn(async () => ({ removedOnline: 0 }));
    await S.eraseRecordsWith({ eraseMine, kv, storage }, { remote: false });
    expect(eraseMine).toHaveBeenCalledWith({ remote: false });
    expect(Object.keys(kv.dump())).toEqual(['autre.cle']);
    expect([...storage.m.keys()]).toEqual(['mobilis.flags']);
  });
});
