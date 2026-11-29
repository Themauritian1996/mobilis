// Réglages du volet utilisés par l'écran Profil : drapeau `gait` (clinicien) et effacement Loi 25.
import { AppError } from '../../../core/errors.ts';
import { FLAGS_STORAGE_KEY } from '../../../platform/flags.ts';
import { createBrowserKeyValueStore } from '../../../platform/storage.ts';
import { accountRecords } from '../../../services/db/records-install.ts';
import { browserRecordsKv } from '../../../services/db/records-account.ts';
import { isNetworkError } from '../../../services/db/errors.ts';
import { RECORDS_KEY_PREFIX, type RecordsKv } from '../../../services/db/local/records-kv.ts';

/** Enregistre le drapeau `gait` dans `mobilis.flags` (les autres drapeaux enregistrés sont conservés). */
export function setGaitFlag(on: boolean): void {
  const kv = createBrowserKeyValueStore();
  let saved: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(kv.get(FLAGS_STORAGE_KEY) ?? '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) saved = v as Record<string, unknown>;
  } catch {
    saved = {};
  }
  kv.set(FLAGS_STORAGE_KEY, JSON.stringify({ ...saved, gait: on }));
}

/** Code d'erreur : la suppression en ligne des dossiers v2 a échoué (autre cause que le réseau). */
export const ERASE_ONLINE_FAILED = 'records_erase_online_failed';

export interface EraseDeps {
  readonly eraseMine: ((o: { remote: boolean }) => Promise<unknown>) | null;
  /** Magasin des dossiers de l'appareil (toutes portées : comptes, `local`, `anon`). */
  readonly kv: RecordsKv;
  /** localStorage (notes d'étude legacy, demande de transmission mémorisée). */
  readonly storage: Pick<Storage, 'length' | 'key' | 'removeItem'> | undefined;
}

/** Préfixes localStorage effacés avec l'appareil (Loi 25, audit #24). */
export const DEVICE_PREFIXES = ['mobilis.research.notes.', 'mobilis.v2link.'] as const;

/**
 * Cœur testable de `eraseRecordsForErase`.
 *  - En ligne (« Supprimer mes données en ligne ») : erreur réseau → relancée (rien n'est effacé) ; autre erreur
 *    (permission refusée…) → `AppError(ERASE_ONLINE_FAILED)` : l'écran l'annonce et N'efface rien d'autre, pour que
 *    l'utilisateur puisse réessayer (audit #11 : avant, l'échec était seulement journalisé).
 *  - Appareil (« Effacer l'appareil ») : tous les dossiers v2 de l'appareil, quelle que soit la portée, et les notes
 *    d'étude locales.
 */
export async function eraseRecordsWith(d: EraseDeps, { remote }: { remote: boolean }): Promise<void> {
  if (remote) {
    if (!d.eraseMine) return;
    try {
      await d.eraseMine({ remote: true });
    } catch (e) {
      const cause = (e as { cause?: unknown }).cause ?? e;
      if (isNetworkError(cause)) throw e;
      throw new AppError(ERASE_ONLINE_FAILED, 'Suppression en ligne des dossiers cliniques impossible', { cause: e });
    }
    return;
  }
  if (d.eraseMine) await d.eraseMine({ remote: false }).catch(() => undefined);
  for (const [k] of await d.kv.entries(RECORDS_KEY_PREFIX)) await d.kv.remove(k);
  const s = d.storage;
  if (s) {
    const keys: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k && DEVICE_PREFIXES.some((p) => k.startsWith(p))) keys.push(k);
    }
    for (const k of keys) s.removeItem(k);
  }
}

/** Appelé par « Effacer les données de l'appareil » et « Supprimer mes données en ligne » (Loi 25). */
export async function eraseRecordsForErase({ remote }: { remote: boolean }): Promise<void> {
  const r = accountRecords();
  let storage: Storage | undefined;
  try {
    storage = globalThis.localStorage;
  } catch {
    storage = undefined;
  }
  await eraseRecordsWith({ eraseMine: r ? (o) => r.eraseMine(o) : null, kv: browserRecordsKv(), storage }, { remote });
}
