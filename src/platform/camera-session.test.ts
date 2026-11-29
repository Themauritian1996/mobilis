import { describe, expect, it } from 'vitest';
import {
  bottomButtons,
  CameraState,
  FrameLoop,
  nextCameraPhase,
  showsPreparing,
  type FrameScheduler,
} from './camera-session.ts';

describe('état de la caméra', () => {
  it('préparation → prête à la première image analysée → en cours', () => {
    expect(nextCameraPhase('idle', 'start')).toBe('preparing');
    expect(nextCameraPhase('preparing', 'analyzed')).toBe('ready');
    expect(nextCameraPhase('ready', 'run')).toBe('running');
    expect(nextCameraPhase('running', 'analyzed')).toBe('running');
    expect(nextCameraPhase('running', 'stop')).toBe('idle');
  });
  it('une série déjà lancée ne revient pas en préparation ; une erreur remet à zéro', () => {
    expect(nextCameraPhase('running', 'start')).toBe('running');
    expect(nextCameraPhase('preparing', 'fail')).toBe('idle');
    expect(nextCameraPhase('idle', 'run')).toBe('idle');
  });
  it('l’indicateur de préparation disparaît dès la première image analysée', () => {
    const seen: string[] = [];
    const s = new CameraState((p) => seen.push(p));
    s.send('start');
    expect(showsPreparing(s.phase)).toBe(true);
    s.send('analyzed');
    expect(showsPreparing(s.phase)).toBe(false);
    s.send('analyzed'); // pas de changement : pas de notification
    s.send('run');
    expect(seen).toEqual(['preparing', 'ready', 'running']);
  });
  it('placement sans compte à rebours : en cours avant la première image, l’indicateur est quand même retiré', () => {
    const s = new CameraState();
    s.send('start');
    s.send('run');
    expect(showsPreparing(s.phase)).toBe(false);
  });
});

describe('bas d’écran', () => {
  it('« Mode guidé (sans caméra) » seulement sur l’écran de préparation d’une série avec caméra', () => {
    expect(bottomButtons('setup', 'camera').guided).toBe(true);
    expect(bottomButtons('setup', 'guided').guided).toBe(false);
    for (const s of ['preparing', 'countdown', 'placement', 'running', 'paused', 'done'] as const)
      expect(bottomButtons(s, 'camera').guided).toBe(false);
  });
  it('compte à rebours : « Annuler » seul ; série : Pause + Terminer', () => {
    expect(bottomButtons('countdown', 'camera')).toEqual({ guided: false, cancel: true, pause: false, end: false });
    expect(bottomButtons('preparing', 'camera')).toEqual({ guided: false, cancel: true, pause: false, end: false });
    expect(bottomButtons('running', 'camera')).toEqual({ guided: false, cancel: false, pause: true, end: true });
    expect(bottomButtons('placement', 'camera')).toEqual({ guided: false, cancel: false, pause: true, end: true });
  });
});

function fakeScheduler(): FrameScheduler & { flush(n?: number): void; pending(): number; t: number } {
  let q = new Map<number, (t: number) => void>();
  let id = 0;
  const s = {
    t: 0,
    raf(cb: (t: number) => void) {
      q.set(++id, cb);
      return id;
    },
    caf(i: number) {
      q.delete(i);
    },
    now: () => s.t,
    flush(n = 1) {
      for (let k = 0; k < n; k++) {
        s.t += 16;
        const cur = q;
        q = new Map();
        cur.forEach((cb) => cb(s.t));
      }
    },
    pending: () => q.size,
  };
  return s;
}

describe('boucle d’images unique', () => {
  it('start() deux fois ne crée jamais deux boucles ; l’étape est remplacée', () => {
    const sch = fakeScheduler();
    const loop = new FrameLoop(null, sch);
    const a: number[] = [];
    const b: number[] = [];
    loop.start(() => {
      a.push(1);
    });
    loop.start(() => {
      b.push(1);
    });
    expect(sch.pending()).toBe(1);
    sch.flush(5);
    expect(a.length).toBe(0);
    expect(b.length).toBe(5);
    expect(sch.pending()).toBe(1);
    loop.stop();
    expect(sch.pending()).toBe(0);
    expect(loop.running).toBe(false);
  });
  it('une exception dans l’étape n’arrête pas la boucle', () => {
    const sch = fakeScheduler();
    const loop = new FrameLoop(null, sch);
    let n = 0;
    loop.start(() => {
      n++;
      throw new Error('x');
    });
    expect(() => sch.flush(1)).toThrow();
    expect(sch.pending()).toBe(1);
    expect(() => sch.flush(1)).toThrow();
    expect(n).toBe(2);
    loop.stop();
  });
  it('avec requestVideoFrameCallback : une seule analyse par image de la caméra', () => {
    const sch = fakeScheduler();
    let vfc: (() => void) | null = null;
    const video = {
      requestVideoFrameCallback: (cb: () => void) => {
        vfc = cb;
        return 1;
      },
      cancelVideoFrameCallback: () => {
        vfc = null;
      },
    };
    const loop = new FrameLoop(video, sch);
    let n = 0;
    loop.start(() => {
      n++;
    });
    const newFrame = (): void => {
      const f = vfc;
      vfc = null;
      f?.();
    };
    newFrame(); // 1re image
    sch.flush(4); // 4 tours d'affichage, une seule image caméra
    expect(n).toBe(1);
    newFrame();
    sch.flush(1);
    newFrame();
    sch.flush(3);
    expect(n).toBe(3);
    // l'étape n'a rien analysé (cadence) : elle retente au tour suivant sur la même image
    let m = 0;
    loop.start(() => (++m > 1 ? undefined : false));
    newFrame();
    sch.flush(3);
    expect(m).toBe(2);
    loop.stop();
    expect(vfc).toBe(null);
  });
  it('vidéo muette (> 250 ms sans image signalée) : on retombe sur requestAnimationFrame', () => {
    const sch = fakeScheduler();
    let vfc: (() => void) | null = null;
    const video = {
      requestVideoFrameCallback: (cb: () => void) => {
        vfc = cb;
        return 1;
      },
    };
    const loop = new FrameLoop(video, sch);
    let n = 0;
    loop.start(() => {
      n++;
    });
    (vfc as unknown as () => void)();
    sch.flush(20); // 320 ms sans nouvelle image signalée
    expect(n).toBeGreaterThan(2);
    loop.stop();
  });
});
