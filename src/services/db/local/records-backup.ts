/**
 * Section « records » du fichier de sauvegarde : dossiers cliniques v2 du compte (documents possédés seulement ; ceux
 * partagés par un autre compte se resynchronisent). DONNÉES DE SANTÉ NON CHIFFRÉES : le fichier ne quitte l'appareil que
 * par l'action explicite de l'utilisateur, avec l'avertissement `bkHealth` à l'écran. Pur (aucun accès au stockage).
 */
import type { CollectionName } from '../../../core/types/clinical.ts';
import { CURRENT_RECORD_VERSION, RECORD_COLLECTIONS, migrateRecord, recordVersion } from './record-schemas.ts';

export const RECORDS_BACKUP_VERSION = 1;

export interface BackupRecord {
  readonly col: CollectionName;
  readonly doc: Readonly<Record<string, unknown>>;
}
export interface RecordsBackup {
  readonly v: typeof RECORDS_BACKUP_VERSION;
  /** Compte d'origine : uid en ligne, `local` ou `anon` (appareil sans compte). */
  readonly uid: string;
  /** Module clinique activé par l'utilisateur sur l'appareil d'origine. */
  readonly gait?: boolean;
  readonly docs: readonly BackupRecord[];
}

const isCol = (s: unknown): s is CollectionName => (RECORD_COLLECTIONS as readonly unknown[]).includes(s);
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
/** Comptes « sans compte » : leurs dossiers n'appartiennent qu'à cet appareil, donc au détenteur du fichier. */
const offline = (uid: string): boolean => uid === 'local' || uid === 'anon';

/** Références au dossier personnel (`patients/<uid>`) : elles suivent le compte. */
function moveOwner(r: BackupRecord, from: string, to: string): BackupRecord {
  const doc: Record<string, unknown> = { ...r.doc, ownerUid: to };
  if (from !== to) {
    if (r.col === 'patients' && doc['id'] === from) doc['id'] = to;
    if (doc['patientId'] === from) doc['patientId'] = to;
    if (Array.isArray(doc['patientIds'])) doc['patientIds'] = doc['patientIds'].map((x) => (x === from ? to : x));
  }
  return { col: r.col, doc };
}

/**
 * Documents à restaurer dans le compte `uid`. Réattribués seulement s'ils viennent du même compte ou d'un appareil sans
 * compte ; ceux d'un autre compte en ligne, ou illisibles, sont ignorés et comptés (`skipped`).
 */
export function readRecordsBackup(raw: unknown, uid: string, now: string): { docs: BackupRecord[]; skipped: number } {
  if (!isObj(raw) || !Array.isArray(raw['docs'])) return { docs: [], skipped: 0 };
  const list: unknown[] = raw['docs'];
  const from = typeof raw['uid'] === 'string' ? raw['uid'] : '';
  if (raw['v'] !== RECORDS_BACKUP_VERSION || !from || (from !== uid && !offline(from)))
    return { docs: [], skipped: list.length };
  const docs: BackupRecord[] = [];
  for (const r of list) {
    if (!isObj(r) || !isCol(r['col']) || !isObj(r['doc'])) continue;
    const { col, doc } = r as unknown as BackupRecord;
    if (typeof doc['id'] !== 'string' || !doc['id'] || (doc['ownerUid'] ?? from) !== from) continue;
    // Version plus récente que l'app : gardé tel quel, masqué jusqu'à la mise à jour (même règle que le stockage)
    const readable = migrateRecord(col, doc, { ownerUid: from, now });
    if (!readable && recordVersion(doc) <= CURRENT_RECORD_VERSION) continue;
    docs.push(moveOwner({ col, doc: (readable ?? doc) as BackupRecord['doc'] }, from, uid));
  }
  return { docs, skipped: list.length - docs.length };
}
