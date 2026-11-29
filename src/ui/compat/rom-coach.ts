// Branchement du coach vocal d'amplitude (domains/outcomes/rom-coach.ts) sur Gemini (services/ai/gemini).
// Consentement image : une image n'est jointe que si l'utilisateur y a consenti (imageConsent) ; sans consentement, le coach
// reste actif et se fonde UNIQUEMENT sur les angles mesurés (texte seul).
import { type RomBrief, type RomStage, romPrompt } from '../../domains/outcomes/rom-coach.ts';
import { gemini, langLine } from '../../services/ai/gemini/index.ts';
import { aiKey, imageConsent, liveAIOn, settings } from '../../services/db/local/settings.ts';

/** Coach IA d'amplitude actif : une clé (ou l'accès partagé) ET le réglage « Coach IA en direct » du profil. */
export const romCoachEnabled = (): boolean =>
  !!aiKey() && liveAIOn(settings()) && (typeof navigator === 'undefined' || navigator.onLine !== false);

/** Interroge Gemini pour un moment du coach d'amplitude ; l'image (JPEG base64) n'est envoyée qu'avec le consentement. */
export async function askRomCoach(
  stage: RomStage,
  brief: RomBrief,
  data: string,
  imageB64: string | null,
  ask: typeof gemini = gemini,
): Promise<string> {
  const img = imageConsent() ? imageB64 : null;
  const p = romPrompt(stage, brief, data, !!img);
  return ask({
    key: aiKey(),
    sys: `${p.system} ${langLine()}`,
    parts: img ? [{ text: p.text }, { inline_data: { mime_type: 'image/jpeg', data: img } }] : [{ text: p.text }],
    maxTokens: stage === 'result' ? 110 : 60,
    temperature: 0.3,
    timeout: stage === 'result' ? 9000 : 7000,
  });
}
