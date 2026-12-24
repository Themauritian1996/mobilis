/**
 * Consentement au partage du suivi (`profile.shareProgress`) entre plusieurs appareils : le choix le plus récent gagne ;
 * en cas de doute, le partage est coupé. Pur.
 *
 * Repères : `profile.shareAt` (date du choix) et `users/{uid}.consent = { share, at }`. Le second survit aux versions
 * ≤ 2.0, qui réécrivent tout le profil (donc `shareAt` et `shareProgress` périmés) sans toucher à ce champ.
 * Un ACCORD vaut pour un seul programme (`shareCode` / `consent.code`), donc un seul clinicien ; un refus vaut toujours.
 */
import type { StoredProfile } from './stored.ts';

export interface Consent {
  readonly on: boolean;
  /** Date du choix ; 0 = jamais daté (avant la 2.1). */
  readonly at: number;
  /** Programme pour lequel le choix a été fait. */
  readonly code?: string | undefined;
}
export interface OnlineUser {
  readonly profile?: unknown;
  readonly consent?: unknown;
  readonly updated?: unknown;
}
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

const codeOf = (v: unknown): string | undefined =>
  typeof v === 'string' && v ? v.toUpperCase().replace(/[^A-Z0-9]/g, '') : undefined;

export const consentOf = (p: StoredProfile | null | undefined): Consent => ({
  on: p?.['shareProgress'] === true,
  at: num(p?.['shareAt']),
  code: codeOf(p?.['shareCode']) ?? codeOf(p?.rxCode),
});

/** Choix enregistré en ligne ; `sure` = false s'il se contredit (écrit par une ancienne version). */
function onlineConsent(d: OnlineUser): Consent & { sure: boolean } {
  const p = consentOf(d.profile as StoredProfile | null);
  const updated = num(d.updated);
  const top = d.consent as { share?: unknown; at?: unknown; code?: unknown } | null | undefined;
  if (top && typeof top === 'object' && num(top.at) >= p.at) {
    const share = top.share === true;
    const code = codeOf(top.code) ?? p.code;
    if (share === p.on) return { on: share, at: num(top.at), code, sure: true };
    return { on: false, at: share ? Math.max(num(top.at), updated) : num(top.at), code, sure: false };
  }
  // Document sans date : un refus compte à la date du document ; un accord ne l'emporte jamais sur un choix daté
  return { ...p, at: p.at || (p.on ? 0 : updated), sure: true };
}

/** Choix à appliquer. `fix` : le document en ligne doit être corrigé. Sans profil en ligne : celui de l'appareil. */
export function resolveConsent(
  local: StoredProfile | null | undefined,
  d: OnlineUser | null,
): Consent & { fix: boolean } {
  const l = consentOf(local);
  if (!d?.profile) return { ...l, fix: false };
  const o = onlineConsent(d);
  // Choix local jamais daté : simple copie d'une lecture précédente, celui en ligne fait foi (sans lui inventer de date)
  let r: Consent = o.sure ? { on: o.on, at: consentOf(d.profile as StoredProfile).at, code: o.code } : o;
  if (local && l.at) r = l.at === o.at ? { on: l.on && o.on, at: l.at, code: o.code } : l.at > o.at ? l : o;
  return { on: r.on, at: r.at, code: r.code, fix: !o.sure || r.on !== consentOf(d.profile as StoredProfile).on };
}

/**
 * Applique le choix au profil ; un partage coupé oublie aussi le rapport envoyé. Accord donné pour un autre programme que
 * celui de ce profil (appareil resté sur l'ancien programme) : partage coupé, l'ancien clinicien n'a pas reçu d'accord.
 */
export function withConsent(p: StoredProfile, c: Consent): StoredProfile {
  const cur = consentOf(p);
  const on = c.on && (!c.code || c.code === codeOf(p.rxCode));
  if (cur.on === on && cur.at === c.at) return p;
  return {
    ...p,
    shareProgress: on,
    ...(c.at ? { shareAt: c.at } : {}),
    ...(on && c.code ? { shareCode: c.code } : {}),
    ...(cur.on && !on ? { reportShared: null } : {}),
  };
}
