import { t } from '../../core/i18n/engine.ts';
import { backupOrigin, type AppUser } from '../../services/db/store.ts';
import { confirmSheet } from './sheet.ts';

/**
 * Avant toute fusion : une sauvegarde d'un autre compte demande un accord explicite. → options d'import, ou null si refusé.
 * `to` : compte qui recevra les données. Lève une erreur si le fichier est illisible.
 */
export async function confirmBackup(text: string, to: AppUser | null): Promise<{ otherAccount: boolean } | null> {
  const { same, from } = backupOrigin(text, to);
  if (same) return { otherAccount: false };
  const ok = await confirmSheet({
    title: t('bkOtherT'),
    text: t('bkOtherD', { from: from ?? t('bkOtherNone') }),
    ok: t('bkOtherOk'),
  });
  return ok ? { otherAccount: true } : null;
}
