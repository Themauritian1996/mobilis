// Comptes (Firebase : Google + courriel), données (Firestore ou appareil) et prescriptions clinicien.
// Façade de v1.15 (www/js/store.js) : mêmes fonctions publiques, qui délèguent aux adaptateurs
// (services/auth/firebase, services/db/firebase, services/db/local, platform/files).
import { CONFIG, firebaseEnabled } from '../../platform/assets.ts';
import { cap, isNative, listenNativeAuthReturn, openExternal } from '../../platform/files.ts';
// Racine de composition de la façade v1.15 : seul fichier hors des dossiers firebase/ qui assemble les adaptateurs
// (disparaît à l'intégration, quand src/main.ts fait l'assemblage).
// eslint-disable-next-line no-restricted-imports
import { createFirebaseAuth, createFirebaseLoader } from '../auth/firebase/index.ts';
// eslint-disable-next-line no-restricted-imports
import { createLegacyCloudRepo, type CloudDoc } from './firebase/index.ts';
import { AppError } from '../../core/errors.ts';
import { isNetworkError } from './errors.ts';
import { LS } from './local/local-store.ts';
import {
  makeBackup,
  mergeBackup,
  migrateJournal,
  migrateProfile,
  migrateSessions,
  parseBackup,
} from './local/migrations.ts';
import { backupSettings, clearPendingRx, restoreSettings, type RxAi } from './local/settings.ts';
import { consentOf, resolveConsent, withConsent } from './local/share-consent.ts';
import type { StoredData, StoredJournalEntry, StoredProfile, StoredSession } from './local/stored.ts';

export * from './local/settings.ts';
export { cap, isNative, isNetworkError };

/** Utilisateur courant : compte en ligne ou compte local (`local: true`). */
export interface AppUser {
  uid: string;
  email?: string | null | undefined;
  name: string;
  local?: boolean | undefined;
}

const fbLoad = createFirebaseLoader(CONFIG.firebase);
const fbAuth = createFirebaseAuth(fbLoad);
const cloud = createLegacyCloudRepo(fbLoad);
/** Chargeur Firebase partagé (une seule application initialisée) : réutilisé par les dossiers cliniques v2. */
export const firebaseLoader = fbLoad;

// ---------- Authentification ----------
let user: AppUser | null = null;
type Cache = StoredData & Record<string, unknown>;
let cache: Cache | null = null;
let loading: Promise<Cache> | null = null;
export const currentUser = (): AppUser | null => user;
export const isCloud = (): boolean => !!(user && !user.local);
// Abonnés aux changements de compte (dossiers cliniques v2 : changement de magasin local et synchronisation)
const userSubs = new Set<(u: AppUser | null) => void>();
export function onUserChange(cb: (u: AppUser | null) => void): () => void {
  userSubs.add(cb);
  return () => void userSubs.delete(cb);
}
function setUser(u: AppUser | null): void {
  if (u?.uid !== user?.uid) {
    // Avant de prévenir les abonnés : sinon ils liraient le profil du compte précédent (partage, code du clinicien)
    cache = null;
    loading = null;
  }
  user = u;
  for (const cb of userSubs) {
    try {
      cb(u);
    } catch (e) {
      console.warn(e);
    }
  }
}

export async function initAuth(onChange: (u: AppUser | null) => void): Promise<void> {
  const local = LS.get<AppUser | null>('mobilis.localUser', null);
  if (firebaseEnabled()) {
    try {
      fbAuth.onChange((u) => {
        setUser(u ? { uid: u.uid, email: u.email, name: u.displayName || '' } : local);
        onChange(user);
      });
      await fbAuth.start(() => {
        if (isNative())
          void listenNativeAuthReturn((idToken) => fbAuth.signInWithIdToken(idToken).then(() => undefined));
      });
      return;
    } catch (e) {
      console.warn('Firebase indisponible, mode local', e);
    }
  }
  setUser(local);
  onChange(user);
}

export async function signInGoogle(): Promise<unknown> {
  await fbLoad();
  if (isNative()) {
    await openExternal(`${CONFIG.siteUrl}/auth.html?app=1&lang=${document.documentElement.lang || 'fr'}`);
    return;
  }
  return fbAuth.signInGoogleWeb();
}

export const signInEmail = (email: string, password: string, create?: boolean): Promise<unknown> =>
  fbAuth.signInEmail(email, password, !!create);
export const resetPassword = (email: string): Promise<unknown> => fbAuth.resetPassword(email);

export function signInLocal(onChange: (u: AppUser | null) => void): void {
  setUser({ uid: 'local', local: true, name: '' });
  LS.set('mobilis.localUser', user);
  onChange(user);
}

export async function signOut(onChange: (u: AppUser | null) => void): Promise<void> {
  if (user && !user.local && fbLoad.loaded()) await fbAuth.signOut();
  LS.del('mobilis.localUser');
  setUser(null);
  cache = null;
  onChange(null);
}

// ---------- Données du patient ----------
/** Profil déjà chargé (sans lecture réseau) : rôle, programme lié (`rxCode`), consentement au partage. */
export const cachedProfile = (): StoredProfile | null => (cache?.profile as StoredProfile | null | undefined) ?? null;
const key = (): string => `mobilis.data.${user?.uid || 'anon'}`;
const emptyCache = (): Cache => ({ profile: null, sessions: [], journal: [] });

// ---------- Écritures en attente d'envoi (compte en ligne) ----------
// Hors ligne, Firestore n'accuse jamais réception (l'écriture reste en mémoire et disparaît si l'app se ferme) : tout ce
// qui n'est pas confirmé est noté sur l'appareil, gardé au rechargement et renvoyé dès que possible.
interface Pending {
  /** Séances à envoyer / à supprimer : id → repère de la dernière modification. */
  put: Record<string, number>;
  del: Record<string, number>;
  profile?: number;
  journal?: number;
  /** Résumé partagé avec le clinicien pas encore reçu par le serveur : recalculé puis renvoyé (`progressPending`). */
  progress?: number;
  /** Partage retiré : programmes dont le suivi (et la demande v2) doit être supprimé en ligne, code → repère. */
  unshare?: Record<string, number>;
}
type UserField = 'profile' | 'journal';
const PENDING = 'mobilis.pending.';
/** Attente maximale d'une confirmation du serveur : l'écran continue, l'envoi se termine en arrière-plan. */
const ACK_WAIT_MS = 3000;
const readPending = (uid: string): Pending => ({
  put: {},
  del: {},
  ...LS.get<Partial<Pending>>(PENDING + uid, {}),
});
function editPending(uid: string, fn: (p: Pending) => void): void {
  const p = readPending(uid);
  fn(p);
  if (p.unshare && !Object.keys(p.unshare).length) Reflect.deleteProperty(p, 'unshare');
  if (Object.keys(p.put).length || Object.keys(p.del).length || p.profile || p.journal || p.progress || p.unshare)
    LS.set(PENDING + uid, p);
  else LS.del(PENDING + uid);
}
let lastStamp = 0;
const stamp = (): number => (lastStamp = Math.max(lastStamp + 1, Date.now()));

/** Attend la fin de l'envoi, sans jamais bloquer l'écran (hors ligne : aucune attente). */
async function settle(op: Promise<unknown>, waitMs = ACK_WAIT_MS): Promise<void> {
  if (globalThis.navigator?.onLine === false) return;
  let tm: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    op,
    new Promise<void>((r) => {
      tm = setTimeout(r, waitMs);
    }),
  ]);
  clearTimeout(tm);
}
// ---------- Partage avec le clinicien : ce qui est partagé, ce qui est retiré ----------
/** Programmes avec lesquels ce compte a déjà partagé (appareil + `users/{uid}.sharedCodes`) : « Supprimer mes données » les vide tous. */
const SHARED = 'mobilis.shared.';
const sharedCodes = (uid: string): string[] => LS.get<string[]>(SHARED + uid, []);
const rememberShared = (uid: string, codes: readonly unknown[]): boolean => {
  const cur = sharedCodes(uid);
  const next = [...new Set([...cur, ...codes.map(cleanCode).filter(Boolean)])];
  if (next.length === cur.length) return false;
  LS.set(SHARED + uid, next);
  return true;
};
/** Augmente à chaque retrait : un envoi commencé avant n'a plus le droit d'aboutir. */
let shareEpoch = 0;
export const currentShareEpoch = (): number => shareEpoch;
const shareSubs = new Set<() => void>();
/** Abonnés au retrait du partage (dossiers v2 : retrait immédiat des documents transmis). */
export function onShareWithdrawn(cb: () => void): () => void {
  shareSubs.add(cb);
  return () => void shareSubs.delete(cb);
}
function markUnshared(uid: string, code: string): void {
  shareEpoch++;
  editPending(uid, (p) => {
    p.unshare = { ...p.unshare, [code]: stamp() };
    Reflect.deleteProperty(p, 'progress');
  });
}
const shares = (p: StoredProfile | null): boolean => p?.['shareProgress'] === true || !!p?.['reportShared'];
/** Le profil passe de `prev` à `next` : partage coupé, programme changé ou retiré → la fiche de l'ancien code est à supprimer. */
function withdrawIfNeeded(uid: string, prev: StoredProfile | null, next: StoredProfile | null): void {
  const code = cleanCode(prev?.rxCode);
  if (!code) return;
  const moved = cleanCode(next?.rxCode) !== code;
  const cut = prev?.['shareProgress'] === true && next?.['shareProgress'] !== true;
  if (!moved && !cut && !(shares(prev) && !shares(next))) return;
  markUnshared(uid, code);
  for (const cb of shareSubs) {
    try {
      cb();
    } catch (e) {
      console.warn(e);
    }
  }
}

/** Applique au profil de l'appareil le choix de partage le plus récent ; `true` si le document en ligne est à corriger. */
function adoptConsent(uid: string, c: Cache, local: StoredProfile | null, d: CloudDoc | null): boolean {
  if (!c.profile) return false;
  const r = resolveConsent(local, d);
  const prev = c.profile;
  c.profile = withConsent(prev, r);
  if (c.profile !== prev) {
    LS.set(key(), c);
    withdrawIfNeeded(uid, prev, c.profile);
  }
  return r.fix;
}
/** Profil et journal en attente. Avant d'envoyer le profil, relit le choix de partage fait ailleurs entre-temps. */
async function sendUser(uid: string, c: Cache): Promise<void> {
  if (readPending(uid).profile) {
    const d = await cloud.readUserDoc(uid); // illisible : rien n'est envoyé, le profil reste en attente
    if (c !== cache || user?.uid !== uid) return;
    if (!d && LS.get<boolean>(SEEN + uid, false)) return forgetDeleted(uid);
    adoptConsent(uid, c, c.profile, d);
  }
  const p = readPending(uid);
  const patch: CloudDoc = {};
  if (p.profile) {
    const { on, at, code } = consentOf(c.profile);
    Object.assign(patch, {
      profile: c.profile,
      profileAt: p.profile,
      consent: { share: on, at, ...(code ? { code } : {}) },
    });
  }
  if (p.journal) Object.assign(patch, { journal: c.journal, journalAt: p.journal });
  if (!Object.keys(patch).length) return;
  await cloud.mergeUser(uid, patch);
  LS.set(SEEN + uid, true);
  editPending(uid, (q) => {
    for (const f of ['profile', 'journal'] as const) if (p[f] && q[f] === p[f]) Reflect.deleteProperty(q, f);
  });
}

/** Envoie les écritures en attente du compte courant ; ce qui échoue reste en attente. */
async function sendPending(): Promise<void> {
  const c = cache;
  if (!isCloud() || !c) return;
  const uid = (user as AppUser).uid;
  const p = readPending(uid);
  const ops: Promise<void>[] = [];
  if (p.profile || p.journal) ops.push(sendUser(uid, c));
  const done = (kind: 'put' | 'del', id: string, at: number) => (): void =>
    editPending(uid, (q) => {
      if (q[kind][id] === at) Reflect.deleteProperty(q[kind], id);
    });
  for (const [id, at] of Object.entries(p.put)) {
    const s = c.sessions.find((x) => String(x.id) === id);
    if (s) ops.push(cloud.putSession(uid, { ...s, id }).then(done('put', id, at)));
    else done('put', id, at)();
  }
  for (const [code, at] of Object.entries(p.unshare ?? {}))
    ops.push(
      cloud.removeShared(code, uid).then(() =>
        editPending(uid, (q) => {
          if (q.unshare?.[code] === at) Reflect.deleteProperty(q.unshare, code);
        }),
      ),
    );
  for (const [id, at] of Object.entries(p.del)) ops.push(cloud.removeSession(uid, id).then(done('del', id, at)));
  await Promise.all(ops.map((op) => op.catch((e: unknown) => console.warn(e))));
}
async function push(mark: (p: Pending) => void): Promise<void> {
  if (!isCloud()) return;
  editPending((user as AppUser).uid, mark);
  await settle(sendPending());
}
const pushUser = (...fields: UserField[]): Promise<void> =>
  push((p) => {
    for (const f of fields) p[f] = stamp();
  });
try {
  globalThis.addEventListener?.('online', () => void sendPending());
} catch {
  /* pas de fenêtre (tests) */
}

/** Copie en ligne + modifications de l'appareil pas encore envoyées (elles ne sont jamais écrasées). */
function mergeRemote(c: Cache, d: CloudDoc | null, remote: CloudDoc[], p: Pending, tracked: boolean): void {
  if (d) {
    const online: StoredData = {
      profile: (d['profile'] as StoredProfile) || null,
      sessions: [],
      journal: (d['journal'] as StoredJournalEntry[]) || [],
    };
    const local: StoredData = { profile: c.profile, sessions: [], journal: c.journal };
    // Chaque partie a sa date : une note au journal ne rend pas le profil « plus récent ». Dernière écriture faite par
    // une version ≤ 2.0 (sans repères) : on ne sait pas laquelle a changé, `updated` vaut pour les deux.
    const updated = Number(d['updated']) || 0;
    const dated = updated > 0 && d['stampedAt'] === d['updated'];
    const at = (f: 'profileAt' | 'journalAt'): number => (dated ? Number(d[f]) || 0 : updated);
    // Modifié ailleurs après la modification locale : la copie en ligne prime, complétée par les mesures de l'appareil
    if (!p.profile) c.profile = online.profile || c.profile;
    else if (at('profileAt') > p.profile) {
      c.profile = mergeBackup(online, local).profile;
      p.profile = stamp(); // fusion des deux : nouvelle version, à renvoyer
    }
    if (!p.journal) c.journal = (d['journal'] as StoredJournalEntry[]) || c.journal;
    else if (at('journalAt') > p.journal) {
      c.journal = mergeBackup(local, online).journal;
      p.journal = stamp();
    }
  }
  // Liste en ligne vide : « tout supprimé ailleurs » seulement si cet appareil note ses envois (sinon : jamais envoyé)
  if (remote.length || (tracked && d)) {
    const byId = new Map(remote.map((s) => [String(s['id']), s as unknown as StoredSession]));
    for (const id of Object.keys(p.del)) byId.delete(id);
    for (const s of c.sessions) if (p.put[String(s.id)]) byId.set(String(s.id), s);
    c.sessions = [...byId.values()].sort((a, b) => a.date - b.date);
  }
}

/** Codes déjà partagés connus en ligne (autre appareil), dont celui du profil. */
const onlineCodes = (d: CloudDoc | null): unknown[] => [
  ...(Array.isArray(d?.['sharedCodes']) ? (d['sharedCodes'] as unknown[]) : []),
  (d?.['profile'] as StoredProfile | undefined)?.rxCode,
];

const TRACKED = 'mobilis.tracked.';
/** Le document en ligne du compte a déjà été vu depuis cet appareil : s'il disparaît, le compte a été supprimé ailleurs. */
const SEEN = 'mobilis.seen.';
/**
 * Première ouverture en 2.1 : les versions précédentes ne notaient pas les séances non envoyées. À chaque lecture elles
 * remplaçaient la copie locale par celle en ligne : une séance présente seulement ici vient donc d'être faite hors ligne.
 * Elle est gardée et envoyée. Une seule fois par compte et par appareil.
 */
function keepUnsentBefore21(uid: string, c: Cache, remote: CloudDoc[]): void {
  if (LS.get<boolean>(TRACKED + uid, false)) return;
  const online = new Set(remote.map((s) => String(s['id'])));
  editPending(uid, (p) => {
    for (const s of c.sessions) if (!online.has(String(s.id)) && !p.del[String(s.id)]) p.put[String(s.id)] ??= stamp();
  });
  LS.set(TRACKED + uid, true);
}

export function loadData(): Promise<Cache> {
  if (loading) return loading;
  if (cache) return Promise.resolve(cache);
  const run: Promise<Cache> = readData().finally(() => {
    if (loading === run) loading = null;
  });
  loading = run;
  return run;
}
async function readData(): Promise<Cache> {
  const k = key();
  const c: Cache = LS.get<Cache>(k, emptyCache());
  c.sessions = c.sessions || [];
  c.journal = c.journal || [];
  cache = c;
  if (isCloud()) {
    const uid = (user as AppUser).uid;
    try {
      const { user: d, sessions: remote } = await cloud.readUser(uid);
      if (k !== key()) return loadData(); // compte changé pendant la lecture : jamais les données de l'autre compte
      rememberShared(uid, onlineCodes(d));
      const tracked = LS.get<boolean>(TRACKED + uid, false);
      // Ni profil ni séance en ligne, alors que le compte y a déjà été vu d'ici : supprimé depuis un autre appareil
      if (!d && !remote.length && LS.get<boolean>(SEEN + uid, false)) {
        forgetDeleted(uid);
        return migrated(c);
      }
      // Même chose sans l'avoir vu (copie laissée par la 2.0) : supprimé ailleurs, ou jamais arrivé en ligne ? Impossible à
      // savoir. Rien n'est envoyé, rien n'est effacé et rien n'est marqué : les séances partiront avec la prochaine
      // utilisation réelle du compte (keepUnsentBefore21).
      const local = !!c.profile || c.sessions.length > 0 || c.journal.length > 0;
      if (!d && !remote.length && local && !tracked && !hasUnsent(uid)) return migrated(c);
      if (d) LS.set(SEEN + uid, true);
      keepUnsentBefore21(uid, c, remote);
      const before = c.profile;
      editPending(uid, (p) => mergeRemote(c, d, remote, p, tracked));
      if (adoptConsent(uid, c, before, d)) editPending(uid, (p) => void (p.profile ??= stamp()));
      withdrawIfNeeded(uid, before, c.profile); // retiré ou changé sur un autre appareil (peut-être resté en 2.0)
      LS.set(k, c);
    } catch (e) {
      if (k !== key()) return loadData();
      console.warn('Lecture Firestore impossible, cache local utilisé', e);
    }
  }
  migrated(c);
  void sendPending();
  return c;
}
/** Anciens profils / séances : champs manquants complétés (rien n'est supprimé). */
function migrated(c: Cache): Cache {
  c.profile = migrateProfile(c.profile);
  c.sessions = migrateSessions(c.sessions);
  c.journal = migrateJournal(c.journal);
  return c;
}
const hasUnsent = (uid: string): boolean => LS.get<Pending | null>(PENDING + uid, null) !== null;
/** Compte supprimé ailleurs : la copie de cet appareil n'est jamais renvoyée d'elle-même (retraits de partage : oui). */
function forgetDeleted(uid: string): void {
  editPending(uid, (p) => {
    p.put = {};
    p.del = {};
    for (const f of ['profile', 'journal', 'progress'] as const) Reflect.deleteProperty(p, f);
  });
  LS.set(TRACKED + uid, true);
  LS.del(SEEN + uid);
}
/**
 * Données prêtes à être modifiées, ou null s'il faut d'abord les lire (jamais un cache vide ou à moitié lu, qui
 * écraserait les données de l'appareil). Sans attente quand elles sont chargées : l'écran relit le profil aussitôt.
 */
const ready = (): Cache | null => (loading ? null : cache);

/** Choix du partage fait sur cet appareil : daté. Une copie du profil plus ancienne que le dernier choix ne le change pas. */
function datedConsent(prev: StoredProfile | null, next: StoredProfile): StoredProfile {
  const a = consentOf(prev);
  const b = consentOf(next);
  if (prev && b.at < a.at) return withConsent(next, a);
  const moved = cleanCode(prev?.rxCode) !== cleanCode(next.rxCode);
  if (a.on === b.on && !(moved && b.on)) return next;
  return { ...next, shareAt: stamp(), shareCode: next.rxCode ?? null };
}
function setProfile(c: Cache, profile: StoredProfile | null): void {
  const prev = c.profile;
  const next = profile && isCloud() ? datedConsent(prev, profile) : profile;
  c.profile = next;
  if (isCloud()) withdrawIfNeeded((user as AppUser).uid, prev, next);
}
export async function saveProfile(profile: StoredProfile): Promise<void> {
  const c = ready() ?? (await loadData());
  setProfile(c, profile);
  LS.set(key(), c);
  await pushUser('profile');
}

export async function saveJournal(entry: StoredJournalEntry): Promise<void> {
  const c = ready() ?? (await loadData());
  c.journal = (c.journal || [])
    .filter((j) => j.day !== entry.day)
    .concat(entry)
    .slice(-400);
  LS.set(key(), c);
  await pushUser('journal');
}

export async function saveSession(session: StoredSession): Promise<void> {
  const c = ready() ?? (await loadData());
  const i = c.sessions.findIndex((s) => s.id === session.id);
  if (i >= 0) c.sessions[i] = session;
  else c.sessions.push(session);
  LS.set(key(), c);
  await push((p) => {
    p.put[String(session.id)] = stamp();
    Reflect.deleteProperty(p.del, String(session.id));
  });
}

// Sauvegarde (fichier JSON) : profil + séances + journal, sans clé ni jeton
export function exportData(): string {
  return makeBackup({
    ...cache,
    user: user?.email || 'local',
    uid: isCloud() ? user?.uid : 'local',
    settings: backupSettings(),
  });
}
export const OTHER_ACCOUNT = 'backup_other_account';
/** Compte d'où vient une sauvegarde : `same` = le compte courant ; `from` = courriel, ou null (appareil sans compte, inconnu). */
export function backupOrigin(text: string, to: AppUser | null = user): { same: boolean; from: string | null } {
  const d = (JSON.parse(text) ?? {}) as { user?: unknown; uid?: unknown };
  const from = typeof d.user === 'string' && d.user && d.user !== 'local' ? d.user : null;
  const here = to && !to.local ? to : null;
  if (typeof d.uid === 'string' && d.uid) return { same: d.uid === (here?.uid ?? 'local'), from };
  // Fichiers d'avant : courriel du compte, ou « local »
  if (!here) return { same: !from, from };
  return { same: !!from && from.toLowerCase() === (here.email ?? '').toLowerCase(), from };
}
/**
 * Restauration : fusionne dans les données actuelles (séances par id, journal par jour). Retourne { sessions, journal, profile }.
 * Sauvegarde d'un autre compte : refusée (`OTHER_ACCOUNT`) sans `otherAccount`, accord explicite de l'utilisateur ; le partage
 * avec le clinicien est alors coupé. Le consentement ne vient JAMAIS du fichier : celui du compte reste, sinon coupé.
 */
export async function importData(
  text: string,
  { replaceProfile = false, otherAccount = false }: { replaceProfile?: boolean; otherAccount?: boolean } = {},
): Promise<{ sessions: number; journal: number; profile: boolean }> {
  const bk = parseBackup(text);
  const { same } = backupOrigin(text);
  if (!same && !otherAccount) throw new AppError(OTHER_ACCOUNT, 'Sauvegarde d’un autre compte : accord requis');
  const c = await loadData();
  const merged = mergeBackup(c, bk, { replaceProfile });
  const before = c.sessions.length;
  if (replaceProfile || !c.profile) restoreSettings(bk.settings); // nouvel appareil : réglages de l'ancien
  if (merged.profile) {
    const keep = same && c.profile;
    merged.profile = {
      ...merged.profile,
      shareProgress: keep ? keep['shareProgress'] === true : false,
      shareAt: keep ? consentOf(keep).at : stamp(),
      reportShared: keep ? (keep['reportShared'] ?? null) : null,
    };
  }
  setProfile(c, merged.profile);
  c.sessions = merged.sessions;
  c.journal = merged.journal;
  LS.set(key(), c);
  await push((p) => {
    p.profile = p.journal = stamp();
    for (const s of c.sessions) p.put[String(s.id)] = stamp();
  });
  return { sessions: c.sessions.length - before, journal: bk.journal.length, profile: !!c.profile };
}
// Efface TOUT ce que l'app garde sur cet appareil : données, réglages (clé Gemini personnelle, accès IA partagé du clinicien),
// programmes préparés par le clinicien (myRx), langue du coach IA, compteur d'appels IA, code en attente, rappels.
export const LOCAL_KEYS = [
  'mobilis.settings',
  'mobilis.myRx',
  'mobilis.aiLang',
  'mobilis.aiUse',
  'mobilis.pendingRx',
  'mobilis.remindDay',
];
export function eraseLocal(): void {
  LS.del(key());
  cache = emptyCache();
  for (const k of LOCAL_KEYS) LS.del(k);
  if (user) {
    LS.del(PENDING + user.uid);
    LS.del(TRACKED + user.uid);
    LS.del(SHARED + user.uid);
    LS.del(SEEN + user.uid);
  }
  try {
    sessionStorage.removeItem('mobilis.rxCheck');
  } catch {
    /* stockage de session indisponible */
  }
}
// Compte en ligne : supprime profil, séances, journal, suivi partagé avec le clinicien (et les programmes que ce compte a créés), puis efface l'appareil.
// Retourne le nombre de documents supprimés. Lève une erreur si le réseau échoue (rien n'est alors effacé localement).
export async function deleteCloudData(): Promise<number> {
  if (!isCloud()) {
    eraseLocal();
    return 0;
  }
  const uid = (user as AppUser).uid;
  shareEpoch++; // un envoi du suivi en cours ne doit pas recréer la fiche
  const online = await cloud.readUserDoc(uid);
  rememberShared(uid, [cache?.profile?.rxCode, ...onlineCodes(online), ...Object.keys(readPending(uid).unshare ?? {})]);
  const n = await cloud.deleteAccount(uid, sharedCodes(uid));
  eraseLocal();
  return n;
}
// Supprime une séance / une entrée du journal (appareil + compte)
export async function deleteSession(id: string | number): Promise<void> {
  const c = ready() ?? (await loadData());
  c.sessions = c.sessions.filter((s) => String(s.id) !== String(id));
  LS.set(key(), c);
  await push((p) => {
    p.del[String(id)] = stamp();
    Reflect.deleteProperty(p.put, String(id));
  });
}
export async function deleteJournal(day: string): Promise<void> {
  const c = ready() ?? (await loadData());
  c.journal = (c.journal || []).filter((j) => j.day !== day);
  LS.set(key(), c);
  await pushUser('journal');
}

// ---------- Code clinicien : recherche avec délai ----------
/** → { rx } | { error: 'notfound' | 'network' } ; en cas d'échec, le code en attente est effacé. */
export async function lookupRx(
  code: string,
  getter: (code: string) => Promise<CloudDoc | null> = getRx,
  timeoutMs = 12000,
): Promise<{ rx: CloudDoc } | { error: 'notfound' | 'network'; cause?: unknown }> {
  let tm: ReturnType<typeof setTimeout> | undefined;
  try {
    const rx = await Promise.race([
      getter(code),
      new Promise<never>((_, rej) => {
        tm = setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'deadline-exceeded' })), timeoutMs);
      }),
    ]);
    clearTimeout(tm);
    if (rx) return { rx };
    clearPendingRx();
    return { error: 'notfound' };
  } catch (e) {
    clearTimeout(tm);
    clearPendingRx();
    return { error: isNetworkError(e) ? 'network' : 'notfound', cause: e };
  }
}

// ---------- Prescriptions du clinicien ----------
// rx/{code} : programme préparé par un clinicien (aucune donnée nominative du patient)
// rx/{code}/progress/{uidPatient} : résumé que le patient choisit de partager
const ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const newCode = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ALPHA[b % ALPHA.length]).join('');
export const fmtCode = (c: string | null | undefined): string | null | undefined =>
  c && c.length === 6 ? c.slice(0, 3) + '-' + c.slice(3) : c;
export const cleanCode = (c: unknown): string =>
  String(c || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

const b64e = (o: unknown): string =>
  btoa(unescape(encodeURIComponent(JSON.stringify(o))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const b64d = (s: string): CloudDoc =>
  JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))));

// Lien patient : la langue choisie par le clinicien suit le lien (affichée dès la page de connexion)
export const rxLink = (ref: string, lang?: string | null): string =>
  `${CONFIG.siteUrl}/#/rx/${ref}${lang ? '/' + lang : ''}`;
const LOCAL_RX = 'mobilis.myRx';
type LocalRx = CloudDoc & { localId?: string };
const localRxList = (): LocalRx[] => {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_RX) || '[]') as LocalRx[];
  } catch {
    return [];
  }
};

/** Programme du clinicien tel que manipulé par l'éditeur (champs connus ; les autres sont conservés). */
export interface Rx {
  ai?: RxAi | null | undefined;
  localId?: string | undefined;
  code?: string | null | undefined;
  version?: number | undefined;
  created?: number | null | undefined;
  updated?: number | undefined;
  lang?: string | undefined;
  label?: string | undefined;
  archived?: boolean | undefined;
  [key: string]: unknown;
}

// Accès IA partagé d'un programme : on ne garde que les champs connus. Mode « key » : la clé voyage dans le programme.
export function cleanAI(a: RxAi | null | undefined): RxAi | null {
  if (!a || !a.mode) return null;
  const cap = Math.max(0, Math.min(1000, Math.round(+(a.cap as number)) || 0));
  const o: RxAi = {
    mode: a.mode === 'proxy' ? 'proxy' : 'key',
    cap,
    until: /^\d{4}-\d{2}-\d{2}$/.test(a.until || '') ? a.until : '',
  };
  if (o.mode === 'proxy') {
    o.proxy = String(a.proxy || '').trim();
    o.token = String(a.token || '').trim();
    if (!o.proxy) return null;
  } else {
    o.key = String(a.key || '').trim();
    if (!o.key) return null;
  }
  return o;
}
// Canal de partage : avec un compte, le programme est stocké (Firestore) et le lien ne porte que le code → la clé ne figure jamais dans l'URL.
// Sans compte, tout le programme est dans le lien : une clé partagée y serait lisible (avertissement au clinicien).
export const rxShareInfo = (
  rx: { ai?: RxAi | null | undefined } | null | undefined,
  cloudMode: boolean,
): { channel: 'code' | 'link'; keyInLink: boolean } => ({
  channel: cloudMode ? 'code' : 'link',
  keyInLink: !cloudMode && !!(rx?.ai && rx.ai.mode !== 'proxy' && rx.ai.key),
});

export async function saveRx(rx: Rx) {
  rx = { ...rx, ai: cleanAI(rx.ai) };
  // Avec un compte : code court stocké dans Firestore. Sans compte : tout le programme voyage dans le lien
  // (et une copie reste sur l'appareil du clinicien pour le renvoyer ou le tester).
  if (!isCloud()) {
    const id = rx.localId || 'L' + Date.now().toString(36);
    const data: Rx = {
      ...rx,
      code: null,
      localId: id,
      version: (rx.version || 0) + 1,
      updated: Date.now(),
      created: rx.created || Date.now(),
    };
    const packed = '~' + b64e({ ...data, localId: undefined });
    data['packed'] = packed;
    try {
      localStorage.setItem(
        LOCAL_RX,
        JSON.stringify([data, ...localRxList().filter((x) => x.localId !== id)].slice(0, 50)),
      );
    } catch {
      /* stockage indisponible */
    }
    return { code: null, link: rxLink(packed, rx.lang), data, ...rxShareInfo(data, false) };
  }
  const code = rx.code || newCode();
  const data: Rx = { ...rx, code, by: (user as AppUser).uid, version: (rx.version || 0) + 1, updated: Date.now() };
  if (!rx.created) data.created = Date.now();
  await cloud.putRx(code, data);
  return { code, link: rxLink(code, rx.lang), data, ...rxShareInfo(data, true) };
}

export async function getRx(codeOrPacked: string): Promise<CloudDoc | null> {
  if (String(codeOrPacked).startsWith('~')) return b64d(String(codeOrPacked).slice(1));
  return cloud.getRx(cleanCode(codeOrPacked));
}

// Gestion des programmes : archiver (sans changer la version, donc sans notifier les patients), supprimer, dupliquer
const writeLocalRx = (list: unknown[]): void => {
  try {
    localStorage.setItem(LOCAL_RX, JSON.stringify(list));
  } catch {
    /* stockage indisponible */
  }
};
export async function setRxArchived(rx: Rx, archived: boolean): Promise<void> {
  if (rx.code && isCloud()) {
    await cloud.patchRx(rx.code, { archived: !!archived });
    return;
  }
  writeLocalRx(localRxList().map((x) => (x.localId === rx.localId ? { ...x, archived: !!archived } : x)));
}
export async function deleteRx(rx: Rx): Promise<void> {
  if (rx.code && isCloud()) {
    await cloud.removeRx(rx.code, (user as AppUser).uid);
    return;
  }
  writeLocalRx(localRxList().filter((x) => x.localId !== rx.localId));
}
// Copie d'un programme (nouveau code ou nouveau lien) : jamais envoyée avant que le clinicien la partage
export async function duplicateRx(rx: Rx, suffix = '') {
  const { code, localId, packed, version, created, updated, by, archived, patients, ...rest } = rx;
  void [code, localId, packed, version, created, updated, by, archived, patients];
  return saveRx({ ...rest, label: ((rx.label || '') + suffix).trim(), version: 0, created: null });
}
/** Sauvegarde : programmes gardés sur l'appareil, sans accès IA (clé, jeton) ni lien, qui le contient. */
export const exportLocalRx = (): LocalRx[] =>
  localRxList().map(({ ai, packed, ...rx }) => {
    void [ai, packed];
    return rx;
  });
/** Restauration : ajoute les programmes absents ou plus récents, et refait leur lien. */
export function importLocalRx(raw: unknown): number {
  if (!Array.isArray(raw)) return 0;
  const cur = new Map(localRxList().map((x) => [x.localId, x]));
  let n = 0;
  for (const x of raw as (LocalRx | null)[]) {
    if (!x || typeof x !== 'object' || typeof x.localId !== 'string' || !Array.isArray(x['ids'])) continue;
    const prev = cur.get(x.localId);
    if (prev && (Number(prev['updated']) || 0) >= (Number(x['updated']) || 0)) continue;
    const rx: LocalRx = { ...x, ai: null };
    cur.set(x.localId, { ...rx, packed: '~' + b64e({ ...rx, localId: undefined, packed: undefined }) });
    n++;
  }
  if (n) writeLocalRx([...cur.values()].sort((a, b) => (Number(b['updated']) || 0) - (Number(a['updated']) || 0)));
  return n;
}
export const getLocalRx = (id: string): LocalRx | null => localRxList().find((x) => x.localId === id) || null;
export async function listMyRx(): Promise<CloudDoc[]> {
  if (!isCloud()) return localRxList().map((x) => ({ ...x, patients: [] }));
  return cloud.listRx((user as AppUser).uid);
}

/**
 * Envoie le résumé partagé (il REMPLACE le précédent). `true` seulement si le serveur l'a reçu ; sinon `progressPending`
 * reste vrai et l'app le renvoie, recalculé, dès que possible. Hors ligne : rien n'est mis en file (il serait périmé).
 * `report` : rapport envoyé à la demande du patient, permis sans partage automatique.
 */
export async function pushProgress(
  code: string | null | undefined,
  summary: CloudDoc,
  { waitMs = ACK_WAIT_MS, report = false }: { waitMs?: number; report?: boolean } = {},
): Promise<boolean> {
  if (!isCloud() || !code) return false;
  const uid = (user as AppUser).uid;
  const at = stamp();
  editPending(uid, (p) => void (p.progress = at));
  if (globalThis.navigator?.onLine === false) return false;
  const epoch = shareEpoch;
  let sent = false;
  const send = async (): Promise<void> => {
    const current = (): boolean => epoch === shareEpoch && user?.uid === uid;
    // Autre appareil : partage coupé ou programme changé depuis ? Illisible : rien n'est envoyé.
    const c = cache;
    const d = await cloud.readUserDoc(uid);
    if (!c || c !== cache || !current()) return;
    if (!d && LS.get<boolean>(SEEN + uid, false)) return forgetDeleted(uid);
    if (adoptConsent(uid, c, c.profile, d)) await pushUser('profile');
    const online = d?.['profile'] as StoredProfile | undefined;
    const elsewhere = !!online && !readPending(uid).profile && cleanCode(online.rxCode) !== cleanCode(code);
    if (!current() || elsewhere || (!report && !sharingWith(code))) {
      editPending(uid, (p) => void Reflect.deleteProperty(p, 'progress'));
      return;
    }
    if (rememberShared(uid, [code]) || !savedCodes.has(uid + code)) {
      await cloud.mergeUser(uid, { sharedCodes: sharedCodes(uid) }); // avant l'envoi : jamais de fiche oubliée
      savedCodes.add(uid + code);
    }
    // Retrait précédent pas encore fait (partage redonné) : d'abord l'effacer, puis envoyer
    const old = readPending(uid).unshare?.[code];
    if (old) await cloud.removeShared(code, uid);
    if (!current()) return;
    if (old)
      editPending(uid, (p) => {
        if (p.unshare?.[code] === old) Reflect.deleteProperty(p.unshare, code);
      });
    await cloud.putProgress(code, uid, summary);
    if (!current()) {
      // Partage retiré (ou compte supprimé) pendant l'envoi : la fiche vient peut-être d'être recréée, on la retire
      if (user?.uid === uid && sharingWith(code)) return;
      await cloud.removeShared(code, uid).catch((e: unknown) => {
        editPending(uid, (p) => void (p.unshare = { ...p.unshare, [code]: stamp() }));
        throw e;
      });
      return;
    }
    sent = true;
    editPending(uid, (p) => {
      if (p.progress === at) Reflect.deleteProperty(p, 'progress');
    });
  };
  await settle(
    send().catch((e: unknown) => console.warn('Partage du suivi impossible', e)),
    waitMs,
  );
  return sent;
}
const savedCodes = new Set<string>();
const sharingWith = (code: string): boolean =>
  cleanCode(cache?.profile?.rxCode) === cleanCode(code) && cache?.profile?.['shareProgress'] === true;
/** Un résumé attend d'être renvoyé au clinicien. */
export const progressPending = (): boolean => isCloud() && !!readPending((user as AppUser).uid).progress;
/** Le patient ne partage plus : plus rien à renvoyer. */
export function dropPendingProgress(): void {
  if (isCloud()) editPending((user as AppUser).uid, (p) => void Reflect.deleteProperty(p, 'progress'));
}
