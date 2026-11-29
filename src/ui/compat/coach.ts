// Branchement du coach de v1.15 : le domaine (src/domains/rehab/coach.ts) reçoit l'IA (services/ai/gemini) par injection.
// Couche « ui » = racine de composition pendant la migration ; remplacé par src/main.ts à l'intégration.
// Le résumé de série part avec un prompt STRUCTURÉ (fiche exacte de l'exercice + données réelles par répétition,
// domains/rehab/coach-context.ts) et le texte renvoyé est contrôlé localement avant d'être dit (domains/rehab/coach.ts).
import { buildSetPrompt } from '../../domains/rehab/coach-context.ts';
import { createCoachComments } from '../../domains/rehab/coach.ts';
import { aiCapped, askCoach } from '../../services/ai/gemini/index.ts';
import { METRIC_INFO } from '../../vision/rep-tracker.ts';

const coach = createCoachComments({
  ask: (kind, d, image) =>
    askCoach(
      kind,
      d,
      image,
      kind === 'set' ? buildSetPrompt(d, METRIC_INFO as Readonly<Record<string, string>>) : null,
    ),
  capped: aiCapped,
});
export const coachComment = coach.coachComment;
export const coachReply = coach.coachReply;
