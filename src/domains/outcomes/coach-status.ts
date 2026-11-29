// État du coach IA (amplitude + exercices) : actif ou inactif, et POURQUOI. Fonction pure : les entrées sont lues par
// src/ui/compat/coach-status.ts (clé, réglages, réseau, santé des appels). Un coach inactif doit toujours se voir à l'écran.

export type CoachInactiveReason =
  | 'noKey' // ni clé personnelle ni accès partagé du clinicien
  | 'off' // réglage « Coach IA en direct » désactivé
  | 'offline' // pas de réseau
  | 'quota' // plafond d'appels du clinicien atteint (ou quota Gemini épuisé)
  | 'keyRejected' // clé refusée par Gemini
  | 'netError' // erreur réseau récente
  | 'voiceOff'; // voix du coach coupée (réglage Voix) : le texte s'affiche, rien n'est dit

export interface CoachStatusInput {
  hasKey: boolean;
  /** Accès partagé du clinicien atteint son plafond du jour (la clé ne sert plus). */
  capped: boolean;
  /** Réglage « Coach IA en direct » (vrai par défaut tant que le patient n'a pas choisi). */
  liveAI: boolean;
  online: boolean;
  failure: 'quota' | 'auth' | 'network' | null;
  imageConsent: boolean;
  voiceOn: boolean;
}

export interface CoachStatus {
  active: boolean;
  reason: CoachInactiveReason | null;
  /** Actif mais sans consentement image : le coach se fonde sur les angles mesurés seulement. */
  anglesOnly: boolean;
}

export function coachStatus(i: CoachStatusInput): CoachStatus {
  const no = (reason: CoachInactiveReason): CoachStatus => ({ active: false, reason, anglesOnly: false });
  if (!i.hasKey) return no(i.capped ? 'quota' : 'noKey');
  if (!i.liveAI) return no('off');
  if (!i.online) return no('offline');
  if (i.failure === 'quota') return no('quota');
  if (i.failure === 'auth') return no('keyRejected');
  if (i.failure === 'network') return no('netError');
  if (!i.voiceOn) return no('voiceOff');
  return { active: true, reason: null, anglesOnly: !i.imageConsent };
}

/** Clé de message i18n du libellé court d'un état. */
export function coachStatusKey(s: CoachStatus): string {
  if (s.active) return s.anglesOnly ? 'cs_activeAngles' : 'cs_active';
  return `cs_${s.reason}`;
}
