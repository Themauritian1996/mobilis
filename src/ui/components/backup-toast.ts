import { t } from '../../core/i18n/engine.ts';
import type { BackupReport } from '../../services/db/backup.ts';

/** Compte rendu d'une restauration : séances, dossiers cliniques, éléments ignorés. */
export const backupToast = (r: BackupReport): string =>
  [
    t('bkOk', { n: r.sessions }),
    r.records.restored ? t('bkRecords', { n: r.records.restored }) : '',
    r.records.skipped ? t('bkRecordsSkip', { n: r.records.skipped }) : '',
  ]
    .filter(Boolean)
    .join(' ');
