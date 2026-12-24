// Textes bilingues { fr, en } des catalogues legacy (lus en `unknown`) → langue courante.
import { locale, tr as coreTr } from '../../../www/js/i18n.js';
import { formatDecimal } from '../../domains/outcomes/follow-up.ts';
import type { Localized } from '../../core/i18n/engine.ts';

/** Texte localisé (chaîne ou { fr, en }) → chaîne dans la langue courante. */
export const tr = (o: unknown): string => coreTr(o as string | Localized<string> | null | undefined);
/** Liste localisée ({ fr: [...], en: [...] }) → liste dans la langue courante. */
export const trList = (o: unknown): string[] => coreTr(o as Localized<readonly string[]>);
/** Nombre affiché dans la langue courante (« 5,3 » en français, « 5.3 » en anglais) : seule fonction pour les décimales. */
export const fmtNum = (x: number, max = 1, min = 0): string => formatDecimal(x, locale(), max, min);
