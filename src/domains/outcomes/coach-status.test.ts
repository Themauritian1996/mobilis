import { describe, expect, it } from 'vitest';
import { type CoachStatusInput, coachStatus, coachStatusKey } from './coach-status.ts';

const ok: CoachStatusInput = {
  hasKey: true,
  capped: false,
  liveAI: true,
  online: true,
  failure: null,
  imageConsent: true,
  voiceOn: true,
};
const st = (o: Partial<CoachStatusInput>) => coachStatus({ ...ok, ...o });

describe('état du coach IA : actif ou inactif et pourquoi', () => {
  it('actif avec clé, réglage, réseau et consentement', () => {
    expect(st({})).toEqual({ active: true, reason: null, anglesOnly: false });
    expect(coachStatusKey(st({}))).toBe('cs_active');
  });
  it('sans consentement image : actif, angles seulement', () => {
    const s = st({ imageConsent: false });
    expect(s.active).toBe(true);
    expect(s.anglesOnly).toBe(true);
    expect(coachStatusKey(s)).toBe('cs_activeAngles');
  });
  it.each([
    [{ hasKey: false }, 'noKey'],
    [{ hasKey: false, capped: true }, 'quota'],
    [{ liveAI: false }, 'off'],
    [{ online: false }, 'offline'],
    [{ failure: 'quota' as const }, 'quota'],
    [{ failure: 'auth' as const }, 'keyRejected'],
    [{ failure: 'network' as const }, 'netError'],
    [{ voiceOn: false }, 'voiceOff'],
  ])('inactif %j → %s', (o, reason) => {
    const s = st(o);
    expect(s.active).toBe(false);
    expect(s.reason).toBe(reason);
    expect(coachStatusKey(s)).toBe(`cs_${reason}`);
  });
  it('la clé manquante prime sur le réglage', () => {
    expect(st({ hasKey: false, liveAI: false }).reason).toBe('noKey');
  });
});
