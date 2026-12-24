/**
 * Mise à jour d'un programme déjà reçu : ne change chez le patient que ce que le clinicien a réellement changé.
 * La prescription reçue est mémorisée dans le profil (`rxBase`) ; la suivante lui est comparée exercice par exercice.
 * Pur. L'accès IA (clé, jeton) n'est jamais mémorisé ici.
 */
import { doseFor } from './program.ts';
import type { DoseOverride, Profile, RxDose } from './types.ts';

/** Champs du programme du clinicien (`rx`) lus ici. */
export interface RxPrescription {
  phase: number;
  ids: string[];
  levels?: Record<string, number> | undefined;
  dose?: Record<string, object | null | undefined> | undefined;
  maxLevel?: Record<string, unknown> | undefined;
  days?: number[] | undefined;
  auto?: boolean | undefined;
  equip?: unknown;
  side?: unknown;
}
/** Prescription mémorisée. */
export interface RxBase {
  phase: number;
  ids: string[];
  levels: Record<string, number>;
  dose: Record<string, DoseOverride>;
  days: number[] | null;
  auto: boolean;
  equip: unknown;
  side: unknown;
}

const rxLevel = (rx: Pick<RxPrescription, 'levels'>, id: string): number => rx.levels?.[id] || 2;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sorted = (a: readonly string[]): string[] => [...a].sort();

export function rxBaseOf(rx: RxPrescription): RxBase {
  const dose: Record<string, DoseOverride> = {};
  for (const id of rx.ids) if (rx.dose?.[id]) dose[id] = { ...(rx.dose[id] as DoseOverride) };
  return {
    phase: rx.phase,
    ids: [...rx.ids],
    levels: Object.fromEntries(rx.ids.map((id) => [id, rxLevel(rx, id)])),
    dose,
    days: rx.days ? [...rx.days] : null,
    auto: !!rx.auto,
    equip: rx.equip ?? null,
    side: rx.side ?? null,
  };
}

const FIELDS = ['sets', 'reps', 'hold', 'rest'] as const;
/** Dose telle que le clinicien la voit dans l'éditeur : celle du niveau, remplacée par la dose fixée. */
function shown(id: string, level: number, o: DoseOverride | undefined): DoseOverride {
  let d: DoseOverride = {};
  try {
    d = doseFor(id, level);
  } catch {
    /* exercice inconnu de cette version : seule la dose fixée est comparée */
  }
  const pick = (k: (typeof FIELDS)[number]): number | null => o?.[k] ?? d[k] ?? null;
  return { sets: pick('sets') ?? 0, reps: pick('reps') ?? 0, hold: pick('hold') ?? 0, rest: o?.rest ?? 30 };
}

/**
 * Correctif du profil pour une nouvelle version `rx` du programme suivi. `rxDose` = doses de la nouvelle version
 * (niveau de référence `lv` compris). Sans prescription mémorisée (`rxBase` absent, anciens profils) : tout le programme
 * s'applique, comme avant.
 */
export function rxUpdatePatch(
  p: Profile,
  rx: RxPrescription,
  rxDose: Record<string, RxDose | undefined>,
  now: number = Date.now(),
): Record<string, unknown> {
  const base = p['rxBase'] as RxBase | null | undefined;
  const cap = (id: string, lv: number): number => Math.min(lv, +(rx.maxLevel?.[id] as number) || 5);
  const patch: Record<string, unknown> = { lockPhase: !rx.auto, rxBase: rxBaseOf(rx), rxAt: now };
  // Phase et liste du clinicien appliquées : la revue hebdomadaire ne les remplace pas avant une semaine (`phaseAt`)
  if (!base?.ids) {
    const days = rx.days?.length ? rx.days : p.days;
    return {
      ...patch,
      phaseAt: now,
      phase: rx.phase,
      plan: { phase: rx.phase, ids: rx.ids },
      levels: { ...(p.levels || {}), ...(rx.levels || {}) },
      rxDose,
      days,
      perWeek: days?.length || p.perWeek,
      equipment: rx.equip || p.equipment || null,
      side: rx.side || p['side'] || null,
    };
  }

  // Phase et liste d'exercices : la phase atteinte est gardée si le clinicien n'a touché ni à l'une ni à l'autre
  const newIds = !same(sorted(base.ids), sorted(rx.ids));
  if (base.phase !== rx.phase || newIds || (base.auto && !rx.auto)) {
    patch['phase'] = rx.phase;
    patch['phaseAt'] = now;
  } else if (p['phaseAt']) patch['rxAt'] = p.rxAt || now; // la semaine de suivi de la phase en cours continue
  if (patch['phase'] !== undefined || !same(base.ids, rx.ids)) patch['plan'] = { phase: rx.phase, ids: rx.ids };

  const levels: Record<string, number | undefined> = { ...(p.levels || {}) };
  const doses: Record<string, RxDose | undefined> = {};
  const over: Record<string, DoseOverride | undefined> = { ...(p.doseOver || {}) };
  const today: Record<string, DoseOverride | undefined> = { ...(p.todayOver?.items || {}) };
  /** Le clinicien a fixé ces valeurs : le réglage du patient sur les mêmes champs est effacé, les autres restent. */
  const clear = (id: string, keys: readonly (typeof FIELDS)[number][]): void => {
    for (const map of [over, today]) {
      const o = map[id];
      if (!o) continue;
      const rest = Object.fromEntries(
        Object.entries(o).filter(([k, v]) => v !== undefined && !(keys as readonly string[]).includes(k)),
      );
      if (Object.keys(rest).length) map[id] = rest;
      else Reflect.deleteProperty(map, id);
    }
  };
  for (const id of rx.ids) {
    const lv = rxLevel(rx, id);
    const old = base.ids.includes(id) ? base.levels[id] : undefined;
    const cur = levels[id] ?? old ?? lv;
    if (old === undefined) {
      levels[id] = lv; // exercice ajouté
      doses[id] = rxDose[id];
      clear(id, FIELDS);
    } else if (old !== lv) {
      levels[id] = lv;
      doses[id] = rxDose[id];
      clear(id, ['sets', 'reps', 'hold']);
      if (base.dose[id]?.rest !== rxDose[id]?.rest) clear(id, ['rest']);
    } else {
      levels[id] = cur;
      const a = shown(id, lv, base.dose[id]);
      const b = shown(id, lv, rxDose[id]);
      const changed = FIELDS.filter((k) => a[k] !== b[k]);
      if (changed.length) {
        // Dose changée seule : le patient garde son niveau et reçoit exactement les valeurs du clinicien
        if (rxDose[id]) doses[id] = { ...rxDose[id], lv: cap(id, cur) };
        clear(id, changed);
      } else doses[id] = p.rxDose?.[id] ?? rxDose[id];
    }
    levels[id] = cap(id, levels[id] as number);
  }
  Object.assign(patch, {
    levels,
    rxDose: Object.fromEntries(Object.entries(doses).filter(([, d]) => d)),
    doseOver: over,
  });
  if (p.todayOver) patch['todayOver'] = { ...p.todayOver, items: today };

  if (rx.days?.length && !same(base.days, rx.days)) Object.assign(patch, { days: rx.days, perWeek: rx.days.length });
  if (!same(base.equip, rx.equip) && rx.equip) patch['equipment'] = rx.equip;
  if (!same(base.side, rx.side) && rx.side) Object.assign(patch, { side: rx.side, sides: {} });
  return patch;
}
