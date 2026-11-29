// Contexte EXACT et structuré des appels IA (coach en direct, résumé de série, coach précis) + vérification locale du texte
// renvoyé. Principe : le modèle ne reçoit que des faits (bibliothèque d'exercices + données réelles par répétition) et la
// consigne de ne rien affirmer au-delà ; l'app contrôle ensuite le texte (autre exercice, numéro de répétition ou chiffre
// absent des données, exercice-spécifique interdit) et retombe sur le résumé local si le texte est faux.
// Fonctions pures : aucun accès au réseau ni à l'appareil.
import { CUES, aiLangInfo } from '../../core/i18n/engine.ts';
import { EXERCISES } from './data/exercises.ts';

// ---------------------------------------------------------------- Verdict de répétition (API du coach en direct)

/**
 * Verdict LOCAL d'une répétition (celui du compteur de l'app). Le coach IA ne contredit jamais ce verdict : il ne
 * félicite pas une répétition `rejected` ou `partial`. Interface volontairement simple : le suivi (src/vision/rep-tracker.ts)
 * peut changer sa façon de compter sans toucher au coach.
 */
export type RepStatus = 'valid' | 'partial' | 'rejected';

export interface RepVerdict {
  /** Numéro de la répétition dans la série (1, 2, …). */
  readonly n: number;
  readonly status: RepStatus;
  /** Amplitude atteinte en % de l'amplitude prescrite. */
  readonly romPct?: number | null | undefined;
  /** Durée de la répétition (s). */
  readonly durSec?: number | null | undefined;
  /** Raison lisible (anglais) d'une répétition partielle ou rejetée, p. ex. « range too small (40% of target) ». */
  readonly reason?: string | null | undefined;
  /** Compensations / défauts mesurés (libellés anglais de CUES). */
  readonly faults?: readonly string[] | undefined;
}

/** Forme minimale d'une répétition du suivi (RepRecord de la vision) : les champs optionnels sont lus s'ils existent. */
export interface RepRecordLike {
  n: number;
  full?: boolean;
  dur?: number | undefined;
  faults?: readonly string[] | undefined;
  /** Si le suivi expose un statut explicite, il prime. */
  status?: string | undefined;
  /** Répétition refusée par le suivi (plus strict). */
  rejected?: boolean | undefined;
  reason?: string | undefined;
  meas?: { romPct?: number | undefined; minRepSec?: number | undefined } | null | undefined;
}

const cueEn = (k: string): string => CUES[k]?.en || k;

/** Convertit une répétition du suivi en verdict. Aucune hypothèse sur le seuil : on lit le drapeau du suivi. */
export function verdictFromRepRecord(rep: RepRecordLike): RepVerdict {
  const romPct = rep.meas?.romPct ?? null;
  const faults = (rep.faults || []).map(cueEn);
  let status: RepStatus;
  if (rep.status === 'valid' || rep.status === 'partial' || rep.status === 'rejected') status = rep.status;
  else if (rep.rejected) status = 'rejected';
  else status = rep.full === false ? 'partial' : 'valid';
  let reason = rep.reason || null;
  if (!reason && status !== 'valid') {
    const parts: string[] = [];
    if (romPct !== null) parts.push(`range reached ${Math.round(romPct)}% of the prescribed range`);
    if (rep.dur !== undefined && rep.meas?.minRepSec && rep.dur < rep.meas.minRepSec)
      parts.push(`too fast (${rep.dur}s, minimum ${rep.meas.minRepSec}s)`);
    if (faults.length) parts.push(`faults: ${faults.join(', ')}`);
    reason = parts.join('; ') || 'not counted as a full repetition by the app';
  }
  return { n: rep.n, status, romPct, durSec: rep.dur ?? null, reason, faults };
}

// ---------------------------------------------------------------- Fiche de l'exercice (bibliothèque)

/** Exercice tel que lu ici (champs de la bibliothèque src/domains/rehab/data/exercises.ts). */
export interface ExerciseLike {
  name?: { fr?: string; en?: string } | undefined;
  region?: string | undefined;
  steps?: { fr?: readonly string[]; en?: readonly string[] } | undefined;
  keys?: readonly { fr?: string; en?: string }[] | undefined;
  dose?:
    | { type?: string | undefined; sets?: number; reps?: number; hold?: number; holdTop?: number; tempo?: string }
    | undefined;
  track?:
    | {
        mode?: string;
        planes?: Readonly<
          Record<
            string,
            | {
                metric?: string;
                delta?: number;
                from?: number;
                to?: number;
                min?: number;
                max?: number;
                minRepSec?: number;
                checks?: readonly { m?: string; cue: string; max?: number; min?: number }[];
                guard?: { cue: string } | undefined;
              }
            | undefined
          >
        >;
      }
    | null
    | undefined;
}

/**
 * Précisions cliniques par exercice, quand la description de la bibliothèque est trop courte pour éviter un contresens du
 * modèle. `forbidden` : motifs (toutes langues) qui trahissent un conseil faux pour cet exercice → le texte est rejeté.
 */
interface CoachNote {
  readonly note: string;
  readonly forbidden?: readonly RegExp[];
}
/** Libellé clinique des gardes du suivi (condition qui invalide la répétition). */
const GUARDS: Readonly<Record<string, string>> = {
  guardOpenHand: 'the hand closes into a fist (it must stay open between fingertip touches)',
};

export const COACH_NOTES: Readonly<Record<string, CoachNote>> = {
  thumb_opp: {
    note: 'This is a SEQUENCE: the thumb tip touches the pad of each finger one after the other (index, middle, ring, little), then the hand reopens between fingers. It is NOT a single thumb–index ring: never ask for a "perfect circle/round O" between thumb and index. The key point "Make an O, not a D" only means: keep the thumb joint rounded (not hyperextended) while touching a fingertip.',
    forbidden: [
      /\b(perfect|round)\s+(circle|ring|o)\b/i,
      /\b(circle|ring)\b.{0,30}\b(thumb|index)\b/i,
      /\b(rond|cercle|anneau)\b.{0,30}\b(pouce|index)\b/i,
      /\b(pouce|index)\b.{0,30}\b(rond|cercle|anneau)\b/i,
      /\b(círculo|circulo|anillo)\b/i,
      /\b(círculo|anel)\b/i,
      /圆圈|圆形|圆环/,
      /دائرة/,
    ],
  },
  wrist_rom: {
    note: 'Active wrist flexion then extension through the comfortable range, forearm supported. Each repetition is one full flexion + extension cycle; comment on range and smoothness only from the DATA.',
  },
};

/** Identifiant de bibliothèque d'un exercice (identité, sinon nom anglais). */
export function exerciseId(ex: ExerciseLike | null | undefined): string | null {
  if (!ex) return null;
  const lib = EXERCISES as unknown as Record<string, ExerciseLike>;
  for (const [id, e] of Object.entries(lib)) if (e === ex) return id;
  const en = ex.name?.en;
  if (en) for (const [id, e] of Object.entries(lib)) if (e.name?.en === en) return id;
  return null;
}

/** Cherche un exercice par un de ses noms (fr, en ou nom localisé fourni par l'appelant). */
export function exerciseByName(
  name: string | null | undefined,
  localized?: (e: ExerciseLike) => string,
): string | null {
  const n = norm(name);
  if (!n) return null;
  const lib = EXERCISES as unknown as Record<string, ExerciseLike>;
  for (const [id, e] of Object.entries(lib))
    if (norm(e.name?.en) === n || norm(e.name?.fr) === n || (localized && norm(localized(e)) === n)) return id;
  return null;
}

export interface ExerciseBrief {
  readonly id: string | null;
  readonly nameEn: string;
  readonly nameFr: string;
  readonly region: string;
  readonly steps: readonly string[];
  readonly keyPoints: readonly string[];
  readonly note: string | null;
  readonly forbidden: readonly RegExp[];
  /** Comment l'app décide qu'une répétition est valide (critères de validité). */
  readonly validity: readonly string[];
  readonly prescription: string;
}

/** Fiche d'un exercice : texte de la bibliothèque, critères de suivi, précisions cliniques. `metricInfo` : sens des mesures. */
export function exerciseBrief(
  ex: ExerciseLike | null | undefined,
  fallbackName = '',
  metricInfo: Readonly<Record<string, string>> = {},
  planeId?: string | null,
): ExerciseBrief {
  const id = exerciseId(ex);
  const note = id ? COACH_NOTES[id] : undefined;
  const planes = ex?.track?.planes || {};
  const spec = (planeId && planes[planeId]) || Object.values(planes).find(Boolean);
  const mi = (m: string | undefined): string => (m ? metricInfo[m] || m : '');
  const validity: string[] = [];
  if (!ex?.track) validity.push('Guided exercise (timer + voice): the app does NOT analyse the technique.');
  else if (spec) {
    if (ex.track.mode === 'hold')
      validity.push(
        `Hold: time counts only while the tracked value (${mi(spec.metric)}) stays within the valid range${spec.min !== undefined || spec.max !== undefined ? ` (${spec.min ?? '–'} to ${spec.max ?? '–'})` : ''}.`,
      );
    else
      validity.push(
        `A repetition is full when the tracked movement (${mi(spec.metric)}) reaches the prescribed range${spec.delta !== undefined ? ` (change of ${spec.delta} from the start position)` : spec.from !== undefined && spec.to !== undefined ? ` (from ${spec.from} to ${spec.to})` : ''}${spec.minRepSec ? `, takes at least ${spec.minRepSec}s, ` : ', '}and shows no measured fault.`,
      );
    if (spec.guard)
      validity.push(
        `Guard: the repetition is rejected when ${GUARDS[spec.guard.cue] ?? `"${CUES[spec.guard.cue]?.en || spec.guard.cue}"`}.`,
      );
    const faults = (spec.checks || []).map((c) => CUES[c.cue]?.en || c.cue);
    if (faults.length) validity.push(`Measured faults: ${faults.join('; ')}.`);
  }
  const d = ex?.dose;
  const prescription = d
    ? d.type === 'hold'
      ? `hold ${d.hold ?? '?'}s per set`
      : `${d.reps ?? '?'} repetitions per set${d.holdTop ? `, hold ${d.holdTop}s at the end of the movement` : ''}${d.tempo ? `, tempo ${d.tempo}` : ''}`
    : '';
  return {
    id,
    nameEn: ex?.name?.en || fallbackName,
    nameFr: ex?.name?.fr || '',
    region: ex?.region || '',
    steps: ex?.steps?.en || [],
    keyPoints: (ex?.keys || []).map((k) => k.en || k.fr || '').filter(Boolean),
    note: note?.note || null,
    forbidden: note?.forbidden || [],
    validity,
    prescription,
  };
}

// ---------------------------------------------------------------- Faits d'une série

export interface SetFactsInput {
  readonly brief: ExerciseBrief;
  /** 'right' | 'left' | null (le suivi des mains/pieds est par côté). */
  readonly side?: string | null | undefined;
  readonly set?: number | undefined;
  readonly totalSets?: number | undefined;
  readonly mode?: 'reps' | 'hold' | 'guided' | string | undefined;
  readonly targetReps?: number | string | undefined;
  readonly holdSec?: number | null | undefined;
  readonly holdTargetSec?: number | null | undefined;
  readonly plane?: string | undefined;
  readonly painLimit?: number | undefined;
  readonly reps: readonly RepVerdict[];
  /** Défauts agrégés de la série {libellé anglais → nombre de répétitions}. */
  readonly faults?: Readonly<Record<string, number>> | undefined;
  readonly techniqueAnalysed?: boolean | undefined;
  readonly movementMatchPct?: number | null | undefined;
}

/** Faits vérifiables dérivés des données (sert à construire le prompt ET à contrôler le texte). */
export interface Facts {
  readonly brief: ExerciseBrief;
  /** Numéros de répétition présents dans les données. */
  readonly repNumbers: ReadonlySet<number>;
  /** Répétitions qu'on peut citer : partielles, rejetées ou avec compensation. */
  readonly notableReps: ReadonlySet<number>;
  /** Nombres acceptables comme « N répétitions ». */
  readonly counts: ReadonlySet<number>;
  /** Cible prescrite : acceptable seulement dans « 9 sur 10 répétitions » (jamais comme nombre de répétitions faites). */
  readonly target: number | null;
  /** Nombres acceptables suivis de % ou ° (± 1). */
  readonly numbers: readonly number[];
  readonly rejectedOrPartial: boolean;
}

export const countsOf = (reps: readonly RepVerdict[]): { valid: number; partial: number; rejected: number } => ({
  valid: reps.filter((r) => r.status === 'valid').length,
  partial: reps.filter((r) => r.status === 'partial').length,
  rejected: reps.filter((r) => r.status === 'rejected').length,
});

export function factsOf(i: SetFactsInput, extraNumbers: readonly number[] = []): Facts {
  const c = countsOf(i.reps);
  const counts = new Set<number>([c.valid, c.partial, c.rejected, c.valid + c.partial, i.reps.length, 0, 1]);
  const t = Number(i.targetReps);
  const numbers: number[] = [...extraNumbers];
  for (const r of i.reps) {
    if (r.romPct !== null && r.romPct !== undefined) numbers.push(r.romPct);
    if (r.durSec !== null && r.durSec !== undefined) numbers.push(r.durSec);
  }
  for (const k of Object.values(i.faults || {})) counts.add(k);
  if (i.movementMatchPct !== null && i.movementMatchPct !== undefined) numbers.push(i.movementMatchPct);
  if (i.holdSec !== null && i.holdSec !== undefined) numbers.push(i.holdSec);
  return {
    brief: i.brief,
    repNumbers: new Set(i.reps.map((r) => r.n)),
    notableReps: new Set(i.reps.filter((r) => r.status !== 'valid' || (r.faults || []).length > 0).map((r) => r.n)),
    counts,
    target: Number.isFinite(t) ? t : null,
    numbers,
    rejectedOrPartial: c.partial + c.rejected > 0,
  };
}

// ---------------------------------------------------------------- Prompts

/** Règles de fond communes à tous les appels IA de séance (anglais : plus fiable ; la langue de réponse est demandée à part). */
export const GROUNDING_RULES = [
  'Use ONLY the EXERCISE section and the DATA section. State nothing that is not in them.',
  'Describe only the exercise given: never mention, compare with or advise another exercise, and never give a technique instruction that contradicts the exercise description.',
  'Do not cite a specific repetition number (e.g. "the 8th rep") unless the DATA lists that repetition AND it is partial, rejected or has a compensation. Otherwise talk about totals or trends ("most repetitions", "the last ones").',
  'The local counter is authoritative: never praise a repetition or a set that the DATA marks PARTIAL or REJECTED as good; never invent numbers, angles, percentages or counts.',
  'Never diagnose and never change the program. If pain is above the limit, advise easing off and talking to their clinician.',
].join('\n');

/** Consigne de sortie (langue de l'IA, 1–2 phrases). */
export const outputRules = (maxWords = 40): string =>
  `Reply in ${aiLangInfo().label}, informal register (in French use "tu"), 1 to 2 short spoken sentences (max ${maxWords} words), warm and concrete, no markdown, no list, no greeting.`;

export function exerciseSection(
  b: ExerciseBrief,
  extra: { side?: string | null | undefined; plane?: string | undefined; painLimit?: number | undefined } = {},
): string {
  const lines = [
    'EXERCISE (from the clinic exercise library, authoritative):',
    `Name: ${b.nameEn}${b.nameFr ? ` (French: ${b.nameFr})` : ''}${b.region ? ` · region: ${b.region}` : ''}`,
    `Clinical description / demonstration (what the patient is asked to do):`,
    ...b.steps.map((s, i) => `  ${i + 1}. ${s}`),
  ];
  if (b.keyPoints.length) lines.push(`Key points: ${b.keyPoints.join('; ')}`);
  if (b.note) lines.push(`Clinical clarification: ${b.note}`);
  if (b.validity.length) lines.push(`How the app judges a repetition: ${b.validity.join(' ')}`);
  const ctx = [
    extra.side ? `side: ${extra.side}` : '',
    b.prescription ? `prescription: ${b.prescription}` : '',
    extra.plane ? `camera plane: ${extra.plane}` : '',
    extra.painLimit !== undefined ? `pain limit during exercise: ${extra.painLimit}/10` : '',
  ].filter(Boolean);
  if (ctx.length) lines.push(`Context: ${ctx.join(' · ')}`);
  return lines.join('\n');
}

const repLine = (r: RepVerdict): string => {
  const tag = r.status === 'valid' ? 'valid' : r.status === 'partial' ? 'PARTIAL' : 'REJECTED';
  const bits = [
    r.romPct !== null && r.romPct !== undefined ? `range ${Math.round(r.romPct)}% of target` : '',
    r.durSec !== null && r.durSec !== undefined ? `${r.durSec}s` : '',
    r.status !== 'valid' && r.reason ? `reason: ${r.reason}` : '',
    (r.faults || []).length
      ? `compensations: ${(r.faults || []).join(', ')}`
      : r.status === 'valid'
        ? 'no compensation'
        : '',
  ].filter(Boolean);
  return `  #${r.n} ${tag}${bits.length ? ' · ' + bits.join(' · ') : ''}`;
};

export function dataSection(i: SetFactsInput): string {
  const c = countsOf(i.reps);
  const lines = ['DATA (measured by the app, the ONLY facts you may state):'];
  lines.push(
    `Set ${i.set ?? '?'} of ${i.totalSets ?? '?'}${i.side ? ` · ${i.side} side` : ''}${i.mode === 'hold' ? ` · hold ${i.holdSec ?? 0}s of ${i.holdTargetSec ?? '?'}s` : ''}`,
  );
  if (i.techniqueAnalysed === false)
    lines.push(
      'The technique was NOT analysed (guided or manual set): do not comment on quality or form, only on effort/completion.',
    );
  if (i.mode !== 'hold')
    lines.push(
      `Counts: ${c.valid} valid, ${c.partial} partial, ${c.rejected} rejected${i.targetReps !== undefined ? ` (target ${i.targetReps})` : ''}.`,
    );
  if (i.reps.length) lines.push('Per repetition:', ...i.reps.map(repLine));
  const f = Object.entries(i.faults || {});
  if (f.length) lines.push(`Compensations seen in the set: ${f.map(([k, v]) => `${k} (${v}×)`).join(', ')}.`);
  if (i.movementMatchPct !== null && i.movementMatchPct !== undefined)
    lines.push(`Movement matched the demonstration ${i.movementMatchPct}% of the time.`);
  return lines.join('\n');
}

/** Prompt complet (système + texte utilisateur) d'un appel IA décrivant une série. */
export function setPrompt(i: SetFactsInput, role: string): { system: string; text: string } {
  return {
    system: `${role}\n${GROUNDING_RULES}\n${outputRules()}`,
    text: `${exerciseSection(i.brief, { side: i.side, plane: i.plane, painLimit: i.painLimit })}\n\n${dataSection(i)}`,
  };
}

// ---------------------------------------------------------------- Vérification locale du texte

export const norm = (s: unknown): string =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const ORD: Readonly<Record<string, number>> = {
  // en
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  // fr
  premiere: 1,
  premier: 1,
  deuxieme: 2,
  seconde: 2,
  troisieme: 3,
  quatrieme: 4,
  cinquieme: 5,
  sixieme: 6,
  septieme: 7,
  huitieme: 8,
  neuvieme: 9,
  dixieme: 10,
  onzieme: 11,
  douzieme: 12,
  // es / pt
  primera: 1,
  segunda: 2,
  tercera: 3,
  cuarta: 4,
  quinta: 5,
  sexta: 6,
  septima: 7,
  octava: 8,
  novena: 9,
  decima: 10,
  primeira: 1,
  terceira: 3,
  quarta: 4,
  setima: 7,
  oitava: 8,
  nona: 9,
};
const ZH: Readonly<Record<string, number>> = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};
const REPWORD = '(?:rep(?:etition|etiticao|eticao|eticion)?s?|repet\\w*|fois|time|vez|veces|vezes|round)';

/** Numéros de répétition précis cités dans un texte (toutes langues gérées : en, fr, es, pt, zh, ar). */
export function citedReps(text: string): number[] {
  const out: number[] = [];
  const s = norm(text);
  for (const m of s.matchAll(new RegExp(`\\b${REPWORD}\\s*(?:n°|no\\.?|num(?:ero)?|#|nº)?\\s*(\\d{1,2})\\b`, 'g')))
    out.push(+(m[1] as string));
  for (const m of s.matchAll(/(?:^|\s)#(\d{1,2})\b/g)) out.push(+(m[1] as string));
  for (const m of s.matchAll(
    new RegExp(`\\b(\\d{1,2})\\s*(?:st|nd|rd|th|e|eme|er|ere|ª|º)\\s+(?:\\w+\\s+)?${REPWORD}`, 'g'),
  ))
    out.push(+(m[1] as string));
  for (const m of s.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)\b/g)) out.push(+(m[1] as string));
  // ordinal en toutes lettres juste avant un mot « répétition » (jusqu'à 2 mots d'écart : « la huitième répétition »)
  const words = [...s.matchAll(/[a-z]+/g)].map((m) => m[0]);
  const repWord = new RegExp(`^${REPWORD}$`);
  words.forEach((w, i) => {
    if (!repWord.test(w)) return;
    for (const prev of [words[i - 1], words[i - 2]]) {
      const n = prev ? ORD[prev] : undefined;
      if (n) {
        out.push(n);
        break;
      }
    }
  });
  for (const m of s.matchAll(/第\s*(\d{1,2})\s*[次个下回]/g)) out.push(+(m[1] as string));
  for (const m of s.matchAll(/第\s*([一二两三四五六七八九十])\s*[次个下回]/g)) out.push(ZH[m[1] as string] as number);
  for (const m of s.matchAll(/(?:تكرار|التكرار|مرة)\s*(?:رقم\s*)?(\d{1,2})/g)) out.push(+(m[1] as string));
  return out;
}

const COUNT_RE = /(?:^|[^\d.,])(\d{1,3})(?:\s*\/\s*\d+)?\s+(?:[a-z]+\s+)?(?:reps?\b|repet\w*|repeticion\w*)/g;
const NUM_UNIT_RE = /(\d{1,3}(?:[.,]\d+)?)\s*(?:%|°|º|degres?|degrees?|grados|graus|度)/gi;

const POSITIVE =
  /\b(great|excellent|perfect|well done|nice|good job|good|bravo|beau|belle|super|parfait\w*|bien|tres bien|genial|excelente|perfecto|muito bem|otimo|ótimo|nice work)\b|太好了|很好|做得好|非常好|ممتاز|رائع|أحسنت/i;
/** Le texte félicite-t-il (en général) ? Sert à ne pas dire « bravo » après une répétition refusée. */
export const praises = (text: string): boolean => POSITIVE.test(norm(text)) || POSITIVE.test(text);

/** « N répétitions » : N doit être un compte réel, ou la cible quand elle est précédée de « sur / of / de ». */
const countOk = (n: number, before: string, facts: Facts): boolean =>
  facts.counts.has(n) || (facts.target === n && /(?:\bof|\bsur|\bde|\bsobre|\bem|\bout of|\/)\s*$/.test(before));

export interface Verified {
  readonly ok: boolean;
  /** Texte conservé (phrases valides, 2 phrases au plus) ; vide si rien n'est sûr. */
  readonly text: string;
  readonly reasons: readonly string[];
}

const splitSentences = (t: string): string[] =>
  t
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?。！？؟])\s*/u)
    .map((x) => x.trim())
    .filter(Boolean);

const closeTo = (n: number, list: readonly number[]): boolean => list.some((a) => Math.abs(a - n) <= 1.01);

/**
 * Contrôle le texte renvoyé par l'IA contre les faits. Retire les phrases qui : parlent d'un autre exercice, contiennent un
 * conseil interdit pour cet exercice, citent un numéro de répétition absent des données (ou sans fait notable), annoncent un
 * nombre de répétitions ou un % / ° absent des données. `ok:false` → l'appelant utilise le résumé local.
 */
export function verifyCoachText(
  raw: string,
  facts: Facts,
  opts: { maxSentences?: number; maxWords?: number; lastVerdict?: RepVerdict | null } = {},
): Verified {
  const reasons: string[] = [];
  const text = String(raw || '')
    .replace(/[*_`#>]+/g, '')
    .trim();
  if (!text) return { ok: false, text: '', reasons: ['empty'] };
  const mine = [norm(facts.brief.nameEn), norm(facts.brief.nameFr)].filter(Boolean);
  const lib = EXERCISES as unknown as Record<string, ExerciseLike>;
  const others: string[] = [];
  for (const [id, e] of Object.entries(lib)) {
    if (id === facts.brief.id) continue;
    for (const nm of [norm(e.name?.en), norm(e.name?.fr)])
      if (nm.length >= 8 && !mine.some((m) => m.includes(nm) || nm.includes(m))) others.push(nm);
  }
  const keep: string[] = [];
  for (const sentence of splitSentences(text)) {
    const n = norm(sentence);
    let bad: string | null = null;
    if (others.some((o) => n.includes(o))) bad = 'other_exercise';
    else if (facts.brief.forbidden.some((re) => re.test(sentence) || re.test(n))) bad = 'forbidden_advice';
    else if (citedReps(sentence).some((r) => !facts.repNumbers.has(r) || !facts.notableReps.has(r))) bad = 'rep_number';
    else if (
      facts.repNumbers.size &&
      [...n.matchAll(COUNT_RE)].some((m) => !countOk(+(m[1] as string), n.slice(0, m.index), facts))
    )
      bad = 'rep_count';
    else if (
      facts.numbers.length &&
      [...n.matchAll(NUM_UNIT_RE)].some((m) => !closeTo(parseFloat((m[1] as string).replace(',', '.')), facts.numbers))
    )
      bad = 'number';
    else if (
      opts.lastVerdict &&
      opts.lastVerdict.status !== 'valid' &&
      praises(sentence) &&
      !/\b(but|mais|pero|mas)\b|但|لكن/i.test(sentence)
    )
      bad = 'praise_rejected';
    if (bad) reasons.push(bad);
    else keep.push(sentence);
  }
  let words = keep.slice(0, opts.maxSentences ?? 2).join(' ');
  const maxW = opts.maxWords ?? 45;
  const w = words.split(/\s+/);
  if (w.length > maxW)
    words =
      w
        .slice(0, maxW)
        .join(' ')
        .replace(/[,;:]$/, '') + '…';
  return { ok: !!words, text: words, reasons };
}

// ---------------------------------------------------------------- Données de série (setSummaryData) → faits

/** Données d'un bilan de série telles que produites par `setSummaryData` (training.ts). */
export interface SetDataLike {
  exercise?: unknown;
  exerciseId?: unknown;
  side?: unknown;
  plane?: unknown;
  set?: unknown;
  totalSets?: unknown;
  mode?: unknown;
  target?: unknown;
  holdSec?: unknown;
  painLimit?: unknown;
  faults?: unknown;
  movementMatchesDemoPct?: unknown;
  techniqueNotAnalysed?: unknown;
  perRep?: unknown;
  [k: string]: unknown;
}

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Fiche de l'exercice d'une série : par identifiant, sinon par nom. */
export function briefOfData(d: SetDataLike, metricInfo: Readonly<Record<string, string>> = {}): ExerciseBrief {
  const id = typeof d.exerciseId === 'string' ? d.exerciseId : exerciseByName(String(d.exercise ?? ''));
  const ex = id ? ((EXERCISES as unknown as Record<string, ExerciseLike>)[id] ?? null) : null;
  return exerciseBrief(ex, String(d.exercise ?? ''), metricInfo, typeof d.plane === 'string' ? d.plane : null);
}

/** Faits d'une série à partir des données du bilan (répétitions réelles, statut, raison, compensations). */
export function setFactsInputOf(d: SetDataLike, metricInfo: Readonly<Record<string, string>> = {}): SetFactsInput {
  const reps: RepVerdict[] = (Array.isArray(d.perRep) ? (d.perRep as Record<string, unknown>[]) : []).map((r, i) => {
    const status: RepStatus = r['status'] === 'partial' || r['status'] === 'rejected' ? r['status'] : 'valid';
    const fl = Array.isArray(r['faults']) ? (r['faults'] as unknown[]).map((f) => cueEn(String(f))) : [];
    return {
      n: num(r['n']) ?? i + 1,
      status,
      romPct: num(r['rangePct']),
      durSec: num(r['sec']),
      reason: typeof r['reason'] === 'string' ? r['reason'] : null,
      faults: fl,
    };
  });
  const faults: Record<string, number> = {};
  if (d.faults && typeof d.faults === 'object')
    for (const [k, v] of Object.entries(d.faults as Record<string, unknown>)) faults[cueEn(k)] = num(v) ?? 0;
  const hold = d.mode === 'hold';
  return {
    brief: briefOfData(d, metricInfo),
    side: typeof d.side === 'string' ? d.side : null,
    set: num(d.set) ?? undefined,
    totalSets: num(d.totalSets) ?? undefined,
    mode: typeof d.mode === 'string' ? d.mode : undefined,
    targetReps: hold ? undefined : (d.target as number | string | undefined),
    holdSec: hold ? num(d.holdSec) : null,
    holdTargetSec: hold ? num(parseFloat(String(d.target))) : null,
    plane: typeof d.plane === 'string' ? d.plane : undefined,
    painLimit: num(d.painLimit) ?? undefined,
    reps,
    faults,
    techniqueAnalysed: !d.techniqueNotAnalysed,
    movementMatchPct: num(d.movementMatchesDemoPct),
  };
}

const SET_ROLE =
  'You are a musculoskeletal rehab coach supervised by a physiatrist, commenting on ONE set the patient just finished. Give ONE priority correction (only if the DATA shows a partial/rejected repetition or a compensation) and ONE encouragement that is true to the DATA. If an image is provided it only illustrates posture; the DATA wins.';

/** Prompt du commentaire de fin de série : contexte exact de l'exercice + données réelles par répétition. */
export function buildSetPrompt(
  d: SetDataLike,
  metricInfo: Readonly<Record<string, string>> = {},
): { system: string; text: string } {
  return setPrompt(setFactsInputOf(d, metricInfo), SET_ROLE);
}

/** Contrôle (et abrège) le commentaire de série renvoyé par l'IA. `ok:false` → résumé local. */
export function verifySetComment(d: SetDataLike, text: string): Verified {
  return verifyCoachText(text, factsOf(setFactsInputOf(d)));
}
