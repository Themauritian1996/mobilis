/**
 * Fichier de sauvegarde complet : données du patient (store.ts), dossiers cliniques v2 et programmes du clinicien gardés
 * sur l'appareil. Les fichiers d'avant la 2.1 (sans ces sections) restent lisibles. Contient des DONNÉES DE SANTÉ non
 * chiffrées : à n'appeler que sur action explicite, avec l'avertissement affiché. Jamais de clé IA ni de jeton.
 */
import { FLAGS_STORAGE_KEY } from '../../platform/flags.ts';
import { LS } from './local/local-store.ts';
import { RECORDS_BACKUP_VERSION, readRecordsBackup, type RecordsBackup } from './local/records-backup.ts';
import { accountRecords } from './records-install.ts';
import * as store from './store.ts';

export interface BackupReport {
  sessions: number;
  journal: number;
  profile: boolean;
  /** Dossiers cliniques : restaurés, déjà présents (aussi récents ou plus), ignorés. */
  records: { restored: number; kept: number; skipped: number };
}
type Flags = Record<string, unknown>;

/** Lève une erreur si les dossiers sont illisibles : mieux vaut aucun fichier qu'un fichier incomplet pris pour complet. */
export async function exportBackup(): Promise<string> {
  const file = JSON.parse(store.exportData()) as Record<string, unknown>;
  const programs = store.exportLocalRx();
  if (programs.length) file['programs'] = programs;
  const mine = accountRecords()?.current();
  if (mine) {
    const docs = await mine.exportOwn();
    const records: RecordsBackup = {
      v: RECORDS_BACKUP_VERSION,
      uid: mine.uid,
      gait: LS.get<Flags>(FLAGS_STORAGE_KEY, {})['gait'] === true,
      docs,
    };
    if (docs.length) file['records'] = records;
  }
  return JSON.stringify(file);
}

export async function importBackup(
  text: string,
  { replaceProfile = false, otherAccount = false }: { replaceProfile?: boolean; otherAccount?: boolean } = {},
): Promise<BackupReport> {
  const base = await store.importData(text, { replaceProfile, otherAccount });
  const file = JSON.parse(text) as { records?: unknown; programs?: unknown };
  store.importLocalRx(file.programs);
  const records = { restored: 0, kept: 0, skipped: 0 };
  const mine = accountRecords()?.current();
  if (mine && file.records) {
    const { docs, skipped } = readRecordsBackup(file.records, mine.uid, new Date().toISOString());
    const r = await mine.restoreOwn(docs);
    Object.assign(records, { restored: r.restored, kept: r.kept, skipped: skipped + r.failed });
    // Nouvel appareil : le module clinique que l'utilisateur avait activé, sinon ses dossiers resteraient invisibles
    if (replaceProfile && r.restored && (file.records as RecordsBackup).gait === true)
      LS.set(FLAGS_STORAGE_KEY, { ...LS.get<Flags>(FLAGS_STORAGE_KEY, {}), gait: true });
  }
  return { ...base, records };
}
