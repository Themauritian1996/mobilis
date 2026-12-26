// Petites règles d'affichage du suivi (côté travaillé, saisie de la douleur, nombres, DMCI) : logique pure, aucun DOM.

export type WorkedSide = 'L' | 'R' | 'both';

/** Côté(s) travaillé(s), d'après les séries (et l'exercice) ; null si non précisé (exercice bilatéral, saisie manuelle). */
export function workedSide(items: readonly unknown[]): WorkedSide | null {
  const seen = new Set<string>();
  for (const it of items as ({ side?: unknown; sets?: unknown } | null | undefined)[]) {
    const sets = Array.isArray(it?.sets) ? (it.sets as ({ side?: unknown } | null)[]) : [];
    for (const x of [it, ...sets]) if (x?.side === 'L' || x?.side === 'R' || x?.side === 'both') seen.add(x.side);
  }
  if (seen.has('both') || (seen.has('L') && seen.has('R'))) return 'both';
  return seen.has('L') ? 'L' : seen.has('R') ? 'R' : null;
}
export const sideKey = (s: WorkedSide): 'sideLeft' | 'sideRight' | 'sideBoth' =>
  s === 'L' ? 'sideLeft' : s === 'R' ? 'sideRight' : 'sideBoth';

export interface PainEntry {
  /** Valeur à enregistrer (0 à 10) ; l'ancienne si la saisie est vide. */
  value: number | null;
  /** La saisie dépassait 0–10 et a été ramenée à la limite : à dire à la personne. */
  clamped: boolean;
  /** Le champ a été vidé alors qu'une douleur était enregistrée : à confirmer avant d'effacer. */
  cleared: boolean;
}
export function painEntry(raw: string, previous: number | null | undefined): PainEntry {
  const old = previous ?? null;
  if (raw.trim() === '' || !Number.isFinite(+raw)) return { value: old, clamped: false, cleared: old !== null };
  const v = Math.round(+raw);
  return { value: Math.max(0, Math.min(10, v)), clamped: v < 0 || v > 10, cleared: false };
}
/** Difficulté 1 (très facile) à 5 (trop difficile) ; vide : inchangée. */
export function difficultyEntry(raw: string, previous: number | null | undefined): number | null {
  if (raw.trim() === '' || !Number.isFinite(+raw)) return previous ?? null;
  return Math.max(1, Math.min(5, Math.round(+raw)));
}

/** Nombre à afficher, avec la virgule ou le point de la langue (chiffres latins partout, comme le reste de l'app). */
export function formatDecimal(x: number, locale: string, max = 1, min = 0): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: min,
    maximumFractionDigits: max,
    useGrouping: false,
    numberingSystem: 'latn',
  } as Intl.NumberFormatOptions).format(x);
}

/** « DMCI atteinte » : sans au moins deux mesures, on ne peut rien conclure. */
export function mcidState(p: {
  n?: number | undefined;
  mcid?: unknown;
  mcidReached?: boolean | undefined;
}): 'yes' | 'no' | 'unknown' {
  if (p.n !== undefined && p.n < 2) return 'unknown';
  return p.mcidReached ? 'yes' : p.mcid ? 'no' : 'unknown';
}

/** Message après l'enregistrement d'un programme : modification d'un programme existant ou création. */
export const rxSavedKey = (editedRef: string | null | undefined): 'rxSaved' | 'rxCreated' =>
  editedRef ? 'rxSaved' : 'rxCreated';
