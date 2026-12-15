/** Charge www/css/treatment.css au premier rendu via l'utilitaire commun des volets v2. */
import { ensureFeatureCss } from '../feature-css.ts';

export function ensureCss(): void {
  ensureFeatureCss('treatment');
}
