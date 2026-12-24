/**
 * Alertes prioritaires du tableau de bord clinicien — logique pure (aucun accès au DOM ni à Firebase).
 * Évalue les signaux d'attention d'un patient suivi (poussée, douleur élevée ou en hausse, inactivité >= 7 j),
 * trie les patients par priorité clinique et applique les filtres rapides.
 */

export type PatientAlertKind = 'flare' | 'pain' | 'inactive';
export type PatientAlertSeverity = 'critical' | 'warning';
export type PatientAlertFilter = 'all' | 'alerts' | 'pain' | 'inactive';

export interface PatientAlert {
  readonly kind: PatientAlertKind;
  readonly severity: PatientAlertSeverity;
  readonly reason?: 'high' | 'rising';
  readonly daysInactive?: number;
  readonly pain?: number;
  readonly painDelta?: number;
}

export interface AlertSessionRef {
  readonly date?: number | null | undefined;
  readonly pain?: number | null | undefined;
}

/** Forme minimale d'un patient suivi (compatible avec WatchedPatient et progressSummary). */
export interface AlertPatientInput {
  readonly flare?: boolean | undefined;
  readonly flareUntil?: number | null | undefined;
  readonly pain7?: number | null | undefined;
  readonly painPrev?: number | null | undefined;
  readonly painPrev7?: number | null | undefined;
  readonly sessions7?: number | undefined;
  readonly planned?: number | undefined;
  readonly week?: number | undefined;
  readonly lastSession?: number | null | undefined;
  readonly updated?: number | null | undefined;
  readonly updatedAt?: number | null | undefined;
  readonly startDate?: number | null | undefined;
  readonly created?: number | null | undefined;
  readonly last?: readonly AlertSessionRef[] | undefined;
}

export interface AlertOptions {
  /** Seuil de douleur maximale de la pathologie (> painMax). Si absent : >= defaultHighPain (6/10). */
  readonly painMax?: number | null | undefined;
  /** Horodatage de référence en ms (défaut : Date.now()). */
  readonly now?: number | undefined;
  /** Jours sans séance déclenchant l'alerte d'inactivité (défaut : 7). */
  readonly inactiveDays?: number | undefined;
  /** Hausse minimale de douleur (sur 10) par rapport à la semaine précédente (défaut : 2). */
  readonly painRiseDelta?: number | undefined;
  /** Seuil de douleur élevée par défaut sans pathologie (défaut : 6). */
  readonly defaultHighPain?: number | undefined;
}

export interface AlertSummary {
  readonly total: number;
  readonly alerts: number;
  readonly flare: number;
  readonly pain: number;
  readonly inactive: number;
}

export const DAY_MS = 86_400_000;
export const DEFAULT_HIGH_PAIN = 6;
export const DEFAULT_PAIN_RISE = 2;
export const DEFAULT_INACTIVE_DAYS = 7;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function latestSessionTimestamp(p: AlertPatientInput): number | null {
  if (isNum(p.lastSession)) return p.lastSession;
  if (!p.last?.length) return null;
  let best: number | null = null;
  for (const s of p.last) {
    if (isNum(s.date) && (best === null || s.date > best)) best = s.date;
  }
  return best;
}

function previousWeekPain(p: AlertPatientInput, now: number): number | null {
  if (isNum(p.painPrev)) return p.painPrev;
  if (isNum(p.painPrev7)) return p.painPrev7;
  if (!p.last?.length) return null;
  const vals: number[] = [];
  for (const s of p.last) {
    if (!isNum(s.date) || !isNum(s.pain)) continue;
    const age = now - s.date;
    if (age >= 7 * DAY_MS && age < 14 * DAY_MS) vals.push(s.pain);
  }
  if (!vals.length) return null;
  return vals.reduce((acc, x) => acc + x, 0) / vals.length;
}

/** Évalue les alertes actives pour un patient suivi. */
export function evaluatePatientAlerts(p: AlertPatientInput, opts: AlertOptions = {}): PatientAlert[] {
  const now = opts.now ?? Date.now();
  const inactiveDays = opts.inactiveDays ?? DEFAULT_INACTIVE_DAYS;
  const painRiseDelta = opts.painRiseDelta ?? DEFAULT_PAIN_RISE;
  const defaultHighPain = opts.defaultHighPain ?? DEFAULT_HIGH_PAIN;
  const thresholdMs = inactiveDays * DAY_MS;

  const alerts: PatientAlert[] = [];

  // 1. Poussée / journée difficile
  if (p.flare === true || (isNum(p.flareUntil) && p.flareUntil > now)) {
    alerts.push({ kind: 'flare', severity: 'critical' });
  }

  // 2. Douleur élevée ou en hausse nette
  if (isNum(p.pain7)) {
    const highPain = isNum(opts.painMax) ? p.pain7 > opts.painMax : p.pain7 >= defaultHighPain;
    const prevPain = previousWeekPain(p, now);
    const delta = prevPain !== null ? +(p.pain7 - prevPain).toFixed(1) : undefined;
    const risingPain = delta !== undefined && delta >= painRiseDelta;
    if (highPain || risingPain) {
      alerts.push({
        kind: 'pain',
        severity: 'critical',
        reason: highPain ? 'high' : 'rising',
        pain: p.pain7,
        ...(delta !== undefined ? { painDelta: delta } : {}),
      });
    }
  }

  // 3. Inactivité >= 7 jours (quand le suivi a démarré depuis au moins 7 jours)
  const explicitSessionTs = latestSessionTimestamp(p);
  const fallbackUpdateTs = isNum(p.updatedAt) ? p.updatedAt : isNum(p.updated) ? p.updated : null;
  const startTs = isNum(p.startDate) ? p.startDate : isNum(p.created) ? p.created : null;

  const startedLongEnough =
    startTs !== null
      ? now - startTs >= thresholdMs
      : explicitSessionTs !== null && now - explicitSessionTs >= thresholdMs
        ? true
        : fallbackUpdateTs !== null && now - fallbackUpdateTs >= thresholdMs
          ? true
          : isNum(p.week) && p.week >= 2;

  if (startedLongEnough) {
    if (explicitSessionTs !== null) {
      const elapsed = now - explicitSessionTs;
      if (elapsed >= thresholdMs) {
        alerts.push({
          kind: 'inactive',
          severity: 'warning',
          daysInactive: Math.floor(elapsed / DAY_MS),
        });
      }
    } else if (fallbackUpdateTs !== null) {
      const elapsed = now - fallbackUpdateTs;
      if (elapsed >= thresholdMs) {
        alerts.push({
          kind: 'inactive',
          severity: 'warning',
          daysInactive: Math.floor(elapsed / DAY_MS),
        });
      } else if (p.sessions7 === 0) {
        alerts.push({
          kind: 'inactive',
          severity: 'warning',
          daysInactive: inactiveDays,
        });
      }
    } else if (p.sessions7 === 0) {
      alerts.push({
        kind: 'inactive',
        severity: 'warning',
        daysInactive: inactiveDays,
      });
    }
  }

  return alerts;
}

const WEIGHT: Record<PatientAlertKind, number> = {
  flare: 100,
  pain: 80,
  inactive: 30,
};

/** Score de priorité clinique : alertes critiques (flare / pain) devant inactive, puis les autres. */
export function alertPriority(alerts: readonly PatientAlert[]): number {
  let score = 0;
  for (const a of alerts) score += WEIGHT[a.kind];
  return score;
}

/** Indique si les alertes d'un patient correspondent au filtre rapide sélectionné. */
export function matchesAlertFilter(alerts: readonly PatientAlert[], filter: PatientAlertFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'alerts') return alerts.length > 0;
  if (filter === 'pain') return alerts.some((a) => a.kind === 'pain');
  return alerts.some((a) => a.kind === 'inactive');
}

/** Options d'une liste de patients : la limite de douleur peut dépendre du patient (phase post-op). */
export type ListAlertOptions<T> = Omit<AlertOptions, 'painMax'> & {
  readonly painMax?: AlertOptions['painMax'] | ((p: T) => number | null);
};
const optsFor = <T>(o: ListAlertOptions<T>, p: T): AlertOptions => ({
  ...o,
  painMax: typeof o.painMax === 'function' ? o.painMax(p) : o.painMax,
});

/** Retourne une nouvelle liste triée par priorité d'alerte décroissante (ordre d'origine conservé en cas d'égalité). */
export function sortPatientsByAlerts<T extends AlertPatientInput>(
  patients: readonly T[],
  opts: ListAlertOptions<T> = {},
): T[] {
  return patients
    .map((patient, index) => ({
      patient,
      index,
      priority: alertPriority(evaluatePatientAlerts(patient, optsFor(opts, patient))),
    }))
    .sort((a, b) => b.priority - a.priority || a.index - b.index)
    .map((entry) => entry.patient);
}

/** Filtre une liste de patients selon un filtre d'alerte rapide. */
export function filterPatientsByAlert<T extends AlertPatientInput>(
  patients: readonly T[],
  filter: PatientAlertFilter,
  opts: ListAlertOptions<T> = {},
): T[] {
  if (filter === 'all') return [...patients];
  return patients.filter((patient) =>
    matchesAlertFilter(evaluatePatientAlerts(patient, optsFor(opts, patient)), filter),
  );
}

/** Compte les patients par catégorie d'alerte pour le tableau de bord clinicien. */
export function summarizeAlerts(
  entries: readonly { readonly patient: AlertPatientInput; readonly painMax?: number | null | undefined }[],
  now?: number,
): AlertSummary {
  let alerts = 0;
  let flare = 0;
  let pain = 0;
  let inactive = 0;
  for (const entry of entries) {
    const list = evaluatePatientAlerts(entry.patient, { painMax: entry.painMax, now });
    if (list.length) alerts++;
    if (list.some((a) => a.kind === 'flare')) flare++;
    if (list.some((a) => a.kind === 'pain')) pain++;
    if (list.some((a) => a.kind === 'inactive')) inactive++;
  }
  return { total: entries.length, alerts, flare, pain, inactive };
}
