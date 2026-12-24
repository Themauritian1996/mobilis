import { describe, expect, it } from 'vitest';
import { resolveConsent, withConsent, type OnlineUser } from './share-consent.ts';
import type { StoredProfile } from './stored.ts';

const p = (shareProgress?: boolean, shareAt?: number) => ({ shareProgress, ...(shareAt ? { shareAt } : {}) });
const on = (local: StoredProfile | null, d: OnlineUser | null): boolean => resolveConsent(local, d).on;

describe('consentement au partage entre appareils', () => {
  it('le choix le plus récent gagne, dans les deux sens', () => {
    expect(on(p(false, 20), { profile: p(true, 10), consent: { share: true, at: 10 } })).toBe(false);
    expect(on(p(true, 10), { profile: p(false, 20), consent: { share: false, at: 20 } })).toBe(false);
    expect(on(p(true, 20), { profile: p(false, 10), consent: { share: false, at: 10 } })).toBe(true);
    expect(on(p(false, 10), { profile: p(true, 20), consent: { share: true, at: 20 } })).toBe(true);
  });
  it('ancienne version qui réécrit un profil périmé : le refus reste, le document est à corriger', () => {
    const d = { profile: p(true, 10), consent: { share: false, at: 20 }, updated: 99 };
    expect(resolveConsent(null, d)).toMatchObject({ on: false, fix: true });
    expect(resolveConsent(p(true, 10), d)).toMatchObject({ on: false, fix: true });
  });
  it('partage coupé dans une ancienne version (sans date) : respecté', () => {
    expect(on(p(true, 20), { profile: p(false, 20), consent: { share: true, at: 20 }, updated: 30 })).toBe(false);
    expect(on(p(true, 20), { profile: p(false), updated: 30 })).toBe(false);
  });
  it('même date, réponses contraires : coupé', () => {
    expect(on(p(true, 20), { profile: p(false, 20), consent: { share: false, at: 20 } })).toBe(false);
  });
  it('données d’avant la 2.1 : rien ne change et aucune date n’est inventée', () => {
    for (const share of [true, false, undefined]) {
      const r = resolveConsent(p(!share), { profile: p(share), updated: 30 });
      expect(r).toEqual({ on: share === true, at: 0, fix: false });
    }
    expect(on(p(true), null)).toBe(true);
  });
  it('partage coupé : le rapport envoyé est oublié', () => {
    expect(withConsent({ ...p(true, 1), reportShared: { code: 'A' } }, { on: false, at: 2 })).toEqual({
      shareProgress: false,
      shareAt: 2,
      reportShared: null,
    });
  });
  it('accord donné pour un autre programme : ne vaut pas pour celui de cet appareil ; un refus vaut toujours', () => {
    const stale = { ...p(false, 10), rxCode: 'AAA234' };
    const d = {
      profile: { ...p(true, 20), rxCode: 'BBB234', shareCode: 'BBB234' },
      consent: { share: true, at: 20, code: 'BBB234' },
    };
    expect(withConsent(stale, resolveConsent(stale, d))).toMatchObject({ rxCode: 'AAA234', shareProgress: false });
    const same = { ...stale, rxCode: 'bbb-234' };
    expect(withConsent(same, resolveConsent(same, d))).toMatchObject({ shareProgress: true });
    const no = { profile: p(false, 20), consent: { share: false, at: 20, code: 'BBB234' } };
    const sharing = { ...p(true, 10), rxCode: 'AAA234' };
    expect(withConsent(sharing, resolveConsent(sharing, no))).toMatchObject({ shareProgress: false });
  });
});
