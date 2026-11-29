// Validité des répétitions, exercice par exercice : un mouvement correct est compté ; des mouvements incorrects
// typiques ne le sont pas (et déclenchent une consigne précise, jamais une félicitation).
// Main : générateur 3D (src/vision/testing/synthetic-hand.ts) ; corps : bonhomme du schéma de l'exercice converti en
// points MediaPipe (comme tests/tracker.test.mjs). Correspondance exercice → famille : rep-criteria.ts.
import { describe, expect, it } from 'vitest';
import { interpParams, pose, type FigureParams, type FigureSpec } from '../../vision/figure/kinematics.ts';
import { toPx, type NormLandmark } from '../../vision/pose.ts';
import { Tracker, type PoseInput, type TrackSummary, type TrackedExercise } from '../../vision/rep-tracker.ts';
import { synthHand, type SynthHandOpts } from '../../vision/testing/synthetic-hand.ts';
import { EXERCISES } from './data/exercises.ts';
import { HAND_FAMILY, repCriteria, trackedExercises } from './rep-criteria.ts';

type ExId = keyof typeof EXERCISES;
const EX = EXERCISES as unknown as Record<string, TrackedExercise & { fig: FigureSpec; dose: { holdTop?: number } }>;

let seed = 7;
const rnd = (): number => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

/** Série simulée : repos 1,6 s, puis `reps` répétitions (montée, tenue, descente, repos) à 20 images/s.
 *  `at(prog, r)` donne l'image pour l'avancement `prog` (0 = départ, 1 = fin du mouvement) de la répétition `r`. */
function series(
  id: string,
  plane: string,
  at: (prog: number, r: number) => PoseInput,
  { reps = 6, up = 1.2, down = 1.4, top = 0, fps = 20, rest0 = 1.6 } = {},
): { s: TrackSummary; cues: string[] } {
  const ex = EX[id] as TrackedExercise;
  const cues: string[] = [];
  const tr = new Tracker(ex, plane, { romFactor: 1, onCue: (k) => cues.push(k) });
  const spec = ex.track.planes[plane];
  const hold = Math.max(top, (spec?.holdTop ?? 0) + 0.6, 0.3);
  let t = 0;
  const step = (prog: number, r: number): void => {
    t += 1000 / fps;
    tr.update(at(prog, r), t);
  };
  const ease = (u: number): number => 0.5 - 0.5 * Math.cos(Math.PI * u);
  for (let i = 0; i < rest0 * fps; i++) step(0, 0);
  for (let r = 0; r < reps; r++) {
    for (let i = 0; i <= up * fps; i++) step(ease(i / (up * fps)), r);
    for (let i = 0; i < hold * fps; i++) step(1, r);
    for (let i = 0; i <= down * fps; i++) step(1 - ease(i / (down * fps)), r);
    for (let i = 0; i < 0.8 * fps; i++) step(0, r);
  }
  return { s: tr.summary(), cues };
}
const hand = (o: SynthHandOpts): PoseInput => synthHand({ noise: 0.0008, rnd, ...o });
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

/** Résultat attendu d'un mouvement incorrect : aucune répétition comptée, au moins un mouvement rejeté pour `why`. */
function expectRejected(r: { s: TrackSummary; cues: string[] }, why: string): void {
  expect(r.s.reps).toBe(0);
  expect(r.s.invalid).toBeGreaterThan(0);
  expect(Object.keys(r.s.rejected)).toContain(why);
  expect(r.cues).toContain(why);
  expect(r.cues).not.toContain('great');
  expect(r.s.quality ?? 0).toBe(0);
}

describe('rep-criteria : chaque exercice suivi a des critères explicites', () => {
  it('tous les exercices suivis par caméra sont couverts', () => {
    const ids = trackedExercises();
    expect(ids.length).toBeGreaterThan(40);
    for (const id of ids) {
      const c = repCriteria(id);
      expect(c, id).not.toBeNull();
      expect(c!.criteria.length, id).toBeGreaterThan(2);
    }
  });
});

// ---------------------------------------------------------------- Main
describe('poignet, flexion-extension (famille wristFE : wrist_rom, ecc_wrist_ext, ecc_wrist_flex)', () => {
  const ids = Object.entries(HAND_FAMILY)
    .filter(([, f]) => f === 'wristFE')
    .map(([id]) => id)
    .filter((id) => EX[id]?.track.mode === 'reps');
  for (const id of ids) {
    const curl = id === 'wrist_rom' ? 0.15 : 0.75; // doigts détendus / haltère tenue
    it(`${id} : flexion du poignet de profil → comptée`, () => {
      const r = series(id, 'hand', (k) => hand({ view: 'side', curl, flex: mix(-10, 50, k) }), {
        down: 3,
      });
      expect(r.s.reps).toBe(6);
      expect(r.s.invalid).toBe(0);
    });
    if (id === 'wrist_rom') {
      it(`${id} : extension avec ténodèse (doigts qui se plient un peu, passivement) → comptée`, () => {
        const r = series(id, 'hand', (k) => hand({ view: 'side', curl: mix(0.05, 0.35, k), flex: mix(30, -50, k) }), {
          down: 3,
        });
        expect(r.s.reps).toBe(6);
        expect(r.s.invalid).toBe(0);
      });
      // (exercices excentriques : l'haltère est tenue, main fermée en permanence → critère non pertinent)
      it(`${id} : main qui se ferme (geste de saisie) pendant le mouvement → non comptée`, () => {
        const r = series(id, 'hand', (k) => hand({ view: 'side', curl: mix(curl, 1, k), flex: mix(-10, 50, k) }), {
          down: 3,
        });
        expectRejected(r, 'fingersRelax');
      });
    }
    it(`${id} : avant-bras qui tourne (pronation) en même temps → non comptée`, () => {
      const r = series(id, 'hand', (k) => hand({ view: 'side', curl, flex: mix(-10, 45, k), pron: mix(0, 60, k) }), {
        down: 3,
      });
      expectRejected(r, 'forearmStill');
    });
    it(`${id} : main filmée à plat (vue du dessus) → mesure non fiable, non comptée`, () => {
      const r = series(id, 'hand', (k) => hand({ view: 'top', curl, flex: mix(-10, 60, k), pitch: 10 }), { down: 3 });
      expect(r.s.reps).toBe(0);
      if (r.s.invalid) expect(Object.keys(r.s.rejected)).toContain('handSideOn');
    });
    it(`${id} : avant-bras qui se déplace dans l'image → non comptée`, () => {
      const r = series(
        id,
        'hand',
        (k) => hand({ view: 'side', curl, flex: mix(-10, 50, k), shift: [0.08 * k, -0.05 * k] }),
        {
          down: 3,
        },
      );
      expectRejected(r, 'forearmStill');
    });
  }
});

describe('poignet, déviation radiale (famille wristDev : radial_dev)', () => {
  it('déviation radiale, dos de la main face à la caméra → comptée', () => {
    const r = series('radial_dev', 'hand', (k) => hand({ view: 'back', curl: 0.8, dev: mix(-5, 22, k) }), { down: 3 });
    expect(r.s.reps).toBe(6);
    expect(r.s.invalid).toBe(0);
  });
  it('flexion du poignet au lieu de la déviation → non comptée', () => {
    const r = series(
      'radial_dev',
      'hand',
      (k) => hand({ view: 'back', curl: 0.8, dev: mix(-5, 12, k), flex: mix(0, 40, k) }),
      {
        down: 3,
      },
    );
    expect(r.s.reps).toBe(0);
    expect(Object.keys(r.s.rejected).some((k) => ['wristDevOnly', 'handFlatToCam'].includes(k))).toBe(true);
  });
  it('rotation de l’avant-bras → non comptée', () => {
    const r = series(
      'radial_dev',
      'hand',
      (k) => hand({ view: 'back', curl: 0.8, dev: mix(-5, 20, k), pron: mix(0, 55, k) }),
      {
        down: 3,
      },
    );
    expect(r.s.reps).toBe(0);
    expect(r.s.invalid).toBeGreaterThan(0);
    expect(Object.keys(r.s.rejected)).toContain('forearmStill');
  });
});

describe('pronation-supination (famille pronSup : pron_sup)', () => {
  it('rotation de l’avant-bras, poing dans l’axe de la caméra → comptée', () => {
    const r = series('pron_sup', 'hand', (k) => hand({ view: 'end', curl: 0.85, pron: mix(-20, 60, k) }));
    expect(r.s.reps).toBe(6);
    expect(r.s.invalid).toBe(0);
  });
  it('poignet qui plie en même temps (« balayage » de la main) → non comptée', () => {
    const r = series('pron_sup', 'hand', (k) =>
      hand({ view: 'end', curl: 0.85, pron: mix(-20, 60, k), flex: mix(0, 55, k) }),
    );
    expectRejected(r, 'rotateOnly');
  });
  it('caméra de côté (pas dans l’axe de l’avant-bras) → non comptée', () => {
    const r = series('pron_sup', 'hand', (k) => hand({ view: 'end', yaw: 75, curl: 0.85, pron: mix(-20, 70, k) }));
    expect(r.s.reps).toBe(0);
    if (r.s.invalid) expect(Object.keys(r.s.rejected)).toContain('fistToCam');
  });
});

describe('opposition du pouce (famille thumbOpp : thumb_opp)', () => {
  const SEQ = [0, 1, 2, 3, 2, 1];
  it('contacts pouce–pulpe des doigts successifs (index → auriculaire → index) → comptés', () => {
    const r = series(
      'thumb_opp',
      'hand',
      (k, i) => hand({ view: 'palm', opp: { finger: SEQ[i % 6] as number, s: k } }),
      {
        up: 0.8,
        down: 0.8,
      },
    );
    expect(r.s.reps).toBe(6);
    expect(r.s.invalid).toBe(0);
  });
  it('doigts écartés, pouce qui s’approche sans toucher la pulpe → non comptée', () => {
    const r = series(
      'thumb_opp',
      'hand',
      (k, i) => hand({ view: 'palm', opp: { finger: SEQ[i % 6] as number, s: 0.5 * k } }),
      {
        up: 0.8,
        down: 0.8,
      },
    );
    expectRejected(r, 'touchTip');
  });
  it('contact toujours avec le même doigt → seule la première compte', () => {
    const r = series('thumb_opp', 'hand', (k) => hand({ view: 'palm', opp: { finger: 0, s: k } }), {
      up: 0.8,
      down: 0.8,
    });
    expect(r.s.reps).toBe(1);
    expect(r.s.rejected.nextFinger).toBe(5);
    expect(r.cues).toContain('nextFinger');
  });
  it('main tournée de profil → non comptée', () => {
    const r = series(
      'thumb_opp',
      'hand',
      (k, i) => hand({ view: 'palm', yaw: 75, opp: { finger: SEQ[i % 6] as number, s: k } }),
      {
        up: 0.8,
        down: 0.8,
      },
    );
    expect(r.s.reps).toBe(0);
    if (r.s.invalid) expect(Object.keys(r.s.rejected)).toContain('palmToCam');
  });
});

describe('ouverture du pouce (famille thumbAbd : thumb_cmc)', () => {
  it('abduction du pouce, autres doigts immobiles → comptée', () => {
    const r = series('thumb_cmc', 'hand', (k) => hand({ view: 'palm', thumbAbd: mix(5, 50, k) }));
    expect(r.s.reps).toBe(6);
    expect(r.s.invalid).toBe(0);
  });
  it('doigts qui se ferment pendant le mouvement → non comptée', () => {
    const r = series('thumb_cmc', 'hand', (k) => hand({ view: 'palm', thumbAbd: mix(5, 50, k), curl: 0.7 * k }));
    expectRejected(r, 'fingersStill');
  });
  it('main qui se tourne pendant le mouvement → non comptée', () => {
    const r = series('thumb_cmc', 'hand', (k) => hand({ view: 'palm', thumbAbd: mix(5, 50, k), yaw: 70 * k }));
    expectRejected(r, 'palmToCam');
  });
});

describe('poing (famille grip : grip_putty)', () => {
  it('fermeture de tous les doigts → comptée', () => {
    const r = series('grip_putty', 'hand', (k) => hand({ view: 'palm', curl: 0.9 * k }));
    expect(r.s.reps).toBe(6);
    expect(r.s.invalid).toBe(0);
  });
  it('seuls l’index et le majeur se ferment (pince) → non comptée', () => {
    const r = series('grip_putty', 'hand', (k) => hand({ view: 'palm', curl: [1.3 * k, 1.3 * k, 0, 0] }));
    expectRejected(r, 'allFingers');
  });
  it('main qui se retourne en fermant → non comptée', () => {
    const r = series('grip_putty', 'hand', (k) => hand({ view: 'palm', curl: 0.9 * k, yaw: 80 * k }));
    expect(r.s.reps).toBe(0);
    expect(r.s.invalid).toBeGreaterThan(0);
    expect(Object.keys(r.s.rejected)).toContain('palmToCam');
  });
});

describe('isométrique du poignet (maintien, famille wristFE : iso_wrist_ext)', () => {
  const run = (o: (i: number) => SynthHandOpts): number => {
    const tr = new Tracker(EX.iso_wrist_ext as TrackedExercise, 'hand');
    for (let i = 0; i < 300; i++) tr.update(hand(o(i)), 50 * (i + 1));
    return tr.summary().holdSec;
  };
  it('poignet immobile → temps compté', () => {
    expect(run(() => ({ view: 'side', curl: 0.1 }))).toBeGreaterThanOrEqual(12);
  });
  it('main qui se ferme / avant-bras qui tourne → temps non compté', () => {
    expect(run((i) => ({ view: 'side', curl: i > 40 ? 0.9 : 0.1 }))).toBeLessThan(3);
    expect(run((i) => ({ view: 'side', curl: 0.1, pron: i > 40 ? 50 : 0 }))).toBeLessThan(3);
  });
});

// ---------------------------------------------------------------- Corps
/** Points MediaPipe (normalisés) du bonhomme du schéma ; `spread` : écarte la gauche et la droite (vue de face simulée),
 *  `collapse` : superpose gauche et droite (vue de profil simulée). */
function toLm(fig: FigureSpec, prm: FigureParams, o: { spread?: number; collapse?: boolean } = {}): NormLandmark[] {
  const j = pose(fig, prm) as unknown as Record<string, [number, number]>;
  const L: NormLandmark[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  const set = (i: number, p: [number, number] | undefined, dx = 0, dy = 0): void => {
    if (p) L[i] = { x: (p[0] + dx) / 240, y: (p[1] + dy) / 200, z: 0, visibility: 1 };
  };
  if ((fig.view || 'side') === 'side') {
    set(0, j.head, 8, 0); set(7, j.head, -2, 0); set(8, j.head, -1, 0);
    set(11, j.shoulder); set(12, j.shoulder, 1, 0); set(13, j.elbow); set(14, j.elbow2); set(15, j.wrist); set(16, j.wrist2);
    set(23, j.pelvis); set(24, j.pelvis, 1, 0); set(25, j.knee); set(26, j.knee2); set(27, j.ankle); set(28, j.ankle2);
    set(29, j.ankle, -4, 3); set(30, j.ankle2, -4, 3); set(31, j.toe); set(32, j.toe2);
  } else {
    set(0, j.head, ((j as unknown as { headRot?: number }).headRot || 0) * 6, 1); set(7, j.head, 6, 0); set(8, j.head, -6, 0);
    set(11, j.shL); set(12, j.shR); set(13, j.elbowL); set(14, j.elbowR); set(15, j.wristL); set(16, j.wristR);
    set(23, j.hipL); set(24, j.hipR); set(25, j.kneeL); set(26, j.kneeR); set(27, j.ankleL); set(28, j.ankleR);
    set(29, j.ankleL, 0, 3); set(30, j.ankleR, 0, 3); set(31, j.ankleL, 2, 6); set(32, j.ankleR, -2, 6);
  } // prettier-ignore
  const LEFT = [7, 11, 13, 15, 23, 25, 27, 29, 31];
  if (o.spread) for (const i of LEFT) (L[i] as NormLandmark).x -= o.spread;
  if (o.spread) for (const i of LEFT.map((k) => k + 1)) (L[i] as NormLandmark).x += o.spread;
  if (o.collapse)
    for (const i of LEFT) {
      const l = L[i] as NormLandmark,
        r = L[i + 1] as NormLandmark;
      const mx = (l.x + r.x) / 2;
      l.x = mx;
      r.x = mx + 0.002;
    }
  return L;
}
// Segments distaux inclinés hors du plan de la caméra (worldLandmarks) pour chaque mesure articulaire (ADR 0010)
const DISTAL: Readonly<Record<string, readonly number[]>> = {
  knee: [27, 28, 29, 30, 31, 32],
  hip: [25, 26, 27, 28, 29, 30, 31, 32],
  elbow: [15, 16],
  ankle: [31, 32],
  bodyLine: [27, 28],
  armElev: [13, 14, 15, 16],
};
const bodyAt =
  (fig: FigureSpec, o: { spread?: number; collapse?: boolean; tilt?: string } = {}) =>
  (k: number): PoseInput => {
    const fr = fig.frames as FigureParams[];
    const lm = toLm(fig, interpParams(fr[0] as FigureParams, fr[1] as FigureParams, k), o);
    const px = toPx(lm, 240, 200) as PoseInput;
    if (!o.tilt) return px;
    // points « monde » (m) : image à l'échelle, segments distaux de la mesure portés à 0,6 m de profondeur
    const d = DISTAL[o.tilt] ?? [];
    const world = lm.map((l, i) => ({ x: (l.x - 0.5) * 2.4, y: (l.y - 0.5) * 2, z: d.includes(i) ? 0.6 : 0 }));
    return { ...(px as object), world } as unknown as PoseInput;
  };

const BODY = trackedExercises().filter((id) => {
  const e = EX[id];
  return e && !HAND_FAMILY[id] && e.track.mode === 'reps' && (e.fig.frames?.length ?? 0) >= 2;
});
const planeOf = (id: string): string => ((EX[id]?.fig.view || 'side') === 'front' ? 'front' : 'side');
/** Le patient est-il debout / assis (orientation vérifiable) ? Couché ou à quatre pattes : detectPlane ne tranche pas. */
const upright = (id: string): boolean => {
  const e = EX[id] as { fig: FigureSpec };
  const p = bodyAt(e.fig)(0) as unknown as Record<string, { x: number; y: number }>;
  const sh = { x: ((p.shL?.x ?? 0) + (p.shR?.x ?? 0)) / 2, y: ((p.shL?.y ?? 0) + (p.shR?.y ?? 0)) / 2 };
  const hip = { x: ((p.hipL?.x ?? 0) + (p.hipR?.x ?? 0)) / 2, y: ((p.hipL?.y ?? 0) + (p.hipR?.y ?? 0)) / 2 };
  return Math.abs(Math.atan2(sh.x - hip.x, hip.y - sh.y)) < (45 * Math.PI) / 180;
};
// Autre mouvement (autre région) joué devant la caméra : membres supérieurs ↔ membres inférieurs
const OTHER = (id: string): ExId => {
  const r = (EX[id] as unknown as { region: string }).region;
  const upper = ['cervical', 'shoulder', 'thoracic', 'elbow', 'wrist'].includes(r);
  // wall_slide : un squat bras levés ressemble, pour le haut du corps, à la démonstration (les jambes, immobiles dans
  // l'exercice, ne sont pas comparées : limite connue) → on teste une flexion du coude
  if (id === 'wall_slide') return 'elbow_curl' as ExId;
  return (planeOf(id) === 'front' ? (upper ? 'squat' : 'scaption') : upper ? 'squat' : 'elbow_curl') as ExId;
};

describe('corps : chaque exercice suivi (famille « corps » : orientation, mesure fiable, compensations, forme, durée)', () => {
  for (const id of BODY) {
    const pl = planeOf(id);
    if (!EX[id]?.track.planes[pl]) continue;
    const fig = (EX[id] as { fig: FigureSpec }).fig;
    it(`${id} (${pl}) : mouvement de la démonstration → compté`, () => {
      const r = series(id, pl, bodyAt(fig), { reps: 5, up: 1.4, down: 1.6 });
      expect(r.s.reps).toBe(5);
      expect(r.s.invalid).toBe(0);
    });
    it(`${id} (${pl}) : un autre exercice (${OTHER(id)}) → non compté`, () => {
      const other = (EX[OTHER(id)] as { fig: FigureSpec }).fig;
      // 3 s en position avant de commencer : le contrôle de forme conclut après ~2 s d'observation (limite connue)
      const r = series(id, pl, bodyAt(other), { reps: 5, up: 1.4, down: 1.6, rest0: 3 });
      expect(r.s.reps).toBe(0);
    });
    if (upright(id))
      it(`${id} (${pl}) : bon mouvement mais mauvaise orientation (${pl === 'side' ? 'de face' : 'de profil'}) → non compté`, () => {
        const o = pl === 'side' ? { spread: 0.1 } : { collapse: true };
        const r = series(id, pl, bodyAt(fig, o), { reps: 5, up: 1.4, down: 1.6 });
        expect(r.s.reps).toBe(0);
        if (r.s.invalid) expect(Object.keys(r.s.rejected)).toContain(pl === 'side' ? 'turnSide' : 'turnFront');
      });
    else if (DISTAL[(EX[id] as TrackedExercise).track.planes[pl]?.metric ?? ''])
      it(`${id} (${pl}) : segment mesuré qui sort du plan de la caméra (worldLandmarks) → mesure non fiable, non compté`, () => {
        const m = (EX[id] as TrackedExercise).track.planes[pl]?.metric as string;
        const r = series(id, pl, bodyAt(fig, { tilt: m }), { reps: 5, up: 1.4, down: 1.6 });
        expect(r.s.reps).toBe(0);
        if (r.s.invalid) expect(Object.keys(r.s.rejected)).toContain('turnSide');
      });
    else
      it(`${id} (${pl}) : mouvement qui traîne (> durée maximale) → non compté`, () => {
        const r = series(id, pl, bodyAt(fig), { reps: 2, up: 20, down: 20, top: 6 });
        expect(r.s.reps).toBe(0);
        if (r.s.invalid) expect(Object.keys(r.s.rejected)).toContain('tooLong');
      });
  }
});

describe('corps : compensations qui changent la nature du mouvement', () => {
  const F = (id: string, B: FigureParams): FigureSpec => {
    const f = (EX[id] as { fig: FigureSpec }).fig;
    const fr = f.frames as FigureParams[];
    return { ...f, frames: [fr[0] as FigureParams, { ...(fr[1] as FigureParams), ...B }] };
  };
  it('flexion du coude en levant tout le bras (épaule qui balance) → non comptée', () => {
    const r = series('elbow_curl', 'side', bodyAt(F('elbow_curl', { uarm: 120 })), { reps: 5, up: 1.4, down: 1.6 });
    expect(r.s.reps).toBe(0);
    expect(r.s.invalid).toBeGreaterThan(0);
  });
  it('montée sur pointes en pliant franchement les genoux → non comptée', () => {
    const r = series(
      'heel_raise',
      'side',
      bodyAt(F('heel_raise', { thigh: 150, shank: 215, thigh2: 150, shank2: 215 })),
      {
        reps: 5,
        up: 1.4,
        down: 1.6,
      },
    );
    expect(r.s.reps).toBe(0);
  });
});
