/**
 * Racine de composition des dossiers cliniques v2 : magasin local de l'appareil + Firestore (chargeur Firebase et
 * compte de la façade v1.15), drapeau `gait`, lien patient → clinicien par le programme (`rx/{code}.by`).
 * Appelé une fois par src/ui/features/patients/routes.ts (effet d'import).
 */
import { firebaseEnabled } from '../../platform/assets.ts';
import { loadFeatureFlags } from '../../platform/flags.ts';
import { createBrowserKeyValueStore } from '../../platform/storage.ts';
// Seul assemblage hors de firebase/ (comme store.ts) : l'adaptateur Firestore des dossiers.
// eslint-disable-next-line no-restricted-imports
import { createFirestoreRecordsRemote, createFirestoreRxLinks } from './firebase/records-remote.ts';
import { isNetworkError } from './errors.ts';
import { createAccountRecords, browserRecordsKv, type AccountRecords } from './records-account.ts';
import { setRecordsDb } from './records.ts';
import * as store from './store.ts';
import {
  approvedPatients,
  resolveShareTarget,
  type LinkRequest,
  type LinkStatus,
  type RxLinksPort,
} from './sync/links.ts';
import type { ShareTarget } from './sync/sharing.ts';

let installed: AccountRecords | null = null;

const gaitEnabled = (): boolean => {
  try {
    return loadFeatureFlags(createBrowserKeyValueStore(), globalThis.location?.search ?? '').isEnabled('gait');
  } catch {
    return false;
  }
};

const links: RxLinksPort | null = firebaseEnabled() ? createFirestoreRxLinks(store.firebaseLoader) : null;
const LINK_KEY = (uid: string): string => `mobilis.v2link.${uid}`;
let linkState: { uid: string; status: LinkStatus | 'none' } = { uid: '', status: 'none' };

/** État de la demande de transmission du patient connecté (affichage « en attente d'acceptation »). */
export const linkStatus = (): LinkStatus | 'none' => {
  const u = store.currentUser();
  return u && linkState.uid === u.uid ? linkState.status : 'none';
};

/**
 * Destinataire du partage d'un patient (docs/adr/0009-dossier-patient.md, audit #10) : le clinicien auteur du
 * programme lié, seulement si le patient a accepté de partager son suivi (`shareProgress`) ET que ce clinicien a
 * accepté sa demande de transmission (`rx/{code}/links/{uid}`). `undefined` si inconnu (hors ligne).
 */
async function shareTargetOf(uid: string): Promise<ShareTarget | null | undefined> {
  let p = store.cachedProfile();
  if (!p) {
    try {
      p = (await store.loadData()).profile ?? null;
    } catch {
      return undefined;
    }
  }
  if (!p || !links) return undefined;
  if (p.role === 'clinician') return null;
  const kv = createBrowserKeyValueStore();
  const code = p.rxCode ? store.cleanCode(p.rxCode) : null;
  const consent = p['shareProgress'] === true;
  let rxBy: string | null = null;
  if (code && consent) {
    try {
      const by = (await store.getRx(code))?.['by'];
      rxBy = typeof by === 'string' && by ? by : null;
    } catch (e) {
      if (isNetworkError(e)) return undefined;
    }
  }
  const r = await resolveShareTarget({
    uid,
    code,
    consent,
    rxBy,
    previousCode: kv.get(LINK_KEY(uid)),
    displayName: typeof p['name'] === 'string' ? p['name'] : '',
    now: new Date().toISOString(),
    links,
  });
  if (r.target !== undefined) {
    if (r.code) kv.set(LINK_KEY(uid), r.code);
    else kv.remove(LINK_KEY(uid));
  }
  linkState = { uid, status: r.status };
  return r.target;
}

/** Module clinique désactivé : le partage déjà accordé (`t`) est-il toujours voulu ? `undefined` : profil illisible. */
async function stillSharesWith(uid: string, t: ShareTarget): Promise<boolean | undefined> {
  try {
    const p = store.cachedProfile() ?? (await store.loadData()).profile;
    if (!p || store.currentUser()?.uid !== uid) return undefined;
    return p['shareProgress'] === true && store.cleanCode(p.rxCode) === t.via;
  } catch {
    return undefined;
  }
}

const progressName = (rx: Record<string, unknown>, pid: string): string => {
  const ps = Array.isArray(rx['patients']) ? (rx['patients'] as Record<string, unknown>[]) : [];
  const n = ps.find((x) => x['uid'] === pid)?.['name'];
  return typeof n === 'string' ? n : '';
};

/** Clinicien : demandes de transmission reçues pour ses programmes (en attente, acceptées, refusées). */
export async function linkRequests(): Promise<LinkRequest[]> {
  const u = store.currentUser();
  if (!links || !u || u.local) return [];
  const out: LinkRequest[] = [];
  for (const rx of await store.listMyRx()) {
    const code = typeof rx['code'] === 'string' ? rx['code'] : '';
    if (!code) continue;
    try {
      for (const r of await links.listFor(code, u.uid)) {
        const name = r.displayName || progressName(rx, r.patientUid);
        out.push({ ...r, ...(name ? { displayName: name } : {}) });
      }
    } catch (e) {
      if (isNetworkError(e)) throw e;
    }
  }
  return out;
}

/** Clinicien : accepte ou refuse une demande (seul l'auteur du programme le peut, firestore.rules). */
export async function decideLink(code: string, patientUid: string, status: 'approved' | 'refused'): Promise<void> {
  if (!links) return;
  await links.decide(code, patientUid, status, new Date().toISOString());
}

/** Clinicien : patients dont il a accepté la demande (seuls dossiers créés automatiquement). */
async function linkedPatientsOf(uid: string): Promise<ReadonlySet<string> | undefined> {
  const p = store.cachedProfile();
  if (p && p.role !== 'clinician') return new Set();
  try {
    return approvedPatients(await linkRequests(), uid);
  } catch {
    return undefined;
  }
}

/** Loi 25 : retire la demande de transmission du patient (code courant et code mémorisé). */
async function eraseLinksOf(uid: string): Promise<void> {
  if (!links) return;
  const kv = createBrowserKeyValueStore();
  const p = store.cachedProfile();
  const codes = new Set([kv.get(LINK_KEY(uid)), p?.rxCode ? store.cleanCode(p.rxCode) : null]);
  for (const c of codes) if (c) await links.remove(c, uid);
  kv.remove(LINK_KEY(uid));
  linkState = { uid: '', status: 'none' };
}

export function installRecordsDb(): AccountRecords {
  if (installed) return installed;
  const remote = firebaseEnabled() ? createFirestoreRecordsRemote(store.firebaseLoader) : null;
  installed = createAccountRecords({
    kv: browserRecordsKv(),
    currentUser: store.currentUser,
    onUserChange: store.onUserChange,
    remoteFor: () => remote,
    shareTarget: (u) => shareTargetOf(u.uid),
    linkedPatients: (u) => linkedPatientsOf(u.uid),
    eraseRemoteExtra: (u) => eraseLinksOf(u.uid),
    enabled: gaitEnabled,
    stillShares: async (u, t) => stillSharesWith(u.uid, t),
  });
  setRecordsDb(installed.db);
  // Partage retiré ou programme changé : les documents transmis sont repris tout de suite (sinon au retour en ligne)
  store.onShareWithdrawn(() => void installed?.sync());
  try {
    globalThis.addEventListener?.('online', () => void installed?.sync());
  } catch {
    /* pas de fenêtre (tests) */
  }
  return installed;
}

/** Instance installée (null avant `installRecordsDb`). */
export const accountRecords = (): AccountRecords | null => installed;
