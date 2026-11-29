// Lit l'état réel du coach IA (clé, réglage, réseau, quota, erreurs récentes, consentement, voix) pour l'afficher.
import { type CoachStatus, type CoachStatusInput, coachStatus } from '../../domains/outcomes/coach-status.ts';
import { recentAiFailure } from '../../services/ai/gemini/health.ts';
import {
  aiCapReached,
  aiKey,
  imageConsent,
  liveAIOn,
  settings,
  sharedAIActive,
} from '../../services/db/local/settings.ts';

export function coachStatusInput(): CoachStatusInput {
  const s = settings();
  return {
    hasKey: !!aiKey(),
    capped: !s.geminiKey && !!sharedAIActive(s) && aiCapReached(s),
    liveAI: liveAIOn(s),
    online: typeof navigator === 'undefined' || navigator.onLine !== false,
    failure: recentAiFailure(),
    imageConsent: imageConsent(s),
    voiceOn: s.voice !== 'off',
  };
}
export const currentCoachStatus = (): CoachStatus => coachStatus(coachStatusInput());
