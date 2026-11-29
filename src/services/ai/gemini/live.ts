// Coach IA en direct : Gemini regarde la vidéo de la caméra pendant la série et corrige à voix haute.
// 1) API Live de Gemini (WebSocket) : 1 image/s en continu + un « CHECK » déclenché par les ÉVÈNEMENTS de la séance
//    (répétition terminée, défaut mesuré, main perdue / retrouvée ; écart minimal 3 s) avec une image fraîche ;
//    une minuterie lente (8 s) ne sert que de repli. Réponse vocale (PCM 24 kHz) + transcription.
// 2) Repli : une image analysée par Gemini (generateContent) sur les mêmes évènements, lue par la voix de l'appareil.
// Nécessite la clé Gemini personnelle (Profil → Coach IA). Les images vont à Google ; Mobilis n'en garde aucune.
// Code de www/js/live.js (v1.15).
import { aiLangInfo, getAiLang } from '../../../core/i18n/engine.ts';
import { CONFIG } from '../../../platform/assets.ts';
import { endLiveTurn, primeAudio, pushLive, stopAll } from '../../../platform/audio.ts';
import { setLiveTalking, speakAI } from '../../../platform/speech.ts';
import { fineKind, planeText, type ViewedExercise } from '../../../vision/exercise-view.ts';
import { PROXY_KEY, aiCount, aiKey, imageConsent } from '../../db/local/settings.ts';
import { geminiDirect } from './index.ts';

export { primeAudio };
export const MIN_GAP = 3000,
  FALLBACK_MS = 8000,
  FIRST_MS = 2500,
  FRAME_MS = 1000,
  FRAME_START_MS = 1500;

const WS =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
// Coach IA disponible (précis ou en direct) : une clé, ou l'accès partagé du clinicien (clé ou relais)
export const liveAvailable = (): boolean => !!aiKey();
// Le mode « direct » (WebSocket Gemini Live) exige une vraie clé : impossible par le relais HTTP → le coach précis le remplace
export const liveSocketAvailable = (): boolean =>
  !!aiKey() && aiKey() !== PROXY_KEY && typeof WebSocket !== 'undefined';

const REGISTER: Readonly<Record<string, string>> = {
  fr: 'French (Canada): ALWAYS address the patient informally with "tu" / "ton" / "ta", NEVER "vous" (the app itself says "tu")',
  es: 'Spanish: informal "tú", never "usted"',
  pt: 'Portuguese (Brazil): informal "você"/"tu", never "o senhor/a senhora"',
};
const speakLang = (): string =>
  REGISTER[getAiLang()] ||
  `${aiLangInfo().label}, informal and friendly register (the way you would talk to a friend, never formal)`;

// Similarité de deux remarques (mots normalisés en commun / le plus long) : > 0.7 → même idée
const norm = (t: unknown): string[] =>
  String(t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
export function similar(a: unknown, b: unknown): boolean {
  const A = new Set(norm(a)),
    B = new Set(norm(b));
  if (!A.size || !B.size) return false;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.max(A.size, B.size) > 0.7;
}

/**
 * Verdict LOCAL d'une répétition (compteur de l'app). Même forme que `RepVerdict` du domaine (domains/rehab/coach-context.ts) :
 * ce service n'importe pas les domaines, la compatibilité est structurelle.
 */
export interface LiveRepVerdict {
  n: number;
  status: 'valid' | 'partial' | 'rejected';
  romPct?: number | null | undefined;
  durSec?: number | null | undefined;
  reason?: string | null | undefined;
  faults?: readonly string[] | undefined;
}

/** Résultat du contrôle local d'un texte du coach (voir `verifyCoachText` du domaine). */
export interface LiveVerified {
  ok: boolean;
  text: string;
}

/** Contexte de l'exercice envoyé au modèle. */
export interface LiveContext {
  ex?: ViewedExercise | null | undefined;
  plane?: string | undefined;
  exercise: string;
  condition: string;
  target: number | string;
  painLimit: number | string;
  steps: string[];
  keys: string[];
  /**
   * Fiche exacte de l'exercice + règles de fond (texte prérédigé par ui/compat/live.ts d'après la bibliothèque) : si présente,
   * elle remplace « Correct technique / Key points » et le modèle ne doit rien affirmer au-delà.
   */
  brief?: string | undefined;
  /** Contrôle local du texte renvoyé (autre exercice, conseil interdit, félicitation d'une répétition refusée…). */
  verify?: ((text: string, last: LiveRepVerdict | null) => LiveVerified) | undefined;
}

function systemPrompt(c: LiveContext): string {
  return `You are a live musculoskeletal rehab coach supervised by a physiatrist, watching the patient through their phone's front camera (the image may be mirrored).
${
  c.brief
    ? c.brief
    : `Exercise: ${c.exercise}. Condition: ${c.condition}. Target: ${c.target}. Pain limit during exercise: ${c.painLimit}/10.
Correct technique: ${c.steps.join(' ')} Key points: ${c.keys.join('; ')}.`
}
${c.brief ? `Condition: ${c.condition}. Target: ${c.target}. Pain limit during exercise: ${c.painLimit}/10.\n` : ''}LOCAL COUNTER: the app counts repetitions with its own validity check and reports it in each CHECK ("Local counter"). It is authoritative: NEVER praise, congratulate or call good a repetition the counter marks PARTIAL or REJECTED; say instead, in a few words, what to fix according to the reason given. Praise only valid repetitions.
When you get a "CHECK" message, look at the latest video frame and reply with ONE very short spoken sentence (max 12 words) about the movement TECHNIQUE: the single most important correction you can actually see (use the technique steps and key points above), or, if the form is right, a short varied encouragement. NEVER repeat or rephrase an idea from the "last remarks" listed in the CHECK: say something new.
VISIBILITY: the CHECK says "Hand/Body visible and tracked by the app: yes/no". If yes, NEVER mention visibility, framing, or ask the patient to show/move/step back; the app's tracker is right, not your impression of the image. Only if it says no, briefly ask them to bring it back into view.
Camera: ${planeText(c)}.
The app also measures the movement with validated tracking and tells you its measurements in each CHECK: TRUST THEM over your visual impression.
Only give corrections that are part of the correct technique above; if you are not sure, encourage instead. The skeleton overlay (red joints = measured fault${c.ex && fineKind(c.ex) === 'hand' ? '; 21-point hand skeleton' : ''}) is drawn on the frames.${c.ex && fineKind(c.ex) ? ` Never ask the patient to show their ${fineKind(c.ex)} unless the CHECK says it is not tracked.` : ''}
Never count repetitions (the app counts). Never diagnose, never change the program. If they look in pain, tell them to ease off.
Always speak ${speakLang()}. Warm and simple, no jargon.`;
}

/** État de la séance lu à chaque CHECK. */
export interface LiveSessionState {
  reps?: number;
  target?: number | string;
  holdSec?: number | null;
  faults?: string[];
  measures?: string;
  tracked?: boolean;
  subject?: 'hand' | 'body' | 'foot' | string;
  paused?: boolean;
  phase?: string;
  lastRomPct?: number | null;
}

/** Détails d'un évènement de séance. */
export interface LiveEventInfo {
  n?: number;
  romPct?: number | null;
  faults?: string[];
  fault?: string;
  subject?: string;
  sec?: number | null;
  /**
   * Verdict du compteur local pour un évènement 'rep' (voir `LiveCoach.repVerdict`). Priorité : `status` explicite, sinon
   * `rejected: true`, sinon `full === false` → partielle, sinon valide. Aucun seuil n'est recalculé ici.
   */
  status?: 'valid' | 'partial' | 'rejected';
  rejected?: boolean;
  full?: boolean;
  /** Raison lisible (anglais) d'une répétition partielle / rejetée. */
  reason?: string;
  /** Durée de la répétition (s). */
  dur?: number;
}

/** Verdict local d'un évènement 'rep' (seul le drapeau du suivi compte). */
export function verdictOfInfo(i: LiveEventInfo): LiveRepVerdict {
  const status = i.status ?? (i.rejected ? 'rejected' : i.full === false ? 'partial' : 'valid');
  return {
    n: i.n ?? 0,
    status,
    romPct: i.romPct ?? null,
    durSec: i.dur ?? null,
    reason:
      status === 'valid'
        ? null
        : i.reason || (i.romPct !== null && i.romPct !== undefined ? `range reached ${i.romPct}% of target` : null),
    faults: i.faults ?? [],
  };
}

export type LiveEventKind = 'rep' | 'fault' | 'lost' | 'back';

export type LiveState = 'connecting' | 'live' | 'snapshot' | 'error' | 'off';

export interface LiveOptions {
  video?: HTMLVideoElement;
  mirror?: boolean;
  /** Image JPEG (base64) annotée du squelette, fournie par la séance. */
  frame?: (w: number) => string | null;
  /** Variante asynchrone (encodage JPEG par toBlob, sans bloquer le fil principal) : prioritaire sur `frame` pour le flux continu. */
  frameAsync?: (w: number) => Promise<string | null>;
  context: LiveContext;
  getState?: () => LiveSessionState;
  /** final : `true` quand la phrase est complète, `'drop'` quand elle répète la remarque précédente. */
  onText(text: string, final: boolean | 'drop'): void;
  onState(state: LiveState): void;
}

export interface LiveCoach {
  event(kind: LiveEventKind, info?: LiveEventInfo): void;
  /**
   * Reçoit le verdict du compteur local pour une répétition (équivalent de `event('rep', …)` avec un verdict explicite).
   * Le coach ne félicite jamais une répétition 'partial' / 'rejected' : le verdict est ajouté au CHECK, et si le modèle est en
   * train de parler quand un verdict négatif arrive, sa parole est coupée et un nouveau CHECK part aussitôt.
   */
  repVerdict(v: LiveRepVerdict): void;
  stop(): void;
}

interface LiveEvent {
  kind: string;
  info: LiveEventInfo | undefined;
  t: number;
}

interface LivePart {
  inlineData?: { data?: string };
  text?: string;
}
interface LiveMessage {
  setupComplete?: unknown;
  serverContent?: {
    interrupted?: boolean;
    modelTurn?: { parts?: LivePart[] };
    outputTranscription?: { text?: string };
    turnComplete?: boolean;
  };
  sessionResumptionUpdate?: { resumable?: boolean; newHandle?: string };
  goAway?: unknown;
}

type Timer = ReturnType<typeof setTimeout> | 0;

/**
 * Démarre le coach en direct.
 * @param o  video, mirror(bool), frame(w) → JPEG base64 annoté, context {exercise, condition, target, painLimit, steps[], keys[]},
 *           getState() → {reps, target, holdSec, faults[], measures, tracked(bool), subject('hand'|'body'|'foot'), paused, phase, lastRomPct},
 *           onText(text, final | 'drop'), onState(state)
 *           state : 'connecting' | 'live' | 'snapshot' | 'error' | 'off'
 * @returns {{stop: Function, event: Function}}  event(kind, info) : 'rep' {n, romPct, faults[]} | 'fault' {fault} | 'lost' {subject, sec} | 'back' {subject}
 */
export function startLiveCoach(o: LiveOptions): LiveCoach {
  const key = aiKey();
  aiCount(5); // une session Live compte pour 5 appels dans le plafond quotidien du clinicien
  let stopped = false,
    ws: WebSocket | null = null,
    frameTimer: Timer = 0,
    checkTimer: Timer = 0,
    modelIdx = 0,
    ready = false,
    busy = false,
    text = '',
    busyT: Timer = 0,
    evT: Timer = 0;
  let endTimer: Timer = 0,
    lastCheck = 0,
    snapTimer: Timer = 0,
    reconnects = 0,
    resumeHandle: string | null = null,
    setupFails = 0,
    noExtras = false;
  let events: LiveEvent[] = [],
    lastHadIssue = true,
    sent = 0,
    snapSend: ((fromEvent: boolean) => boolean) | null = null,
    drop = false;
  const remarks: string[] = []; // dernières remarques du coach (2 gardées) : on interdit de les répéter
  const verdicts: LiveRepVerdict[] = []; // verdicts du compteur local (série en cours)
  const lastVerdict = (): LiveRepVerdict | null => verdicts[verdicts.length - 1] ?? null;
  let frameStartT: Timer = 0;
  let speakingUntil = 0; // fin estimée de la parole déjà programmée
  const cv = document.createElement('canvas');
  primeAudio();

  const frame = (w = 512): string | null => {
    if (!imageConsent()) return null; // consentement explicite requis avant d'envoyer une image
    if (o.frame) return o.frame(w); // image annotée (squelette) fournie par la séance
    const v = o.video as HTMLVideoElement;
    if (!v.videoWidth) return null;
    cv.width = w;
    cv.height = Math.round((v.videoHeight / v.videoWidth) * w);
    const g = cv.getContext('2d') as CanvasRenderingContext2D;
    g.save();
    if (o.mirror) {
      g.translate(cv.width, 0);
      g.scale(-1, 1);
    }
    g.drawImage(v, 0, 0, cv.width, cv.height);
    g.restore();
    return cv.toDataURL('image/jpeg', 0.6).split(',')[1] as string;
  };
  // Image du flux continu : encodage JPEG ASYNCHRONE (toBlob, image réduite) pour ne pas bloquer le fil principal.
  // Séance fournissant déjà `frame` : appel différé hors du tick. Repli synchrone si toBlob est absent.
  const frameAsync = (w = 384): Promise<string | null> =>
    new Promise((resolve) => {
      if (!imageConsent()) return resolve(null);
      if (o.frameAsync) {
        const fa = o.frameAsync;
        setTimeout(() => {
          fa(w).then(resolve, () => resolve(null));
        }, 0);
        return;
      }
      if (o.frame) {
        const f = o.frame;
        setTimeout(() => resolve(f(w)), 0);
        return;
      }
      const v = o.video as HTMLVideoElement;
      if (!v || !v.videoWidth) return resolve(null);
      cv.width = w;
      cv.height = Math.round((v.videoHeight / v.videoWidth) * w);
      const g = cv.getContext('2d') as CanvasRenderingContext2D;
      g.save();
      if (o.mirror) {
        g.translate(cv.width, 0);
        g.scale(-1, 1);
      }
      g.drawImage(v, 0, 0, cv.width, cv.height);
      g.restore();
      if (typeof cv.toBlob !== 'function') return resolve(frame(w));
      cv.toBlob(
        (b) => {
          if (!b) return resolve(null);
          const r = new FileReader();
          r.onload = () => resolve(String(r.result).split(',')[1] ?? null);
          r.onerror = () => resolve(null);
          r.readAsDataURL(b);
        },
        'image/jpeg',
        0.55,
      );
    });
  const state = (): LiveSessionState => {
    try {
      return (o.getState && o.getState()) || {};
    } catch {
      return {};
    }
  };
  const isPaused = (): boolean => !!state().paused;
  const evText = (e: LiveEvent): string => {
    const i = e.info || {};
    if (e.kind === 'rep') {
      const v = verdictOfInfo(i);
      return `Rep ${i.n ?? '?'} just completed (local counter: ${v.status.toUpperCase()}${v.reason ? `, ${v.reason}` : ''})${i.romPct !== undefined && i.romPct !== null ? `, reached ${i.romPct}% of the target range` : ''}${(i.faults || []).length ? `, faults: ${(i.faults as string[]).join(', ')}` : ', no fault'}${v.status === 'valid' ? '' : '. Do NOT praise it'}`;
    }
    if (e.kind === 'fault') return `The app just measured a fault: ${i.fault}`;
    if (e.kind === 'lost')
      return `The app lost the ${i.subject || 'subject'} for ${i.sec !== undefined && i.sec !== null ? i.sec + 's' : 'a moment'}`;
    if (e.kind === 'back') return `The app tracks the ${i.subject || 'subject'} again`;
    return e.kind;
  };
  const checkText = (evs: LiveEvent[] = []): string => {
    const s = state(),
      subj = s.subject === 'hand' ? 'Hand' : s.subject === 'foot' ? 'Foot' : 'Body';
    const tracked = s.tracked !== false;
    const f =
      ((s.faults || []).length
        ? ` App-detected issues: ${(s.faults as string[]).join(', ')}.`
        : ' No fault measured by the app.') + (s.measures ? ` Measurements: ${s.measures}.` : '');
    const prog =
      s.holdSec !== undefined && s.holdSec !== null
        ? `Holding ${s.holdSec}s of ${s.target}s.`
        : `Rep ${s.reps || 0} of ${s.target}.`;
    const last = s.lastRomPct !== undefined && s.lastRomPct !== null ? ` Last rep range: ${s.lastRomPct}%.` : '';
    const vd = verdicts.length
      ? ` Local counter: ${verdicts.filter((v) => v.status === 'valid').length} valid, ${verdicts.filter((v) => v.status === 'partial').length} partial, ${verdicts.filter((v) => v.status === 'rejected').length} rejected; last repetition ${(verdicts[verdicts.length - 1] as LiveRepVerdict).status.toUpperCase()}.`
      : '';
    const ev = evs.length ? ` Events since last check: ${evs.map(evText).join('; ')}.` : '';
    const rem = remarks.length
      ? ` Your last remarks (do NOT repeat or rephrase them): ${remarks.map((r) => `"${r}"`).join(' | ')}.`
      : '';
    return `CHECK. ${subj} visible and tracked by the app: ${tracked ? 'yes' : 'NO'}. ${tracked ? 'Never talk about visibility or framing.' : 'Briefly ask the patient to bring it back into view.'} Phase: ${s.phase || 'unknown'}. Paused: ${s.paused ? 'yes' : 'no'}. ${prog}${last}${vd}${f}${ev}${rem} Reply with ONE new short sentence (max 12 words), informal register.`;
  };

  // --- lecture du PCM 16 bits 24 kHz (tampon anti-saccades dans audio.js) ---
  function play(b64: string): void {
    if (stopped || drop) return;
    const lead = pushLive(b64);
    setLiveTalking(true);
    clearTimeout(endTimer || undefined);
    speakingUntil = Date.now() + Math.max(0, lead) * 1000 + 150;
    endTimer = setTimeout(() => setLiveTalking(false), Math.max(0, lead) * 1000 + 150);
  }

  function clearTimers(): void {
    clearTimeout(frameStartT || undefined);
    clearInterval(frameTimer || undefined);
    clearInterval(checkTimer || undefined);
    clearInterval(snapTimer || undefined);
    clearTimeout(evT || undefined);
    clearTimeout(busyT || undefined);
    frameTimer = checkTimer = snapTimer = evT = busyT = 0;
  }

  // --- Évènements → CHECK (image fraîche, puis texte) ---
  const isIssue = (e: LiveEvent): boolean =>
    e.kind === 'fault' ||
    e.kind === 'lost' ||
    e.kind === 'back' ||
    (e.kind === 'rep' &&
      !!(
        verdictOfInfo(e.info || {}).status !== 'valid' ||
        (e.info?.faults || []).length ||
        (e.info?.romPct !== undefined && e.info?.romPct !== null && e.info.romPct < 85)
      ));
  function event(kind: LiveEventKind, info?: LiveEventInfo): void {
    if (stopped || isPaused()) return;
    if (kind === 'rep') {
      const v = verdictOfInfo(info || {});
      verdicts.push(v);
      if (verdicts.length > 40) verdicts.shift();
      if (v.status !== 'valid') {
        // le modèle parle encore (réponse au CHECK précédent, probablement un encouragement) : on la coupe, la suite tiendra compte du verdict
        if (busy || Date.now() < speakingUntil) {
          drop = true;
          stopAll({ fade: true, kind: 'live' });
          setLiveTalking(false);
          busy = false;
          text = '';
          o.onText('', 'drop');
        }
      }
    }
    events.push({ kind, info, t: Date.now() });
    events = events.slice(-4);
    schedule();
  }
  // Envoie si les conditions sont réunies, sinon reprogramme (écart minimal, pas de tours qui se chevauchent)
  function schedule(): void {
    if (stopped || !(ready || snapSend)) return;
    clearTimeout(evT || undefined);
    evT = 0;
    const now = Date.now();
    events = events.filter((e) => now - e.t < 10000);
    if (!events.length) return;
    const since = now - lastCheck,
      issue = events.some(isIssue);
    // les répétitions réussies ne déclenchent qu'un encouragement espacé (8 s) ; les problèmes, dès que possible
    let wait = Math.max(MIN_GAP - since, issue ? 0 : FALLBACK_MS - since, 0);
    if (busy) wait = Math.max(wait, 400);
    if (wait > 0) {
      evT = setTimeout(schedule, wait);
      return;
    }
    fire(true);
  }
  function fire(fromEvent: boolean): boolean {
    if (stopped || isPaused()) return false;
    if (snapSend) return snapSend(fromEvent);
    if (!ws || ws.readyState !== 1 || !ready || busy) return false;
    const evs = events;
    events = [];
    lastCheck = Date.now();
    busy = true;
    text = '';
    drop = false;
    sent++;
    lastHadIssue = evs.some(isIssue) || (state().faults || []).length > 0;
    const d = frame(); // image fraîche juste avant le texte : le modèle regarde l'état présent
    if (d) ws.send(JSON.stringify({ realtimeInput: { video: { data: d, mimeType: 'image/jpeg' } } }));
    ws.send(JSON.stringify({ realtimeInput: { text: checkText(evs) } }));
    clearTimeout(busyT || undefined);
    busyT = setTimeout(() => {
      busy = false;
    }, 9000); // garde-fou si turnComplete n'arrive pas
    return true;
  }
  // Repli lent : seulement si rien ne se passe ET que la dernière remarque était une correction (suivi) ; la première vérification à ~2,5 s
  function fallbackTick(): void {
    if (stopped || isPaused() || busy) return;
    const since = Date.now() - lastCheck;
    if (!sent) {
      if (since >= FIRST_MS) fire(false);
      return;
    }
    if (since >= FALLBACK_MS && lastHadIssue && !events.length) fire(false);
  }

  function remark(t: string): boolean {
    const prev = remarks.slice(-2),
      dup = prev.some((r) => similar(r, t));
    remarks.push(t);
    if (remarks.length > 2) remarks.shift();
    return !dup;
  }

  function connect(): void {
    if (stopped) return;
    const model = CONFIG.geminiLiveModels[modelIdx];
    if (!model) return snapshotMode();
    ready = false;
    o.onState('connecting');
    try {
      ws = new WebSocket(`${WS}?key=${encodeURIComponent(key)}`);
    } catch {
      return snapshotMode();
    }
    const sock = ws;
    sock.onopen = () =>
      sock.send(
        JSON.stringify({
          setup: {
            model: `models/${model}`,
            generationConfig: {
              responseModalities: ['AUDIO'],
              ...(noExtras ? {} : { speechConfig: { languageCode: aiLangInfo().voice[0] } }),
            },
            systemInstruction: { parts: [{ text: systemPrompt(o.context) }] },
            outputAudioTranscription: {},
            // vidéo + audio : sans compression, une session est coupée après ~2 min ; fenêtre glissante + reprise de session
            ...(noExtras
              ? {}
              : {
                  contextWindowCompression: { slidingWindow: {} },
                  sessionResumption: resumeHandle ? { handle: resumeHandle } : {},
                }),
          },
        }),
      );
    sock.onmessage = async (e: MessageEvent) => {
      if (stopped || sock !== ws) return; // série finie / en pause : plus rien n'est dit
      let m: LiveMessage;
      try {
        m = JSON.parse(typeof e.data === 'string' ? e.data : await (e.data as Blob).text()) as LiveMessage;
      } catch {
        return;
      }
      if (stopped) return;
      if (m.setupComplete) {
        ready = true;
        setupFails = 0;
        busy = false;
        if (!sent) lastCheck = Date.now();
        o.onState('live');
        clearTimeout(frameStartT || undefined);
        clearInterval(frameTimer || undefined);
        clearInterval(checkTimer || undefined);
        // le flux d'images démarre ~1,5 s après le début de la série (pas de saccade au lancement)
        let framing = false;
        const tickFrame = (): void => {
          if (stopped || sock.readyState !== 1 || isPaused() || framing) return;
          framing = true;
          void frameAsync()
            .then((d) => {
              if (d && !stopped && sock.readyState === 1)
                sock.send(JSON.stringify({ realtimeInput: { video: { data: d, mimeType: 'image/jpeg' } } }));
            })
            .finally(() => {
              framing = false;
            });
        };
        frameStartT = setTimeout(() => {
          tickFrame();
          frameTimer = setInterval(tickFrame, FRAME_MS);
        }, FRAME_START_MS);
        checkTimer = setInterval(fallbackTick, 500);
        schedule();
        return;
      }
      const sc = m.serverContent;
      if (sc) {
        if (sc.interrupted) {
          stopAll({ fade: true, kind: 'live' });
          setLiveTalking(false);
          busy = false;
          text = '';
        }
        for (const p of sc.modelTurn?.parts || []) {
          if (p.inlineData?.data) play(p.inlineData.data);
          else if (p.text && !sc.outputTranscription) {
            text += p.text;
            if (!drop) o.onText(text.trim(), false);
          }
        }
        if (sc.outputTranscription?.text) {
          text += sc.outputTranscription.text;
          if (!drop) o.onText(text.trim(), false);
        }
        if (sc.turnComplete) {
          busy = false;
          clearTimeout(busyT || undefined);
          endLiveTurn();
          const t = text.trim();
          text = '';
          if (t && !drop) {
            // contrôle local du texte (autre exercice, conseil interdit, félicitation d'une répétition refusée) : légende seulement
            const v = o.context.verify ? o.context.verify(t, lastVerdict()) : { ok: true, text: t };
            if (!v.ok) o.onText('', 'drop');
            else if (remark(v.text)) o.onText(v.text, true);
            else o.onText('', 'drop');
          } // même idée que la remarque précédente : on ne la ré-affiche pas
          schedule();
        }
      }
      if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle)
        resumeHandle = m.sessionResumptionUpdate.newHandle;
      if (m.goAway) {
        try {
          sock.close();
        } catch {
          /* déjà fermé */
        }
      } // la session va se fermer : on rouvre tout de suite (reprise avec la poignée)
    };
    sock.onerror = () => undefined;
    sock.onclose = () => {
      clearTimers();
      if (stopped || sock !== ws) return;
      busy = false;
      if (!ready) {
        // refus de la configuration : on réessaie une fois sans les options de session (anciens modèles), puis modèle suivant
        if (resumeHandle) {
          resumeHandle = null;
          return connect();
        }
        if (!setupFails++ && !noExtras) {
          noExtras = true;
          return connect();
        }
        setupFails = 0;
        noExtras = false;
        modelIdx++;
        return connect();
      }
      if (++reconnects <= 8)
        setTimeout(connect, 300); // fin de session (durée maximale) → nouvelle session, avec reprise si possible
      else snapshotMode();
    };
  }

  // --- Repli : une image analysée par Gemini sur les mêmes évènements, réponse lue par la voix de l'appareil ---
  function snapshotMode(): void {
    if (stopped) return;
    clearTimers();
    o.onState('snapshot');
    const sys = `${systemPrompt(o.context)}\nYou receive one still frame at a time instead of video.`;
    let pending = false;
    snapSend = (): boolean => {
      if (stopped || pending || isPaused()) return false;
      const d = frame(448);
      if (!d && imageConsent()) return false; // sans consentement : coach fondé sur les mesures seules (pas d'image)
      pending = true;
      const evs = events;
      events = [];
      lastCheck = Date.now();
      sent++;
      lastHadIssue = evs.some(isIssue) || (state().faults || []).length > 0;
      geminiDirect(
        key,
        sys,
        d
          ? [{ text: checkText(evs) }, { inline_data: { mime_type: 'image/jpeg', data: d } }]
          : [{ text: checkText(evs) }],
        60,
      )
        .then((r) => {
          if (stopped || isPaused() || !r) return;
          // ici le texte passe par la voix de l'appareil : le contrôle local le filtre AVANT qu'il soit dit
          const v = o.context.verify ? o.context.verify(r, lastVerdict()) : { ok: true, text: r };
          if (!v.ok) return;
          const show = remark(v.text);
          if (show) {
            o.onText(v.text, true);
            setLiveTalking(true);
            speakAI(v.text, { interrupt: true, force: true });
            setTimeout(() => setLiveTalking(false), 2500);
          }
        })
        .catch((e) => {
          console.warn('live snapshot', e);
          if (!stopped) o.onState('error');
        })
        .finally(() => {
          pending = false;
        });
      return true;
    };
    const tick = (): void => {
      if (stopped || pending || isPaused()) return;
      if (!sent || (Date.now() - lastCheck >= FALLBACK_MS && lastHadIssue && !events.length)) snapSend?.(false);
    };
    setTimeout(tick, FIRST_MS);
    snapTimer = setInterval(tick, 1000);
    schedule();
  }

  connect();
  return {
    event,
    repVerdict(v: LiveRepVerdict): void {
      event('rep', {
        n: v.n,
        status: v.status,
        romPct: v.romPct ?? null,
        faults: [...(v.faults || [])],
        ...(v.reason ? { reason: v.reason } : {}),
        ...(v.durSec !== null && v.durSec !== undefined ? { dur: v.durSec } : {}),
      });
    },
    stop() {
      stopped = true;
      clearTimers();
      clearTimeout(endTimer || undefined);
      events = [];
      try {
        if (ws) {
          ws.onmessage = null;
          ws.close();
        }
      } catch {
        /* déjà fermé */
      }
      stopAll({ fade: true, kind: 'live' }); // coupe en fondu la voix déjà programmée : la suite (comptage, bilan) ne se chevauche pas
      setLiveTalking(false);
      o.onState('off');
    },
  };
}
