// Branchement du coach en direct (services/ai/gemini/live.ts) : la séance (train.ts) l'importe via www/js/live.js.
// Cette couche ajoute, depuis le domaine, la fiche EXACTE de l'exercice (bibliothèque : nom, description clinique, points clés,
// critères de validité, précisions) + les règles « ne rien affirmer hors données », et le contrôle local du texte renvoyé.
// Les services n'importent pas les domaines : tout passe par `LiveContext.brief` / `LiveContext.verify`.
import {
  GROUNDING_RULES,
  exerciseBrief,
  exerciseSection,
  factsOf,
  verifyCoachText,
  verdictFromRepRecord,
  type ExerciseLike,
} from '../../domains/rehab/coach-context.ts';
import {
  startLiveCoach as startServiceLiveCoach,
  type LiveCoach,
  type LiveContext,
  type LiveOptions,
} from '../../services/ai/gemini/live.ts';
import { METRIC_INFO } from '../../vision/rep-tracker.ts';

export * from '../../services/ai/gemini/live.ts';
export { verdictFromRepRecord };

/** Ajoute la fiche exacte de l'exercice et le contrôle du texte à un contexte de coach en direct. */
export function enrichLiveContext(c: LiveContext): LiveContext {
  if (c.brief || !c.ex) return c;
  const brief = exerciseBrief(
    c.ex as unknown as ExerciseLike,
    c.exercise,
    METRIC_INFO as Readonly<Record<string, string>>,
    c.plane ?? null,
  );
  // Le coach en direct ne cite jamais de numéro de répétition (le compteur de l'app compte) : aucune n'est « citable ».
  const facts = factsOf({ brief, reps: [] });
  return {
    ...c,
    brief: `${exerciseSection(brief, { plane: c.plane, painLimit: Number(c.painLimit) })}\n${GROUNDING_RULES}`,
    verify: (text, last) => {
      const v = verifyCoachText(text, facts, { lastVerdict: last, maxSentences: 2, maxWords: 30 });
      return { ok: v.ok, text: v.text };
    },
  };
}

export function startLiveCoach(o: LiveOptions): LiveCoach {
  return startServiceLiveCoach({ ...o, context: enrichLiveContext(o.context) });
}
