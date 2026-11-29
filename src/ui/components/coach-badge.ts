// Pastille « Coach IA : actif / inactif — raison » des écrans d'exercice et d'amplitude, avec lien vers le réglage (Profil).
import { t } from '../../../www/js/i18n.js';
import { coachStatus, coachStatusKey, type CoachStatus } from '../../domains/outcomes/coach-status.ts';
import { coachStatusInput } from '../compat/coach-status.ts';

/** Texte et état de la pastille ; `liveError` : le direct (WebSocket) a échoué même si la clé est là. */
export function coachBadgeState(liveError = false): { status: CoachStatus; text: string } {
  const i = coachStatusInput();
  const status = coachStatus(liveError && !i.failure ? { ...i, failure: 'network' } : i);
  return { status, text: t(coachStatusKey(status)) };
}

/** Peint la pastille dans `el` (lien vers `#/profile`, annoncée aux lecteurs d'écran). */
export function paintCoachBadge(el: HTMLElement, liveError = false): void {
  const { status, text } = coachBadgeState(liveError);
  el.className = `coach-badge ${status.active ? (status.anglesOnly ? 'warn' : 'on') : 'off'}`;
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.textContent = '';
  const s = document.createElement('span');
  s.textContent = text;
  el.appendChild(s);
  if (!status.active || status.anglesOnly) {
    const a = document.createElement('a');
    a.href = '#/profile';
    a.textContent = t('cs_settings');
    el.appendChild(a);
  }
}

/** Pastille vivante : repeinte toutes les 2,5 s et au changement de réseau ; retourne l'arrêt. */
export function mountCoachBadge(el: HTMLElement, liveError: () => boolean = () => false): () => void {
  const paint = (): void => paintCoachBadge(el, liveError());
  paint();
  const id = setInterval(paint, 2500);
  window.addEventListener('online', paint);
  window.addEventListener('offline', paint);
  return () => {
    clearInterval(id);
    window.removeEventListener('online', paint);
    window.removeEventListener('offline', paint);
  };
}
