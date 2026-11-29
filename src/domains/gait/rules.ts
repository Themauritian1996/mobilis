/**
 * Moteur de règles transparent (spec v2 §4.5) : métriques → défauts probables, avec « pourquoi », causes, suggestions
 * orientées vers la restauration des déterminants de la marche, références et validation clinique obligatoire.
 *
 * Schéma (décisions cliniques du 22 nov. 2026) : chaque critère a un seuil d'ANOMALIE et un seuil « CONFIANT » ; entre
 * les deux = « doute ». Le critère doit être présent dans ≥ `minCycleAgreement` des cycles (≥ `minCyclesPerSide`
 * cycles valides). Les signes compensatoires (autres articulations, autres vues) augmentent la confiance ; les signes
 * contraires la réduisent. Aucune boîte noire : tous les seuils, valeurs et sources sont rendus.
 */
import { DEFAULT_GAIT_CONFIG, type GaitConfig } from './config.ts';
import type { DeterminantId } from './determinant-ids.ts';
import type { GaitAnalysis, GaitMetric, GaitView, ProsthesisInput, Side, ThresholdType } from './types.ts';

export type CriterionStatus = 'confident' | 'doubt' | 'absent' | 'unavailable';
export type CriterionRole = 'primary' | 'required' | 'supporting' | 'compensation' | 'companion' | 'contrary';

/** Accès aux métriques fusionnées de plusieurs vues. */
export interface MetricSource {
  get(id: string, side?: Side): GaitMetric | undefined;
  readonly views: readonly GaitView[];
  readonly config: GaitConfig;
}

export interface CriterionSpec {
  readonly id: string;
  readonly role: CriterionRole;
  /** Texte du critère (français), affiché comme « pourquoi ». */
  readonly text: string;
  readonly metric: string;
  readonly thresholdType: ThresholdType;
  readonly status?: 'to_verify';
  readonly refs: readonly string[];
  /** Évaluation : valeur testée et seuils (anomalie / confiant), sens de la comparaison. */
  readonly evaluate: (src: MetricSource, side: Side) => CriterionValue | null;
}

export interface CriterionValue {
  readonly value: number;
  readonly anomaly: number;
  readonly confident: number;
  readonly direction: 'below' | 'above';
  /** Valeurs par cycle (pour la concordance), si disponibles. */
  readonly perCycle?: readonly number[];
  readonly confidence: number;
  readonly estimate: boolean;
  readonly unit: string;
}

export interface CriterionResult {
  readonly id: string;
  readonly role: CriterionRole;
  readonly text: string;
  readonly metric: string;
  readonly side: Side;
  readonly value: number | null;
  readonly unit: string;
  readonly anomalyThreshold: number | null;
  readonly confidentThreshold: number | null;
  readonly status: CriterionStatus;
  /** Fraction des cycles où le seuil d'anomalie est franchi. */
  readonly cycleAgreement: number | null;
  readonly thresholdType: ThresholdType;
  readonly thresholdStatus: 'published' | 'norm_relative' | 'proposed_heuristic' | 'to_verify';
  readonly refs: readonly string[];
  readonly estimate: boolean;
}

/**
 * `doubt` = incertain, JAMAIS retenu : la mesure principale dépasse le seuil mais le signe d'accompagnement exigé par la
 * littérature (`FindingDefinition.companionRequired`) est absent (ex. hip hiking sans genou raide ni membre long).
 */
export type FindingStatus = 'probable' | 'possible' | 'doubt' | 'absent' | 'insufficient_data' | 'observe';

/** Sens d'un diagnostic différentiel dans la liste ordonnée (lecture des signes pour / contre, pas une probabilité). */
export type DifferentialLean = 'favoured' | 'plausible' | 'less_likely' | 'undetermined';

/** Une cause à vérifier d'un diagnostic différentiel (identifiant stable pour la traduction ; texte français). */
export interface DifferentialCause {
  readonly id: string;
  readonly text: string;
}

/**
 * Diagnostic différentiel d'un défaut qui peut être la COMPENSATION d'un autre défaut (ou son mimétisme) : liste
 * ordonnée, chacun avec ses signes POUR et CONTRE (critères évalués sur les métriques, mêmes champs que `why`).
 */
export interface DifferentialResult {
  readonly id: string;
  /** Rang dans la liste ordonnée (1 = le mieux soutenu ; à égalité, ordre de déclaration). */
  readonly rank: number;
  readonly kind: 'compensation' | 'primary';
  readonly name_fr: string;
  readonly name_en: string;
  readonly lean: DifferentialLean;
  readonly supports: readonly CriterionResult[];
  readonly against: readonly CriterionResult[];
  /** Pondération des signes présents (« confiant » = 1, « doute » = 0,5) : pour − contre. */
  readonly net: number;
  readonly causes: readonly DifferentialCause[];
  readonly refs: readonly string[];
  readonly unvalidatedThresholds: readonly { criterion: string; type: 'proposed_heuristic' | 'to_verify' }[];
  readonly requiresClinicianValidation: true;
}

export interface DifferentialOptionDef {
  readonly id: string;
  readonly kind: 'compensation' | 'primary';
  readonly name_fr: string;
  readonly name_en: string;
  readonly causes: readonly DifferentialCause[];
  readonly supports: readonly CriterionSpec[];
  readonly against: readonly CriterionSpec[];
  readonly refs: readonly string[];
}

export interface DifferentialContext {
  readonly finding: FindingResult;
  readonly findings: readonly FindingResult[];
  readonly src: MetricSource;
  readonly prosthesis: ProsthesisInput | undefined;
}

/** Règle : quand `applies`, le défaut `findingId` porte la liste ordonnée `options` (diagnostics différentiels). */
export interface DifferentialRule {
  readonly findingId: string;
  readonly applies: (ctx: DifferentialContext) => boolean;
  readonly options: readonly DifferentialOptionDef[];
}

export interface FindingResult {
  readonly id: string;
  readonly kind: 'gait' | 'prosthetic';
  readonly name_fr: string;
  readonly name_en: string;
  readonly side: Side;
  readonly status: FindingStatus;
  /** Confiance du défaut 0–1 (ce n'est PAS un score global de marche). */
  readonly score: number;
  /** Critères remplis : le « pourquoi ». */
  readonly why: readonly CriterionResult[];
  readonly criteria: readonly CriterionResult[];
  readonly causes: readonly string[];
  /** Diagnostics différentiels simples (noms, issus du catalogue) : pas de signes pour / contre. */
  readonly differentialNotes: readonly string[];
  /** Diagnostics différentiels structurés (liste ordonnée, signes pour / contre) quand le défaut peut être une compensation. */
  readonly differentials: readonly DifferentialResult[];
  /** `companion_missing` : statut « doute » faute de signe d'accompagnement exigé. */
  readonly uncertainReason: 'companion_missing' | null;
  /** Suggestions : d'abord la restauration du/des déterminant(s) altéré(s), puis la prise en charge de la littérature. */
  readonly suggestions: readonly string[];
  readonly references: readonly string[];
  readonly determinants: readonly DeterminantId[];
  readonly evidenceLevel: string | null;
  readonly camera2dLimits: string | null;
  /** Seuils non publiés ou à vérifier utilisés par ce défaut (à trancher par le clinicien). */
  readonly unvalidatedThresholds: readonly { criterion: string; type: 'proposed_heuristic' | 'to_verify' }[];
  readonly estimate: boolean;
  readonly requiresClinicianValidation: true;
  readonly audience: 'clinician' | 'patient_and_clinician';
}

export interface FindingDefinition {
  readonly id: string;
  readonly kind: 'gait' | 'prosthetic';
  readonly name_fr: string;
  readonly name_en: string;
  readonly criteria: readonly CriterionSpec[];
  readonly determinants: readonly DeterminantId[];
  readonly causes: readonly string[];
  /** Diagnostics différentiels simples (noms). */
  readonly differentialNotes: readonly string[];
  readonly management: readonly string[];
  readonly refs: readonly string[];
  readonly evidenceLevel: string | null;
  readonly camera2dLimits: string | null;
  /** Défaut non mesurable de façon fiable en 2D : produit une alerte « à observer » (estimate). */
  readonly observeOnly?: boolean;
  readonly audience: 'clinician' | 'patient_and_clinician';
  /** Défaut global (ex. vitesse) : évalué une fois, rapporté côté « L » par convention, `side` ignoré. */
  readonly global?: boolean;
  /**
   * Bande « doute » plus étroite que l'erreur 2D publiée : si le critère principal n'est que « doute » (pas
   * « confiant »), au moins un critère de l'un de ces rôles doit être observé, sinon le défaut est « absent »
   * (décision clinique du 23 nov. 2026 : corrélation obligatoire avec les compensations).
   */
  readonly doubtNeeds?: readonly CriterionRole[];
  /**
   * Signe d'accompagnement EXIGÉ par la littérature (rôle `companion`) : si le critère principal dépasse le seuil
   * (« doute » ou « confiant ») mais qu'aucun critère de ces rôles n'est observé, le statut est `doubt` (incertain),
   * jamais retenu (décision clinique du 29 nov. 2026 : hip hiking).
   */
  readonly companionRequired?: readonly CriterionRole[];
}

// ------------------------------------------------------------------------------------------------ Sources

/** Fusionne les métriques de plusieurs analyses : pour chaque (id, côté), la plus confiante. */
export function metricSource(
  analyses: readonly GaitAnalysis[],
  config: GaitConfig = DEFAULT_GAIT_CONFIG,
): MetricSource {
  const best = new Map<string, GaitMetric>();
  for (const a of analyses)
    for (const m of a.metrics) {
      if (m.value === null) continue;
      const k = `${m.id}|${m.side ?? ''}`;
      const cur = best.get(k);
      if (!cur || m.confidence > cur.confidence) best.set(k, m);
    }
  return {
    get: (id, side) => best.get(`${id}|${side ?? ''}`),
    views: analyses.map((a) => a.view),
    config,
  };
}

export const OTHER_SIDE: Record<Side, Side> = { L: 'R', R: 'L' };

// ------------------------------------------------------------------------------------------------ Fabriques de critères

type Getter = (src: MetricSource, side: Side) => GaitMetric | undefined;
const self =
  (id: string): Getter =>
  (s, side) =>
    s.get(id, side);
const other =
  (id: string): Getter =>
  (s, side) =>
    s.get(id, OTHER_SIDE[side]);
const global =
  (id: string): Getter =>
  (s) =>
    s.get(id);

export const pick = { self, other, global };

/** Critère « valeur < seuil » (ou « > » avec direction 'above'), seuils fixes. */
export function threshold(
  getter: Getter,
  direction: 'below' | 'above',
  anomaly: number | ((src: MetricSource, side: Side) => number | null),
  confident: number | ((src: MetricSource, side: Side, anomaly: number) => number | null),
): CriterionSpec['evaluate'] {
  return (src, side) => {
    const m = getter(src, side);
    if (!m || m.value === null) return null;
    const a = typeof anomaly === 'number' ? anomaly : anomaly(src, side);
    if (a === null) return null;
    const c = typeof confident === 'number' ? confident : confident(src, side, a);
    if (c === null) return null;
    return {
      value: m.value,
      anomaly: a,
      confident: c,
      direction,
      ...(m.perCycle ? { perCycle: m.perCycle } : {}),
      confidence: m.confidence,
      estimate: m.estimate,
      unit: m.unit,
    };
  };
}

/** Critère sur la différence côté − autre côté (ex. « > côté sain + 3° »). */
export function sideDelta(
  id: string,
  direction: 'below' | 'above',
  anomaly: number,
  confident: number,
  transform: (v: number) => number = (v) => v,
): CriterionSpec['evaluate'] {
  return (src, side) => {
    const a = src.get(id, side);
    const b = src.get(id, OTHER_SIDE[side]);
    if (!a || !b || a.value === null || b.value === null) return null;
    const bv = transform(b.value);
    return {
      value: transform(a.value) - bv,
      anomaly,
      confident,
      direction,
      ...(a.perCycle ? { perCycle: a.perCycle.map((v) => transform(v) - bv) } : {}),
      confidence: Math.min(a.confidence, b.confidence),
      estimate: a.estimate || b.estimate,
      unit: a.unit,
    };
  };
}

/** Critère relatif (%) : (côté − autre) / autre × 100. */
export function sideRatioPct(
  id: string,
  direction: 'below' | 'above',
  anomaly: number,
  confident: number,
  swap = false,
): CriterionSpec['evaluate'] {
  return (src, side) => {
    const s1 = swap ? OTHER_SIDE[side] : side;
    const a = src.get(id, s1);
    const b = src.get(id, OTHER_SIDE[s1]);
    if (!a || !b || a.value === null || b.value === null || b.value === 0) return null;
    const f = (v: number): number => ((v - b.value!) / Math.abs(b.value!)) * 100;
    return {
      value: f(a.value),
      anomaly,
      confident,
      direction,
      ...(a.perCycle ? { perCycle: a.perCycle.map(f) } : {}),
      confidence: Math.min(a.confidence, b.confidence),
      estimate: a.estimate || b.estimate,
      unit: '%',
    };
  };
}

/** Critère sur le score z de la norme (anomalie à ± zThreshold, « confiant » au-delà de la bande de doute). */
export function normZ(
  getter: Getter,
  direction: 'below' | 'above',
  doubtBand: (cfg: GaitConfig) => number,
): CriterionSpec['evaluate'] {
  return (src, side) => {
    const m = getter(src, side);
    if (!m || m.value === null || !m.norm || m.norm.sd === null) return null;
    const z = src.config.zThreshold;
    const sign = direction === 'below' ? -1 : 1;
    const anomaly = m.norm.mean + sign * z * m.norm.sd;
    return {
      value: m.value,
      anomaly,
      confident: anomaly + sign * doubtBand(src.config),
      direction,
      ...(m.perCycle ? { perCycle: m.perCycle } : {}),
      confidence: m.confidence,
      estimate: m.estimate,
      unit: m.unit,
    };
  };
}

// ------------------------------------------------------------------------------------------------ Évaluation

function crosses(v: number, t: number, dir: 'below' | 'above'): boolean {
  return dir === 'below' ? v < t : v > t;
}

export function evaluateCriterion(spec: CriterionSpec, src: MetricSource, side: Side): CriterionResult {
  const r = spec.evaluate(src, side);
  const thresholdStatus = spec.status === 'to_verify' ? 'to_verify' : spec.thresholdType;
  const base = {
    id: spec.id,
    role: spec.role,
    text: spec.text,
    metric: spec.metric,
    side,
    thresholdType: spec.thresholdType,
    thresholdStatus,
    refs: spec.refs,
  } as const;
  if (!r)
    return {
      ...base,
      value: null,
      unit: '',
      anomalyThreshold: null,
      confidentThreshold: null,
      status: 'unavailable',
      cycleAgreement: null,
      estimate: true,
    };
  const pc = r.perCycle?.filter((v) => Number.isFinite(v));
  const agreement = pc && pc.length ? pc.filter((v) => crosses(v, r.anomaly, r.direction)).length / pc.length : null;
  let status: CriterionStatus = 'absent';
  if (crosses(r.value, r.confident, r.direction)) status = 'confident';
  else if (crosses(r.value, r.anomaly, r.direction)) status = 'doubt';
  // Règle des 2/3 stricte : le critère n'est retenu que s'il est présent dans au moins ⌈fraction × cycles valides⌉
  // cycles (ex. 4 sur 6) ; sinon il est « absent », qu'il soit « confiant » ou « doute ».
  if (status !== 'absent' && pc && pc.length) {
    const crossing = pc.filter((v) => crosses(v, r.anomaly, r.direction)).length;
    if (crossing < requiredCycles(pc.length, src.config.minCycleAgreement)) status = 'absent';
  }
  return {
    ...base,
    value: r.value,
    unit: r.unit,
    anomalyThreshold: r.anomaly,
    confidentThreshold: r.confident,
    status,
    cycleAgreement: agreement,
    estimate: r.estimate,
  };
}

/** Nombre minimal de cycles (⌈fraction × n⌉, tolérance flottante) où le critère doit être présent. */
export function requiredCycles(n: number, fraction: number): number {
  return Math.ceil(fraction * n - 1e-9);
}

const present = (c: CriterionResult): boolean => c.status === 'confident' || c.status === 'doubt';

export function evaluateFinding(
  def: FindingDefinition,
  src: MetricSource,
  side: Side,
  restoration: (ids: readonly DeterminantId[]) => string[],
): FindingResult {
  const criteria = def.criteria.map((c) => evaluateCriterion(c, src, side));
  const prim = criteria.filter((c) => c.role === 'primary');
  const req = criteria.filter((c) => c.role === 'required');
  const support = criteria.filter(
    (c) => c.role === 'supporting' || c.role === 'compensation' || c.role === 'companion',
  );
  const contrary = criteria.filter((c) => c.role === 'contrary');
  const why = criteria.filter((c) => c.role !== 'contrary' && present(c));
  const unvalidatedThresholds = criteria
    .filter((c) => c.thresholdStatus === 'proposed_heuristic' || c.thresholdStatus === 'to_verify')
    .map((c) => ({ criterion: c.id, type: c.thresholdStatus as 'proposed_heuristic' | 'to_verify' }));
  let status: FindingStatus;
  let score = 0;
  let uncertainReason: FindingResult['uncertainReason'] = null;
  const available = prim.filter((c) => c.status !== 'unavailable');
  if (def.observeOnly) {
    status = 'observe';
    score = 0.1;
  } else if (!available.length) {
    status = 'insufficient_data';
  } else {
    const conf = prim.some((c) => c.status === 'confident');
    const doubt = prim.some((c) => c.status === 'doubt');
    const reqOk = req.every((c) => c.status === 'unavailable' || present(c));
    const corroborated =
      conf || !def.doubtNeeds || criteria.some((c) => def.doubtNeeds!.includes(c.role) && present(c));
    const companionMissing =
      def.companionRequired !== undefined &&
      !criteria.some((c) => def.companionRequired!.includes(c.role) && present(c));
    if ((conf || doubt) && reqOk && corroborated && companionMissing) {
      // Mesure principale au-delà du seuil, mais sans le signe d'accompagnement exigé : incertain, jamais retenu.
      status = 'doubt';
      score = 0.1;
      uncertainReason = 'companion_missing';
    } else if ((conf || doubt) && reqOk && corroborated) {
      score = conf ? 0.6 : 0.35;
      score += Math.min(0.3, 0.1 * support.filter(present).length);
      score -= 0.15 * contrary.filter(present).length;
      const dataConf = Math.min(1, Math.max(0.2, mean(why.map((c) => (c.estimate ? 0.5 : 1)))));
      score = Math.max(0, Math.min(1, score * (0.6 + 0.4 * dataConf)));
      status = conf && score >= 0.45 ? 'probable' : 'possible';
    } else status = 'absent';
  }
  const restore = restoration(def.determinants);
  return {
    id: def.id,
    kind: def.kind,
    name_fr: def.name_fr,
    name_en: def.name_en,
    side,
    status,
    score,
    why,
    criteria,
    causes: def.causes,
    differentialNotes: def.differentialNotes,
    differentials: [],
    uncertainReason,
    suggestions: [...restore, ...def.management],
    references: def.refs,
    determinants: def.determinants,
    evidenceLevel: def.evidenceLevel,
    camera2dLimits: def.camera2dLimits,
    unvalidatedThresholds,
    estimate: def.observeOnly === true || why.some((c) => c.estimate),
    requiresClinicianValidation: true,
    audience: def.audience,
  };
}

function mean(x: readonly number[]): number {
  return x.length ? x.reduce((a, b) => a + b, 0) / x.length : 1;
}

/** Nombre de cycles valides minimal atteint pour ce côté dans au moins une analyse. */
export function enoughCycles(analyses: readonly GaitAnalysis[], side: Side, cfg: GaitConfig): boolean {
  return analyses.some((a) => a.cycles.filter((c) => c.side === side && !c.rejected).length >= cfg.minCyclesPerSide);
}

// ------------------------------------------------------------------------------------------------ Diagnostics différentiels

const WEIGHT: Record<CriterionStatus, number> = { confident: 1, doubt: 0.5, absent: 0, unavailable: 0 };

/**
 * Évalue les options d'une règle (chaque critère une seule fois, même s'il sert « pour » d'une option et « contre »
 * d'une autre), les classe par soutien net décroissant (égalité : ordre de déclaration) et leur donne une lecture :
 * `favoured` (premier, écart ≥ 1 avec le suivant), `less_likely` (écart ≥ 1 avec le premier), sinon `plausible` ;
 * `undetermined` si aucun signe n'est observé. Le statut du défaut n'est JAMAIS modifié.
 */
export function evaluateDifferentials(rule: DifferentialRule, src: MetricSource, side: Side): DifferentialResult[] {
  const cache = new Map<string, CriterionResult>();
  const ev = (spec: CriterionSpec): CriterionResult => {
    let r = cache.get(spec.id);
    if (!r) {
      r = evaluateCriterion(spec, src, side);
      cache.set(spec.id, r);
    }
    return r;
  };
  const sum = (l: readonly CriterionResult[]): number => l.reduce((a, c) => a + WEIGHT[c.status], 0);
  const rows = rule.options.map((o, order) => {
    const supports = o.supports.map(ev);
    const against = o.against.map(ev);
    return { o, order, supports, against, net: sum(supports) - sum(against) };
  });
  const anySign = rows.some((r) => sum(r.supports) + sum(r.against) > 0);
  rows.sort((a, b) => b.net - a.net || a.order - b.order);
  const top = rows[0]?.net ?? 0;
  const second = rows[1]?.net ?? Number.NEGATIVE_INFINITY;
  return rows.map((r, i): DifferentialResult => {
    const lean: DifferentialLean = !anySign
      ? 'undetermined'
      : i === 0
        ? top - second >= 1
          ? 'favoured'
          : 'plausible'
        : top - r.net >= 1
          ? 'less_likely'
          : 'plausible';
    const unvalidated = [...r.supports, ...r.against]
      .filter((c) => c.thresholdStatus === 'proposed_heuristic' || c.thresholdStatus === 'to_verify')
      .map((c) => ({ criterion: c.id, type: c.thresholdStatus as 'proposed_heuristic' | 'to_verify' }));
    return {
      id: r.o.id,
      rank: i + 1,
      kind: r.o.kind,
      name_fr: r.o.name_fr,
      name_en: r.o.name_en,
      lean,
      supports: r.supports,
      against: r.against,
      net: r.net,
      causes: r.o.causes,
      refs: r.o.refs,
      unvalidatedThresholds: unvalidated,
      requiresClinicianValidation: true,
    };
  });
}

/** Attache les diagnostics différentiels aux défauts concernés (les règles décident si elles s'appliquent). */
export function applyDifferentials(
  findings: readonly FindingResult[],
  rules: readonly DifferentialRule[],
  src: MetricSource,
  prosthesis?: ProsthesisInput,
): FindingResult[] {
  return findings.map((f) => {
    const rule = rules.find((r) => r.findingId === f.id);
    if (!rule || !rule.applies({ finding: f, findings, src, prosthesis })) return f;
    return { ...f, differentials: evaluateDifferentials(rule, src, f.side) };
  });
}
