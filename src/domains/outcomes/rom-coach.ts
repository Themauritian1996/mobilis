// Coach vocal de l'amplitude articulaire (écran ROM) : logique pure. Trois moments :
//  - « start »  : position de départ (mesures locales : problèmes détectés, valeur de départ, plage acceptée) ;
//  - « move »   : consignes pendant le mouvement (vitesse, mouvement qui n'avance pas, articulation peu visible) ;
//  - « result » : annonce du résultat, comparé à la mesure précédente, à la base et à la norme du test.
// Le modèle ne reçoit que des FAITS (fiche du test + mesures) ; toutes les comparaisons sont calculées ici, pas par le modèle.
// Son texte est contrôlé (chiffres, autre test, sens de la comparaison) avant d'être dit ; sinon repli local.
// La voix passe par UNE seule file (RomVoiceQueue) partagée avec les consignes locales existantes (Voicer).
import { aiLangInfo } from '../../core/i18n/engine.ts';
import { t } from '../../../www/js/i18n.js';
import { norm } from '../rehab/coach-context.ts';
import { TESTS, type RomTestInfo, type Voicer, fmtVal } from './rom.ts';

// ---------------------------------------------------------------- Fiche du test

export interface RomBrief {
  readonly id: string;
  readonly nameEn: string;
  readonly nameFr: string;
  readonly side: 'right' | 'left' | null;
  readonly view: string;
  readonly unit: '°' | '%';
  readonly how: string;
  readonly camera: string;
  readonly limits: string;
  readonly startInstr: string;
  readonly startRange: readonly [number, number] | null;
  readonly normal: {
    readonly ref: number;
    readonly lo: number | null;
    readonly hi: number | null;
    readonly src: string;
  };
  /** true : valeur de déficit (0 = normal) — « normal ≈ 0 ». */
  readonly deficit: boolean;
  /** +1 : plus grand = mieux ; −1 : plus petit = mieux. */
  readonly dir: 1 | -1;
  readonly lowConfidence: boolean;
}

export function romBrief(T: RomTestInfo, sd: string | null | undefined): RomBrief {
  return {
    id: T.id,
    nameEn: T.name.en,
    nameFr: T.name.fr,
    side: sd === 'R' ? 'right' : sd === 'L' ? 'left' : null,
    view: T.view === 'side' ? 'side-on (profile)' : 'facing the phone',
    unit: T.unit === '%' ? '%' : '°',
    how: T.how.en,
    camera: T.cam.en,
    limits: T.note.en,
    startInstr: T.start?.instr.en ?? '',
    startRange: T.start ? [T.start.lo, T.start.hi] : null,
    normal: { ref: T.normal.ref, lo: T.normal.lo ?? null, hi: T.normal.hi ?? null, src: T.normal.src ?? '' },
    deficit: !!T.deficit,
    dir: T.dir === -1 ? -1 : 1,
    lowConfidence: !!T.lowConfidence,
  };
}

const unitWord = (b: RomBrief): string => (b.unit === '%' ? '%' : '°');

export function briefSection(b: RomBrief): string {
  const n = b.normal;
  return [
    'RANGE-OF-MOTION TEST (from the clinic test catalogue, authoritative):',
    `Name: ${b.nameEn} (French: ${b.nameFr})${b.side ? ` · ${b.side} side` : ''} · camera: ${b.view}`,
    `Movement asked: ${b.how}`,
    b.startInstr
      ? `Starting position: ${b.startInstr}${b.startRange ? ` (accepted start value ${b.startRange[0]} to ${b.startRange[1]}${unitWord(b)})` : ''}`
      : '',
    `Camera setup: ${b.camera}`,
    `Known limits of this measure: ${b.limits}`,
    `Reference (norm): ${b.deficit ? 'about 0 (value is a deficit)' : `${n.ref}${unitWord(b)}${n.lo !== null && n.hi !== null ? ` (range ${n.lo}–${n.hi}${unitWord(b)})` : ''}`}${n.src ? ` — source: ${n.src}` : ''}`,
    `Direction: ${b.dir === 1 ? 'a larger value is better' : 'a smaller value is better'}.`,
    'The value is an ESTIMATE from a 2D phone camera (not a goniometer).',
  ]
    .filter(Boolean)
    .join('\n');
}

export const ROM_RULES = [
  'Use ONLY the TEST section and the DATA section. State nothing that is not in them.',
  'Never invent or compute numbers: quote only values present in DATA (comparisons are already computed there).',
  'Talk only about this test; never mention another test or exercise.',
  'Never diagnose, never interpret clinically (no "stiff", "pathological"), never promise recovery. The clinician interprets.',
].join('\n');

const lang = (words: number, sentences: string): string =>
  `Reply in ${aiLangInfo().label}, informal register (in French use "tu"), ${sentences} (max ${words} words), spoken style, no markdown, no list, no greeting.`;

// ---------------------------------------------------------------- Faits

export interface RomStartFacts {
  /** Problèmes de position détectés par l'app (codes lisibles). */
  readonly issues: readonly string[];
  readonly startValue: number | null;
  readonly nearSide: 'right' | 'left' | 'unknown';
  readonly ratio: number | null;
}

export type MoveTrigger = 'started' | 'fast' | 'stalled' | 'low_vis';

export interface RomMoveFacts {
  readonly trigger: MoveTrigger;
  readonly trial: number;
  readonly trials: number;
  readonly current: number | null;
  readonly peak: number | null;
  readonly start: number | null;
  /** Déplacement depuis le départ (° ou %). */
  readonly travel: number;
  /** Vitesse angulaire lissée (°/s ou %/s) : 0 si inconnue. */
  readonly speed: number;
  readonly fastLimit: number;
  readonly visibility: number | null;
  readonly outOfPlane: boolean;
}

export interface RomTrialFact {
  readonly deg: number;
  readonly conf: number;
  readonly confLabel: string;
}

export interface RomResultFacts {
  readonly value: number;
  readonly conf: number;
  readonly confLabel: string;
  readonly method: string;
  readonly previous: number | null;
  readonly baseline: number | null;
  /** Variation « améliorée » = dir × (nouvelle − ancienne) ; positive = mieux. */
  readonly vsPrevious: number | null;
  readonly vsBaseline: number | null;
  readonly pctNormal: number | null;
  readonly otherSide: number | null;
  readonly trials: readonly RomTrialFact[];
}

/** En dessous de ce seuil, une variation est dans l'erreur de mesure de la caméra (≈ ±3°). */
export const NOISE = 3;
export type Change = 'better' | 'worse' | 'same';
export const changeOf = (d: number | null, unit: '°' | '%' = '°'): Change | null =>
  d === null ? null : Math.abs(d) < (unit === '%' ? 5 : NOISE) ? 'same' : d > 0 ? 'better' : 'worse';

export function resultFactsOf(i: {
  brief: RomBrief;
  value: number;
  conf: number;
  confLabel: string;
  method: string;
  previous: number | null;
  baseline: number | null;
  otherSide: number | null;
  trials: readonly RomTrialFact[];
}): RomResultFacts {
  const r1 = (x: number): number => Math.round(x * 10) / 10;
  const b = i.brief;
  return {
    value: r1(i.value),
    conf: i.conf,
    confLabel: i.confLabel,
    method: i.method,
    previous: i.previous,
    baseline: i.baseline,
    vsPrevious: i.previous !== null ? r1(b.dir * (i.value - i.previous)) : null,
    vsBaseline: i.baseline !== null ? r1(b.dir * (i.value - i.baseline)) : null,
    pctNormal: !b.deficit && b.normal.ref > 0 ? Math.round((i.value / b.normal.ref) * 100) : null,
    otherSide: i.otherSide,
    trials: i.trials,
  };
}

const f = (x: number | null, u: string): string => (x === null ? 'n/a' : `${Math.round(x * 10) / 10}${u}`);
const sgn = (x: number, u: string): string => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)}${u}`;

const START_ISSUES: Readonly<Record<string, string>> = {
  lost: 'the joint/body is not visible or not tracked',
  turnSide: 'the patient is not side-on to the phone',
  turnFront: 'the patient is not facing the phone',
  wrongSide: 'the wrong side of the body faces the phone',
  startLow: 'the starting angle is below the accepted start range',
  startHigh: 'the starting angle is above the accepted start range',
};

/** Faits de position de départ à partir de la vérification locale (`checkStart`) et de l'échantillon (`sampleOf`). */
export function startFactsOf(
  chk: { issues: readonly string[]; near: 'L' | 'R' | null; deg: number | null },
  s: { ratio: number | null } | null,
): RomStartFacts {
  return {
    issues: chk.issues.map((i) => START_ISSUES[i] ?? i),
    startValue: chk.deg !== null && Number.isFinite(chk.deg) ? Math.round(chk.deg) : null,
    nearSide: chk.near === 'R' ? 'right' : chk.near === 'L' ? 'left' : 'unknown',
    ratio: s && s.ratio !== null ? s.ratio : null,
  };
}

export function startData(s: RomStartFacts, b: RomBrief): string {
  return [
    'DATA (measured by the app, the ONLY facts you may state):',
    `Position problems detected: ${s.issues.length ? s.issues.join(', ') : 'none'}.`,
    `Current start value: ${f(s.startValue, unitWord(b))}${b.startRange ? ` (accepted ${b.startRange[0]} to ${b.startRange[1]}${unitWord(b)})` : ''}.`,
    `Side of the body facing the camera: ${s.nearSide}.`,
    s.ratio !== null ? `Shoulder/trunk ratio: ${s.ratio.toFixed(2)}.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const TRIGGER_TEXT: Readonly<Record<MoveTrigger, string>> = {
  started:
    'The patient just started moving: give ONE short instruction about how to move (slow, controlled, in the right plane) taken from the movement asked.',
  fast: 'The movement is too fast for a reliable measurement: ask for a slower, controlled movement.',
  stalled:
    'The movement is not progressing toward the end position: encourage going a little further if comfortable, or holding the end position.',
  low_vis: 'The joint is poorly visible to the camera: ask to keep it visible and stay in the same plane.',
};

export function moveData(m: RomMoveFacts, b: RomBrief): string {
  const u = unitWord(b);
  return [
    'DATA (measured by the app, the ONLY facts you may state):',
    `Trial ${m.trial} of ${m.trials}.`,
    `Start ${f(m.start, u)} · now ${f(m.current, u)} · furthest so far ${f(m.peak, u)} · travelled ${f(m.travel, u)}.`,
    `Speed ${Math.round(m.speed)}${u}/s (the app wants it below ${m.fastLimit}${u}/s).`,
    m.visibility !== null ? `Joint visibility ${Math.round(m.visibility * 100)}%.` : '',
    `Out of the camera plane: ${m.outOfPlane ? 'yes' : 'no'}.`,
    `Situation: ${TRIGGER_TEXT[m.trigger]}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function resultData(r: RomResultFacts, b: RomBrief): string {
  const u = unitWord(b);
  const cmp = (label: string, d: number | null): string => {
    const c = changeOf(d, b.unit);
    return d === null || c === null
      ? `${label}: none (first measure).`
      : `${label}: ${sgn(d, u)} → ${c === 'same' ? 'unchanged (within the camera measurement error)' : c === 'better' ? 'BETTER' : 'WORSE'}.`;
  };
  return [
    'DATA (measured by the app, the ONLY facts you may state):',
    `Result today (best reliable trial): ${f(r.value, u)} — confidence ${r.confLabel} (${Math.round(r.conf * 100)}%), method ${r.method}.`,
    `Previous measure: ${f(r.previous, u)} · first measure (baseline): ${f(r.baseline, u)}.`,
    cmp('Change vs previous measure', r.vsPrevious),
    cmp('Change vs first measure', r.vsBaseline),
    r.pctNormal !== null
      ? `Percent of the norm (${b.normal.ref}${u}): ${r.pctNormal}%.`
      : b.deficit
        ? 'Norm: about 0 (value is a deficit).'
        : '',
    r.otherSide !== null ? `Other side, last measure: ${f(r.otherSide, u)}.` : '',
    `Trials: ${r.trials.map((x, i) => `#${i + 1} ${f(x.deg, u)} (${x.confLabel})`).join(', ')}.`,
  ]
    .filter(Boolean)
    .join('\n');
}

export type RomStage = 'start' | 'move' | 'result';

const ROLE: Readonly<Record<RomStage, string>> = {
  start:
    'You are a voice coach guiding a patient into the correct STARTING position before a camera range-of-motion measurement. Talk only about the starting posture and which side faces the phone; never contradict the local measurements.',
  move: 'You are a voice coach during a camera range-of-motion measurement. Give ONE short spoken instruction fitted to the situation described in DATA (pace, plane, visibility, going further). Never say the measurement result.',
  result:
    'You are a coach announcing a range-of-motion result to the patient: say today\'s value, then how it compares with the previous measure (and the norm if given). Be honest: if the change is "unchanged (within the camera measurement error)", do not call it progress; if WORSE, say so gently without alarm. 1–2 sentences.',
};

/** Prompt complet d'un moment du coach d'amplitude. `withImage` : une image annotée est jointe (consentement donné). */
export function romPrompt(
  stage: RomStage,
  b: RomBrief,
  data: string,
  withImage: boolean,
): { system: string; text: string } {
  const out = stage === 'result' ? lang(40, '1 to 2 sentences') : lang(14, '1 short sentence');
  const img = withImage
    ? stage === 'start'
      ? "An image is attached: the raw camera view, NOT mirrored (the patient's right side appears on the left of the image when they face the camera), with the measured joints in orange. The measurements win over your visual impression."
      : 'An image is attached with the measured joints in orange; the measurements win over your visual impression.'
    : 'No image is provided: rely only on the measurements.';
  return { system: `${ROLE[stage]}\n${ROM_RULES}\n${img}\n${out}`, text: `${briefSection(b)}\n\n${data}` };
}

// ---------------------------------------------------------------- Détection locale des moments du mouvement

export interface MoveSample {
  /** Horloge (ms). */
  readonly now: number;
  readonly deg: number | null;
  readonly vis: number | null;
  readonly outOfPlane: boolean;
  /** 'holding' : le maintien est en cours (le décompte local parle). */
  readonly state: string;
}

/**
 * Décide QUAND un commentaire d'amplitude est utile pendant le mouvement (le modèle décide du texte) : départ du mouvement,
 * mouvement trop rapide, mouvement qui n'avance pas, articulation peu visible. Écart minimal entre deux remarques, plafond par
 * essai, silence pendant le maintien (décompte local).
 */
export class MoveMonitor {
  static readonly GAP = 7000;
  static readonly MAX_PER_TRIAL = 3;
  readonly fastLimit: number;
  private start: number | null = null;
  private peak: number | null = null;
  private cur: number | null = null;
  private speed = 0;
  private prev: { t: number; d: number } | null = null;
  private said = 0;
  private lastSay = -Infinity;
  private begun = false;
  private lastProgress = 0;
  private lowSince = 0;
  private outOfPlane = false;
  private vis: number | null = null;
  readonly brief: RomBrief;
  private readonly minTravel: number;
  constructor(brief: RomBrief, minTravel: number) {
    this.brief = brief;
    this.minTravel = minTravel;
    this.fastLimit = brief.unit === '%' ? 60 : 80;
  }
  reset(): void {
    this.start = this.peak = this.cur = this.prev = null;
    this.speed = 0;
    this.said = 0;
    this.lastSay = -Infinity;
    this.begun = false;
    this.lastProgress = 0;
    this.lowSince = 0;
  }
  /** Retourne le moment à commenter, ou null. */
  push(s: MoveSample): MoveTrigger | null {
    this.outOfPlane = s.outOfPlane;
    this.vis = s.vis;
    if (s.deg === null || !Number.isFinite(s.deg)) return null;
    this.cur = s.deg;
    if (this.start === null) {
      this.start = s.deg;
      this.lastProgress = s.now;
    }
    const dir = this.brief.dir;
    if (this.peak === null || dir * (s.deg - this.peak) > 0) {
      if (this.peak === null || Math.abs(s.deg - this.peak) > 2) this.lastProgress = s.now;
      this.peak = s.deg;
    }
    if (this.prev && s.now > this.prev.t) {
      const v = (Math.abs(s.deg - this.prev.d) / (s.now - this.prev.t)) * 1000;
      this.speed = this.speed ? this.speed * 0.8 + v * 0.2 : v;
    }
    this.prev = { t: s.now, d: s.deg };
    if (s.state === 'holding' || s.state === 'fired') return null;
    if (this.said >= MoveMonitor.MAX_PER_TRIAL || s.now - this.lastSay < MoveMonitor.GAP) return null;
    const travel = Math.abs(s.deg - (this.start as number));
    let trig: MoveTrigger | null = null;
    if (!this.begun && travel > Math.max(6, Math.min(12, this.minTravel * 0.4))) {
      this.begun = true;
      trig = 'started';
    } else if (this.begun && this.speed > this.fastLimit) trig = 'fast';
    else if (this.begun && s.now - this.lastProgress > 5000 && travel < this.minTravel) trig = 'stalled';
    if (s.vis !== null && s.vis < 0.5) {
      this.lowSince = this.lowSince || s.now;
      if (!trig && s.now - this.lowSince > 1200) trig = 'low_vis';
    } else this.lowSince = 0;
    if (trig) {
      this.said++;
      this.lastSay = s.now;
      if (trig === 'stalled') this.lastProgress = s.now;
    }
    return trig;
  }
  facts(trigger: MoveTrigger, trial: number, trials: number): RomMoveFacts {
    return {
      trigger,
      trial,
      trials,
      current: this.cur,
      peak: this.peak,
      start: this.start,
      travel: this.cur !== null && this.start !== null ? Math.round(Math.abs(this.cur - this.start)) : 0,
      speed: this.speed,
      fastLimit: this.fastLimit,
      visibility: this.vis,
      outOfPlane: this.outOfPlane,
    };
  }
}

// ---------------------------------------------------------------- Vérification du texte

const BETTER =
  /\b(improv\w*|progress\w*|gain\w*|better|increase\w*|up from|mieux|amelior\w*|progres\w*|gagn\w*|augment\w*|mejor\w*|aument\w*|melhor\w*|ganh\w*)\b|进步|改善|提高|增加|تحسن|زيادة/i;
const WORSE =
  /\b(worse|decreas\w*|declin\w*|lost|drop\w*|lower than|less than|moins|diminu\w*|baisse\w*|recul\w*|regress\w*|peor|menos|disminu\w*|pior|reduz\w*)\b|下降|减少|退步|تراجع|انخفاض/i;

export interface RomVerified {
  readonly ok: boolean;
  readonly text: string;
  readonly reasons: readonly string[];
}

const closeTo = (n: number, list: readonly number[]): boolean => list.some((a) => Math.abs(a - n) <= 1.01);

/**
 * Contrôle le texte d'amplitude : chiffres (°, %, degrés) présents dans les faits ; sens de la comparaison conforme au calcul
 * local ; aucun autre test cité ; pas de diagnostic. Les phrases fautives sont retirées ; rien de sûr → ok:false (repli local).
 */
export function verifyRomText(
  raw: string,
  b: RomBrief,
  stage: RomStage,
  allowed: readonly number[],
  change?: { prev: Change | null; base: Change | null },
): RomVerified {
  const reasons: string[] = [];
  const text = String(raw || '')
    .replace(/[*_`#>]+/g, '')
    .trim();
  if (!text) return { ok: false, text: '', reasons: ['empty'] };
  const mine = [norm(b.nameEn), norm(b.nameFr)];
  const others: string[] = [];
  for (const [id, T] of Object.entries(TESTS as unknown as Record<string, RomTestInfo | undefined>)) {
    if (!T || id === b.id) continue;
    for (const nm of [norm(T.name.en), norm(T.name.fr)])
      if (nm.length >= 8 && !mine.some((m) => m.includes(nm) || nm.includes(m))) others.push(nm);
  }
  const keep: string[] = [];
  for (const sentence of text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?。！？؟])\s*/u)
    .filter(Boolean)) {
    const n = norm(sentence);
    let bad: string | null = null;
    if (others.some((o) => n.includes(o))) bad = 'other_test';
    else if (
      [...n.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s*(?:%|°|º|degres?|degrees?|grados|graus|度)/g)].some(
        (m) => !closeTo(parseFloat((m[1] as string).replace(',', '.')), allowed),
      )
    )
      bad = 'number';
    else if (/\b(diagnos\w*|pathologi\w*|raideur severe|severe stiffness|arthrit\w*|capsulit\w*)\b/.test(n))
      bad = 'diagnosis';
    else if (stage === 'result' && change) {
      const c = change.prev ?? change.base;
      if (c === 'worse' && BETTER.test(sentence) && !/\b(not|no|pas|sin|nao|没有)\b/i.test(sentence)) bad = 'direction';
      if (c === 'better' && WORSE.test(sentence) && !/\b(not|no|pas|sin|nao|没有)\b/i.test(sentence)) bad = 'direction';
      if (c === 'same' && BETTER.test(sentence) && !/\b(not|no|pas|sin|nao|没有)\b/i.test(sentence)) bad = 'direction';
    }
    if (bad) reasons.push(bad);
    else keep.push(sentence);
  }
  const max = stage === 'result' ? 2 : 1;
  let out = keep.slice(0, max).join(' ');
  const w = out.split(/\s+/);
  const maxW = stage === 'result' ? 45 : 18;
  if (w.length > maxW) out = w.slice(0, maxW).join(' ') + '…';
  return { ok: !!out, text: out, reasons };
}

/** Nombres autorisés dans un texte de résultat. */
export function allowedNumbers(r: RomResultFacts, b: RomBrief): number[] {
  const out: number[] = [r.value, ...r.trials.map((x) => x.deg), Math.round(r.conf * 100)];
  for (const x of [r.previous, r.baseline, r.pctNormal, r.otherSide, r.vsPrevious, r.vsBaseline])
    if (x !== null) out.push(x, Math.abs(x));
  out.push(b.normal.ref);
  if (b.normal.lo !== null) out.push(b.normal.lo);
  if (b.normal.hi !== null) out.push(b.normal.hi);
  return out;
}

// ---------------------------------------------------------------- Repli local (hors ligne / sans clé / texte rejeté)

/** Phrase de comparaison construite sans IA (traduite dans les 6 langues). */
export function localResultText(r: RomResultFacts, b: RomBrief): string {
  const u = (n: number): string =>
    b.unit === '%' ? t('rom_pctSpoken', { n: Math.round(n) }) : t('rom_degSpoken', { n: Math.round(n) });
  const parts: string[] = [];
  const c = changeOf(r.vsPrevious, b.unit);
  if (r.vsPrevious === null) parts.push(t('rom_cmpFirst'));
  else if (c === 'same') parts.push(t('rom_cmpSame'));
  else if (c === 'better') parts.push(t('rom_cmpBetter', { d: u(Math.abs(r.vsPrevious)) }));
  else parts.push(t('rom_cmpWorse', { d: u(Math.abs(r.vsPrevious)) }));
  if (r.pctNormal !== null) parts.push(t('rom_cmpNorm', { p: r.pctNormal, n: fmtVal(b.normal.ref, { unit: b.unit }) }));
  return parts.join(' ');
}

/** Consigne locale correspondant à un moment du mouvement (repli si l'IA n'est pas disponible). */
export function localMoveText(trig: MoveTrigger): string | null {
  return trig === 'fast' ? t('rom_cuSlow') : trig === 'stalled' ? t('rom_cuMore') : null;
}

// ---------------------------------------------------------------- File de voix unique

export interface VoicePort {
  /** `lang` : 'app' = langue de l'interface (consignes locales), 'ai' = langue du coach IA. */
  speak(text: string, o: { interrupt: boolean; lang: 'app' | 'ai' }): void;
}

interface PendingAi {
  key: string;
  text: string;
  at: number;
  maxAgeMs: number;
  valid: (() => boolean) | undefined;
  interrupt: boolean;
  lang: 'app' | 'ai';
}

/**
 * UNE seule file de parole pour l'écran ROM : les consignes locales (Voicer) et les paroles du coach IA passent toutes par ici.
 * - `local` : consigne locale ; la porte du Voicer (écart minimal, durée estimée) décide ; elle COUPE l'IA en cours.
 * - `ai` : parole IA ; elle attend que la voix soit libre, remplace une parole IA plus ancienne en attente, et est abandonnée
 *   si elle est trop vieille ou si l'écran n'est plus dans l'étape voulue (`valid`).
 * `tick` (appelé à chaque image) lance la parole IA en attente dès que la voix est libre.
 */
export class RomVoiceQueue {
  private pending: PendingAi | null = null;
  private readonly voicer: Voicer;
  private readonly port: VoicePort;
  constructor(voicer: Voicer, port: VoicePort) {
    this.voicer = voicer;
    this.port = port;
  }
  local(key: string, text: string, now: number, o: { interrupt?: boolean; gap?: number } = {}): boolean {
    if (!this.voicer.offer(key, text, now, o.gap !== undefined ? { gap: o.gap } : {})) return false;
    this.pending = null; // une consigne locale prime : la parole IA en attente est périmée
    this.port.speak(text, { interrupt: o.interrupt ?? true, lang: 'app' });
    return true;
  }
  /** Parole locale déjà marquée par l'appelant (ex. résultat d'un essai) : la dit et occupe la voix. */
  localMarked(key: string, text: string, now: number, o: { interrupt?: boolean } = {}): void {
    this.voicer.mark(key, text, now);
    this.pending = null;
    this.port.speak(text, { interrupt: o.interrupt ?? true, lang: 'app' });
  }
  ai(item: {
    key: string;
    text: string;
    now: number;
    maxAgeMs?: number;
    valid?: () => boolean;
    interrupt?: boolean;
    /** Langue de la voix : 'ai' (défaut, texte de l'IA) ou 'app' (repli local dans la langue de l'interface). */
    lang?: 'app' | 'ai';
  }): void {
    this.pending = {
      key: item.key,
      text: item.text,
      at: item.now,
      maxAgeMs: item.maxAgeMs ?? 5000,
      valid: item.valid,
      interrupt: item.interrupt ?? false,
      lang: item.lang ?? 'ai',
    };
    this.tick(item.now);
  }
  /** Dit la parole IA en attente si la voix est libre ; retourne true si elle a été dite. */
  tick(now: number): boolean {
    const p = this.pending;
    if (!p) return false;
    if (now - p.at > p.maxAgeMs || (p.valid && !p.valid())) {
      this.pending = null;
      return false;
    }
    if (!this.voicer.idle(now)) return false;
    this.pending = null;
    this.voicer.mark(p.key, p.text, now);
    this.port.speak(p.text, { interrupt: p.interrupt, lang: p.lang });
    return true;
  }
  clear(): void {
    this.pending = null;
  }
  get hasPending(): boolean {
    return !!this.pending;
  }
}
