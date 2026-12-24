/**
 * Adaptateur Firestore — voir services/auth/firebase/index.ts (même règle d'isolement de Firebase).
 *  - createFirestoreDatabase : `DatabasePort` générique (collections de la v2).
 *  - createLegacyCloudRepo : documents de la v1.15, formes INCHANGÉES : `users/{uid}` (profil, journal, updated),
 *    `users/{uid}/sessions/{id}`, `rx/{code}` (programmes du clinicien), `rx/{code}/progress/{uid}` (suivi partagé).
 */
import type { CollectionMap } from '../../../core/types/clinical.ts';
import { AppError } from '../../../core/errors.ts';
import type { FirebaseLoader } from '../../auth/firebase/sdk.ts';
import { isNetworkError } from '../errors.ts';
import type { DatabasePort } from '../port.ts';

/** Document Firestore tel que lu : objet JSON quelconque (les clés sont celles écrites par l'app). */
export type CloudDoc = Record<string, unknown>;

/**
 * Forme acceptée par Firestore : `setDoc` REFUSE tout le document dès qu'un champ imbriqué vaut `undefined`
 * (l'écriture était alors perdue en silence). Même forme que la copie locale (JSON) : champs `undefined` omis.
 */
const clean = <T extends object>(doc: T): T => JSON.parse(JSON.stringify(doc)) as T;

export function createFirestoreDatabase(load: FirebaseLoader): DatabasePort {
  return {
    async get(col, id) {
      const { db, m } = await load();
      const snap = await m.getDoc(m.doc(db, col, id));
      return snap.exists() ? (snap.data() as unknown as CollectionMap[typeof col]) : null;
    },
    async set(col, id, doc) {
      const { db, m } = await load();
      await m.setDoc(m.doc(db, col, id), doc);
    },
    async remove(col, id) {
      const { db, m } = await load();
      await m.deleteDoc(m.doc(db, col, id));
    },
    async query(col, where = []) {
      const { db, m } = await load();
      const q = m.query(m.collection(db, col), ...where.map((w) => m.where(w.field, w.op, w.value)));
      const qs = await m.getDocs(q);
      return qs.docs.map((d) => d.data() as unknown as CollectionMap[typeof col]);
    },
    watch(col, id, cb) {
      // Le bundle Firebase local n'expose pas les écoutes en temps réel (onSnapshot) : lecture unique à l'abonnement.
      let active = true;
      void this.get(col, id).then(
        (d) => {
          if (active) cb(d);
        },
        (e: unknown) => {
          throw new AppError('db_watch_failed', `Lecture de ${col}/${id} impossible`, { cause: e });
        },
      );
      return () => {
        active = false;
      };
    },
  };
}

/** Accès aux documents de la v1.15. Chaque méthode correspond à un appel Firestore de www/js/store.js. */
export interface LegacyCloudRepo {
  /** `users/{uid}` + `users/{uid}/sessions` triées par date. */
  readUser(uid: string): Promise<{ user: CloudDoc | null; sessions: CloudDoc[] }>;
  /**
   * `stampedAt` = `updated` : écrit par la 2.1 ou plus (sinon, dernière écriture d'un appareil resté en 2.0, voir store.ts).
   * Remplace dans `users/{uid}` les champs de premier niveau de `patch` (ajoute `updated: Date.now()`), sans toucher aux
   * autres. Pas de `merge: true` : il fusionne aussi les objets imbriqués, donc une clé retirée du profil (remplacement
   * annulé, réglage réinitialisé, jour déplacé…) resterait en ligne et reviendrait au rechargement.
   */
  mergeUser(uid: string, patch: CloudDoc): Promise<void>;
  putSession(uid: string, session: CloudDoc & { id: string }): Promise<void>;
  removeSession(uid: string, id: string): Promise<void>;
  /** Retire ce que le patient partage avec l'auteur du programme : suivi et demande de transmission v2 (règles : patient). */
  removeShared(code: string, uid: string): Promise<number>;
  /** Document `users/{uid}` seul (null : absent). Lève une erreur hors ligne. */
  readUserDoc(uid: string): Promise<CloudDoc | null>;
  /** `rxCodes` : tous les programmes avec lesquels le compte a pu partager. Supprime profil, séances, suivis partagés et programmes créés par ce compte. Retourne le nombre de documents supprimés. */
  deleteAccount(uid: string, rxCodes: string | readonly string[] | null | undefined): Promise<number>;
  getRx(code: string): Promise<CloudDoc | null>;
  putRx(code: string, data: CloudDoc): Promise<void>;
  patchRx(code: string, patch: CloudDoc): Promise<void>;
  /** Supprime le programme ; avec `by`, aussi les demandes de transmission v2 qui lui sont adressées. */
  removeRx(code: string, by?: string): Promise<void>;
  /** Programmes créés par ce compte, du plus récent au plus ancien, avec le suivi partagé par les patients (`patients`). */
  listRx(uid: string): Promise<CloudDoc[]>;
  putProgress(code: string, uid: string, summary: CloudDoc): Promise<void>;
}

export function createLegacyCloudRepo(load: FirebaseLoader): LegacyCloudRepo {
  // v2 : demandes de transmission adressées à `by` pour le programme `code` (noms de patients) — supprimées avec le
  // programme. Échec autre que réseau (règles v1 seules) : ignoré, comme pour le suivi.
  const removeLinks = async (code: string, by: string): Promise<number> => {
    const { db, m } = await load();
    let n = 0;
    try {
      const ls = await m.getDocs(m.query(m.collection(db, 'rx', code, 'links'), m.where('by', '==', by)));
      for (const l of ls.docs) {
        await m.deleteDoc(l.ref);
        n++;
      }
    } catch (e) {
      if (isNetworkError(e)) throw e;
    }
    return n;
  };
  const removeShared = async (code: string, uid: string): Promise<number> => {
    const { db, m } = await load();
    let n = 0;
    for (const sub of ['progress', 'links']) {
      try {
        await m.deleteDoc(m.doc(db, 'rx', code, sub, uid));
        if (sub === 'progress') n++;
      } catch (e) {
        if (isNetworkError(e)) throw e;
        if (sub === 'progress') console.warn('Suivi partagé non supprimé', e);
      }
    }
    return n;
  };
  return {
    removeShared,
    async readUserDoc(uid) {
      const { db, m } = await load();
      const snap = await m.getDoc(m.doc(db, 'users', uid));
      return snap.exists() ? snap.data() : null;
    },
    async readUser(uid) {
      const { db, m } = await load();
      const snap = await m.getDoc(m.doc(db, 'users', uid));
      const user = snap.exists() ? snap.data() : null;
      const qs = await m.getDocs(m.query(m.collection(db, 'users', uid, 'sessions'), m.orderBy('date')));
      // Liste vide « hors ligne » : ne jamais la prendre pour « tout supprimé »
      if (qs.metadata?.fromCache)
        throw Object.assign(new Error('Séances illisibles hors ligne'), { code: 'unavailable' });
      return { user, sessions: qs.docs.map((d) => d.data()) };
    },
    async mergeUser(uid, patch) {
      const { db, m } = await load();
      const now = Date.now();
      const doc = clean({ ...patch, updated: now, stampedAt: now });
      await m.setDoc(m.doc(db, 'users', uid), doc, { mergeFields: Object.keys(doc) });
    },
    async putSession(uid, session) {
      const { db, m } = await load();
      await m.setDoc(m.doc(db, 'users', uid, 'sessions', session.id), clean(session));
    },
    async removeSession(uid, id) {
      const { db, m } = await load();
      await m.deleteDoc(m.doc(db, 'users', uid, 'sessions', id));
    },
    async deleteAccount(uid, rxCodes) {
      const { db, m } = await load();
      let n = 0;
      for (const code of new Set([rxCodes ?? []].flat())) n += await removeShared(code, uid);
      const qs = await m.getDocs(m.collection(db, 'users', uid, 'sessions'));
      for (const d of qs.docs) {
        await m.deleteDoc(d.ref);
        n++;
      }
      try {
        const mine = await m.getDocs(m.query(m.collection(db, 'rx'), m.where('by', '==', uid)));
        for (const d of mine.docs) {
          const code = d.id;
          try {
            const ps = await m.getDocs(m.collection(db, 'rx', code, 'progress'));
            for (const p of ps.docs) {
              await m.deleteDoc(p.ref);
              n++;
            }
          } catch {
            /* suivi illisible : le programme est quand même supprimé */
          }
          n += await removeLinks(code, uid);
          await m.deleteDoc(d.ref);
          n++;
        }
      } catch (e) {
        if (isNetworkError(e)) throw e;
      }
      await m.deleteDoc(m.doc(db, 'users', uid));
      n++;
      return n;
    },
    async getRx(code) {
      const { db, m } = await load();
      const snap = await m.getDoc(m.doc(db, 'rx', code));
      return snap.exists() ? snap.data() : null;
    },
    async putRx(code, data) {
      const { db, m } = await load();
      await m.setDoc(m.doc(db, 'rx', code), clean(data));
    },
    async patchRx(code, patch) {
      const { db, m } = await load();
      await m.setDoc(m.doc(db, 'rx', code), patch, { merge: true });
    },
    async removeRx(code, by) {
      const { db, m } = await load();
      if (by) await removeLinks(code, by);
      await m.deleteDoc(m.doc(db, 'rx', code));
    },
    async listRx(uid) {
      const { db, m } = await load();
      const qs = await m.getDocs(m.query(m.collection(db, 'rx'), m.where('by', '==', uid)));
      const list = qs.docs
        .map((d) => d.data())
        .sort((a, b) => ((b['updated'] as number) || 0) - ((a['updated'] as number) || 0));
      for (const rx of list) {
        try {
          const ps = await m.getDocs(m.collection(db, 'rx', rx['code'] as string, 'progress'));
          rx['patients'] = ps.docs.map((d) => d.data());
        } catch {
          rx['patients'] = [];
        }
      }
      return list;
    },
    async putProgress(code, uid, summary) {
      const { db, m } = await load();
      await m.setDoc(m.doc(db, 'rx', code, 'progress', uid), clean({ ...summary, uid, updated: Date.now() }));
    },
  };
}
