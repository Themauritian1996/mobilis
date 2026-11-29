import { describe, expect, it } from 'vitest';
import {
  approvedPatients,
  parseLink,
  resolveShareTarget,
  type LinkRequest,
  type ResolveInput,
  type RxLink,
  type RxLinksPort,
} from './links.ts';

const NOW = '2026-11-23T12:00:00.000Z';

function fakeLinks(seed: Record<string, RxLink> = {}, fail?: unknown) {
  const m = new Map(Object.entries(seed)); // `${code}/${pid}`
  const calls: string[] = [];
  const port: RxLinksPort = {
    async get(code, pid) {
      if (fail) throw fail;
      return m.get(`${code}/${pid}`) ?? null;
    },
    async request(code, pid, l) {
      calls.push(`request ${code}`);
      m.set(`${code}/${pid}`, l);
    },
    async remove(code, pid) {
      if (fail) throw fail;
      calls.push(`remove ${code}`);
      m.delete(`${code}/${pid}`);
    },
    async listFor() {
      return [];
    },
    async decide(code, pid, status, at) {
      const l = m.get(`${code}/${pid}`)!;
      m.set(`${code}/${pid}`, { ...l, status, decidedAt: at });
    },
  };
  return { port, m, calls };
}

const input = (links: RxLinksPort, extra: Partial<ResolveInput> = {}): ResolveInput => ({
  uid: 'pat',
  code: 'ABC234',
  consent: true,
  rxBy: 'clin',
  now: NOW,
  displayName: 'Mme A',
  links,
  ...extra,
});

describe('demande de transmission (audit #10)', () => {
  it('première synchronisation : crée la demande en attente, aucun partage', async () => {
    const f = fakeLinks();
    const r = await resolveShareTarget(input(f.port));
    expect(r).toEqual({ target: null, status: 'pending', code: 'ABC234' });
    expect(f.m.get('ABC234/pat')).toEqual({ by: 'clin', status: 'pending', requestedAt: NOW, displayName: 'Mme A' });
  });

  it('acceptée par l’auteur actuel → partage ; refusée → aucun partage, pas de nouvelle demande', async () => {
    const f = fakeLinks({ 'ABC234/pat': { by: 'clin', status: 'approved', requestedAt: NOW } });
    expect((await resolveShareTarget(input(f.port))).target).toEqual({ uid: 'clin', via: 'ABC234' });
    await f.port.decide('ABC234', 'pat', 'refused', NOW);
    expect(await resolveShareTarget(input(f.port))).toMatchObject({ target: null, status: 'refused' });
    expect(f.calls).toEqual([]);
  });

  it('code réattribué à un autre clinicien : aucune transmission, aucune demande envoyée au nouvel auteur', async () => {
    const f = fakeLinks({ 'ABC234/pat': { by: 'clin', status: 'approved', requestedAt: NOW } });
    const r = await resolveShareTarget(input(f.port, { rxBy: 'intrus' }));
    expect(r.target).toBeNull();
    expect(f.calls).toEqual([]);
  });

  it('retrait du consentement : la demande est supprimée (Loi 25)', async () => {
    const f = fakeLinks({ 'ABC234/pat': { by: 'clin', status: 'approved', requestedAt: NOW } });
    expect(await resolveShareTarget(input(f.port, { consent: false }))).toEqual({
      target: null,
      status: 'none',
      code: null,
    });
    expect(f.m.size).toBe(0);
  });

  it('changement de programme : l’ancienne demande est retirée', async () => {
    const f = fakeLinks({ 'OLD222/pat': { by: 'clin', status: 'approved', requestedAt: NOW } });
    await resolveShareTarget(input(f.port, { previousCode: 'OLD222' }));
    expect(f.calls).toEqual(['remove OLD222', 'request ABC234']);
  });

  it('programme introuvable ou créé par soi-même : aucun partage ni demande', async () => {
    const f = fakeLinks();
    expect((await resolveShareTarget(input(f.port, { rxBy: null }))).target).toBeNull();
    expect((await resolveShareTarget(input(f.port, { rxBy: 'pat' }))).target).toBeNull();
    expect(f.calls).toEqual([]);
  });

  it('hors ligne → undefined (partage inchangé) ; permission refusée → aucun partage', async () => {
    const off = fakeLinks({}, Object.assign(new Error('Failed to fetch'), { code: 'unavailable' }));
    expect((await resolveShareTarget(input(off.port))).target).toBeUndefined();
    const denied = fakeLinks({}, Object.assign(new Error('denied'), { code: 'permission-denied' }));
    expect((await resolveShareTarget(input(denied.port))).target).toBeNull();
  });

  it('parseLink et approvedPatients', () => {
    expect(parseLink({ by: 'c', status: 'approved', requestedAt: NOW, x: 1 })).toEqual({
      by: 'c',
      status: 'approved',
      requestedAt: NOW,
    });
    expect(parseLink({ by: 'c', status: 'ok' })).toBeNull();
    expect(parseLink(null)).toBeNull();
    const reqs: LinkRequest[] = [
      { code: 'A', patientUid: 'p1', by: 'c', status: 'approved', requestedAt: NOW },
      { code: 'A', patientUid: 'p2', by: 'c', status: 'pending', requestedAt: NOW },
      { code: 'B', patientUid: 'p3', by: 'autre', status: 'approved', requestedAt: NOW },
    ];
    expect([...approvedPatients(reqs, 'c')]).toEqual(['p1']);
  });
});
