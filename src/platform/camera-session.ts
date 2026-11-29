// État de la caméra pendant une série et boucle d'images unique.
//
// Pourquoi : sur téléphone, l'indicateur « Préparation de la caméra… » restait affiché pendant toute la série quand
// l'assistant de placement remplaçait le compte à rebours (rien ne le retirait), le bas d'écran proposait « Mode guidé
// (sans caméra) » pendant le compte à rebours, et l'affichage passait de la vidéo en direct (compte à rebours) à l'image
// analysée (série) au premier tour de la boucle : l'image « reculait » d'une analyse (≈ 100 ms) et devenait saccadée,
// en même temps que les premières inférences (compilation WebGL) bloquaient le fil principal.
//
// Ce module ne touche pas au DOM : états purs (testés par Vitest) + une boucle d'images qui ne peut exister qu'en un
// exemplaire (start() remplace l'étape en cours, jamais une seconde boucle requestAnimationFrame).

/** État de la caméra : préparation (ouverture + modèle) → prête (première image analysée) → en cours (série). */
export type CameraPhase = 'idle' | 'preparing' | 'ready' | 'running';
export type CameraEvent = 'start' | 'analyzed' | 'run' | 'stop' | 'fail';

/** Transition de l'état de la caméra. Une image analysée fait passer de « préparation » à « prête ». */
export function nextCameraPhase(phase: CameraPhase, ev: CameraEvent): CameraPhase {
  switch (ev) {
    case 'start':
      return phase === 'running' ? phase : 'preparing';
    case 'analyzed':
      return phase === 'preparing' ? 'ready' : phase;
    case 'run':
      return phase === 'idle' ? phase : 'running';
    case 'stop':
    case 'fail':
      return 'idle';
  }
}

/** L'indicateur « Préparation de la caméra… » ne s'affiche que pendant la préparation. */
export const showsPreparing = (phase: CameraPhase): boolean => phase === 'preparing';

/** Petite machine d'état observable (l'écran met à jour l'indicateur à chaque changement). */
export class CameraState {
  phase: CameraPhase = 'idle';
  private readonly onChange: (phase: CameraPhase, prev: CameraPhase) => void;
  constructor(onChange: (phase: CameraPhase, prev: CameraPhase) => void = () => undefined) {
    this.onChange = onChange;
  }
  send(ev: CameraEvent): CameraPhase {
    const prev = this.phase;
    const next = nextCameraPhase(prev, ev);
    if (next !== prev) {
      this.phase = next;
      this.onChange(next, prev);
    }
    return next;
  }
}

/** Étape de l'écran d'exercice, pour le bas d'écran. */
export type TrainStep = 'setup' | 'preparing' | 'countdown' | 'placement' | 'running' | 'paused' | 'done';

export interface BottomButtons {
  /** « Mode guidé (sans caméra) » : seulement sur l'écran de préparation d'une série avec caméra. */
  guided: boolean;
  /** « Annuler » : pendant l'ouverture de la caméra et le compte à rebours (retour à l'écran de préparation). */
  cancel: boolean;
  pause: boolean;
  end: boolean;
}

/** Boutons visibles en bas d'écran selon l'étape (un seul jeu cohérent à la fois). */
export function bottomButtons(step: TrainStep, mode: 'camera' | 'guided'): BottomButtons {
  const none: BottomButtons = { guided: false, cancel: false, pause: false, end: false };
  switch (step) {
    case 'setup':
      return { ...none, guided: mode === 'camera' };
    case 'preparing':
    case 'countdown':
      return { ...none, cancel: true };
    case 'placement':
    case 'running':
    case 'paused':
      return { ...none, pause: true, end: true };
    case 'done':
      return none;
  }
}

// ---------- Boucle d'images unique ----------

/** Fonctions d'ordonnancement (injectables pour les tests). */
export interface FrameScheduler {
  raf(cb: (t: number) => void): number;
  caf(id: number): void;
  now(): number;
}

export interface VideoFrameSource {
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
}

/** Une étape reçoit l'heure (ms) ; elle renvoie false quand elle n'a rien analysé (image pas prête, cadence, pause). */
export type FrameStep = (now: number) => unknown;

const defaultScheduler = (): FrameScheduler => ({
  raf: (cb) => requestAnimationFrame(cb),
  caf: (id) => cancelAnimationFrame(id),
  now: () => performance.now(),
});

/**
 * Boucle d'images unique d'un écran caméra. `start(step)` remplace l'étape en cours (aperçu → série → mode guidé…)
 * sans jamais créer une seconde boucle. Avec `requestVideoFrameCallback`, une étape ne tourne que s'il y a une NOUVELLE
 * image de la caméra (pas deux analyses de la même image) ; sans lui (ou s'il se tait > 250 ms : vidéo masquée),
 * on retombe sur requestAnimationFrame seul.
 */
export class FrameLoop {
  private id = 0;
  private vfcId = 0;
  private step: FrameStep | null = null;
  private frames = 0;
  private used = -1;
  private vfcT = Number.NEGATIVE_INFINITY;
  private readonly sch: FrameScheduler;
  private readonly video: VideoFrameSource | null;
  /** Nombre d'étapes exécutées (diagnostic, tests). */
  runs = 0;
  constructor(video: VideoFrameSource | null = null, sch?: FrameScheduler) {
    this.video = video;
    this.sch = sch ?? defaultScheduler();
  }
  get running(): boolean {
    return this.step !== null;
  }
  start(step: FrameStep): void {
    this.step = step;
    if (!this.id) this.id = this.sch.raf(this.tick);
    this.watchFrames();
  }
  stop(): void {
    this.step = null;
    if (this.id) this.sch.caf(this.id);
    this.id = 0;
    if (this.vfcId && this.video?.cancelVideoFrameCallback) {
      try {
        this.video.cancelVideoFrameCallback(this.vfcId);
      } catch {
        /* déjà annulé */
      }
    }
    this.vfcId = 0;
  }
  private watchFrames(): void {
    const v = this.video;
    if (this.vfcId || !v || typeof v.requestVideoFrameCallback !== 'function') return;
    const onFrame = (): void => {
      this.vfcId = 0;
      if (!this.step) return;
      this.frames++;
      this.vfcT = this.sch.now();
      this.watchFrames();
    };
    try {
      this.vfcId = v.requestVideoFrameCallback(onFrame);
    } catch {
      this.vfcId = 0;
    }
  }
  /** Nouvelle image de la caméra depuis la dernière analyse (ou suivi des images indisponible / muet). */
  private fresh(now: number): boolean {
    if (now - this.vfcT > 250) return true;
    return this.frames !== this.used;
  }
  private readonly tick = (): void => {
    this.id = 0;
    const step = this.step;
    if (!step) return;
    this.id = this.sch.raf(this.tick); // d'abord : une exception dans l'étape n'arrête pas la boucle
    const now = this.sch.now();
    if (!this.fresh(now)) return;
    const seen = this.frames;
    this.runs++;
    if (step(now) !== false) this.used = seen;
  };
}
