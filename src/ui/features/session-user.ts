// Identifiant du compte courant, partagé par tous les volets (marche, recherche, traitement, prothèses).
// Même règle que la base des dossiers (`scopeOf`, records-account.ts) : compte en ligne → uid, compte local → 'local',
// aucun compte → 'anon'. Un patient connecté a un dossier `patients` dont l'id est cet identifiant.
import { accountRecords } from '../../services/db/records-install.ts';
import { state } from '../app-state.ts';

export function currentUid(): string {
  const r = accountRecords();
  if (r) return r.current().uid;
  const u = state.user;
  return u ? (u.local ? 'local' : u.uid) : 'anon';
}
