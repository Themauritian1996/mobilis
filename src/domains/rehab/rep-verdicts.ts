// Verdicts de répétition construits à partir du suivi (src/vision/rep-tracker.ts) : fonctions PURES, sans accès à l'appareil.
// - mouvement refusé (onReject) → verdict `rejected` pour le coach IA (jamais de félicitation) ;
// - répétition comptée (onRep) → verdict valide / partielle + informations de l'évènement 'rep' du coach en direct ;
// - fusion répétitions + mouvements refusés pour le tableau et les données de la série (`reps_detail`).
import { CUES } from '../../core/i18n/engine.ts';
import { verdictFromRepRecord, type RepRecordLike, type RepVerdict } from './coach-context.ts';

/** Forme minimale d'un mouvement refusé (RejectRecord du suivi). */
export interface RejectLike {
  /** Raison principale = clé de consigne (CUES). */
  reason: string;
  reasons?: readonly string[] | undefined;
  dur: number;
  peak?: number | undefined;
}

/** Ligne du tableau de la série : une répétition comptée ou un mouvement refusé. */
export interface SetRepRow extends RepRecordLike {
  full: boolean;
  dur: number;
  faults: string[];
  meas?: { romPct?: number | undefined; minRepSec?: number | undefined } | null | undefined;
  rejected?: boolean | undefined;
  reason?: string | undefined;
}

const cueEn = (k: string): string => CUES[k]?.en || k;

/** Raison lisible (anglais) d'un mouvement refusé : ce qui n'allait pas, pour le coach IA. */
export function rejectReasonText(rec: RejectLike): string {
  const all = rec.reasons && rec.reasons.length ? rec.reasons : [rec.reason];
  return `movement not counted by the app (${[...new Set(all)].map(cueEn).join('; ')})`;
}

/** Verdict `rejected` d'un mouvement refusé. `n` : numéro du mouvement refusé dans la série (jamais félicité). */
export function verdictFromReject(rec: RejectLike, n: number): RepVerdict {
  const all = rec.reasons && rec.reasons.length ? rec.reasons : [rec.reason];
  return {
    n,
    status: 'rejected',
    romPct: null,
    durSec: rec.dur ?? null,
    reason: rejectReasonText(rec),
    faults: [...new Set(all)].map(cueEn),
  };
}

/** Informations de l'évènement `event('rep', …)` du coach en direct, déduites d'un verdict (le statut du compteur local prime). */
export interface RepEventInfo {
  n: number;
  romPct: number | null;
  faults: string[];
  status: RepVerdict['status'];
  reason?: string;
  dur?: number;
}
export function repEventInfo(v: RepVerdict): RepEventInfo {
  return {
    n: v.n,
    romPct: v.romPct ?? null,
    faults: [...(v.faults || [])],
    status: v.status,
    ...(v.reason ? { reason: v.reason } : {}),
    ...(v.durSec !== null && v.durSec !== undefined ? { dur: v.durSec } : {}),
  };
}

/** Verdict d'une répétition comptée du suivi (valide ou partielle). */
export const verdictOfCountedRep = (rep: RepRecordLike, n: number): RepVerdict => verdictFromRepRecord({ ...rep, n });

/**
 * Répétitions comptées + mouvements refusés, pour le tableau et `setSummaryData` (`reps_detail`). Les mouvements refusés
 * sont numérotés à la suite des répétitions comptées (numéros uniques : le coach IA vérifie qu'il ne cite que des
 * numéros présents dans les données) et portent `rejected: true`, `status: 'rejected'` et `reason`.
 */
export function mergeRepsWithRejects(
  reps: readonly SetRepRow[] | undefined,
  rejects: readonly RejectLike[] | undefined,
): SetRepRow[] {
  const counted = [...(reps || [])];
  const last = counted.reduce((m, r) => Math.max(m, r.n), 0);
  const rej = (rejects || []).map((r, i): SetRepRow => ({
    n: last + i + 1,
    full: false,
    dur: r.dur,
    faults: [...new Set(r.reasons && r.reasons.length ? r.reasons : [r.reason])],
    meas: null,
    rejected: true,
    status: 'rejected',
    reason: rejectReasonText(r),
  }));
  return [...counted, ...rej];
}
