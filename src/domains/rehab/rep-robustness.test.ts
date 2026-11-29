// Robustesse du compteur de la main aux défauts constatés sur de VRAIES séances filmées (APK 2.0.2, physiatre) :
// main qui entre dans le cadre au début de la série (le « zéro » était pris pendant l'entrée), dérive lente du poignet
// et de la posture de repos au fil de la série (avant-bras « immobile » jugé depuis un départ jamais recalculé, compteur
// bloqué « en mouvement »), alternance gauche / droite du modèle (repère 3D qui bascule d'une image à l'autre), trous de
// détection. Séries SYNTHÉTIQUES (générateur 3D src/vision/testing/synthetic-hand.ts) qui reproduisent ces défauts ;
// aucune donnée réelle n'est stockée dans le dépôt.
import { describe, expect, it } from 'vitest';
import { Tracker, metric, type HandPt, type TrackStatus, type TrackedExercise } from '../../vision/rep-tracker.ts';
import { handFraming, palmSide2D } from '../../vision/hand-kinematics.ts';
import { synthHand, type SynthHandOpts } from '../../vision/testing/synthetic-hand.ts';
import { EXERCISES } from './data/exercises.ts';

const EX = EXERCISES as unknown as Record<string, TrackedExercise>;
const VIEW = { w: 1000, h: 1300 }; // main ≈ 450 px, poignet en (500, 600)

let seed = 11;
const rnd = (): number => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;
const ease = (u: number): number => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, u)));

interface FrameMod {
  /** Image perdue (main non détectée) : le Tracker ne la reçoit pas. */
  lost?: boolean;
  /** Déplacement de toute la main dans l'image (pixels). */
  dx?: number;
  dy?: number;
  /** Étiquette du modèle ; `mirror3d` : points 3D en miroir en profondeur (chiralité inversée par le modèle). */
  label?: 'L' | 'R';
  mirror3d?: boolean;
}
interface Phase {
  kind: 'rest' | 'rep';
  dur: number;
}

/** Série simulée à 18 images/s (cadence d'analyse de la main dans l'app) : `pose(k, i)` = options du générateur pour
 *  l'avancement k (0 = repos, 1 = sommet) ; `mod(t, i)` = défauts de l'image i (temps t en s). */
function run(
  id: string,
  pose: (k: number, rep: number) => SynthHandOpts,
  phases: Phase[],
  mod: (t: number, i: number) => FrameMod = () => ({}),
  fps = 18,
): { tr: Tracker; sts: { t: number; st: TrackStatus }[]; cues: string[] } {
  const cues: string[] = [];
  const tr = new Tracker(EX[id] as TrackedExercise, 'hand', { side: 'R', romFactor: 1, onCue: (k) => cues.push(k) });
  const sts: { t: number; st: TrackStatus }[] = [];
  let t = 0,
    i = 0,
    rep = 0;
  const frame = (k: number): void => {
    t += 1 / fps;
    i++;
    const m = mod(t, i);
    if (m.lost) return;
    const o = synthHand({ noise: 0.0008, rnd, ...pose(k, rep) });
    const hand: HandPt[] = o.hand.map((p) => ({ x: p.x + (m.dx ?? 0), y: p.y + (m.dy ?? 0) }));
    const hand3 = m.mirror3d ? o.hand3.map((p) => ({ ...p, z: -(p.z ?? 0) })) : o.hand3;
    sts.push({ t, st: tr.update({ hand, hand3, view: VIEW, label: m.label ?? 'R' }, t * 1000) });
  };
  for (const ph of phases) {
    const n = Math.round(ph.dur * fps);
    if (ph.kind === 'rest') for (let j = 0; j < n; j++) frame(0);
    else {
      // montée 40 %, tenue 20 %, descente 40 %
      for (let j = 0; j < n; j++) {
        const u = j / n;
        frame(u < 0.4 ? ease(u / 0.4) : u < 0.6 ? 1 : ease((1 - u) / 0.4));
      }
      rep++;
    }
  }
  return { tr, sts, cues };
}
const reps = (n: number, dur = 2.6, rest = 1.2): Phase[] =>
  Array.from({ length: n }, () => [
    { kind: 'rep' as const, dur },
    { kind: 'rest' as const, dur: rest },
  ]).flat();
const wrist = (k: number): SynthHandOpts => ({ view: 'side', curl: 0.15, flex: mix(-5, -55, k) });
const SEQ = [0, 1, 2, 3, 2, 1];
const thumb = (k: number, r: number): SynthHandOpts => ({ view: 'palm', opp: { finger: SEQ[r % 6] as number, s: k } });

describe('outils de la main : cadrage et face vue en 2D', () => {
  it('handFraming : main entière avec marge → null ; coupée → handInView ; trop grande → pl_handFarther', () => {
    const h = synthHand({ view: 'side', curl: 0.1 }).hand;
    expect(handFraming(h, VIEW.w, VIEW.h)).toBeNull();
    expect(
      handFraming(
        h.map((p) => ({ x: p.x - 600, y: p.y })),
        VIEW.w,
        VIEW.h,
      ),
    ).toBe('handInView');
    expect(handFraming(h, 500, 600)).toBe('pl_handFarther');
  });
  it('palmSide2D : paume (main droite) < 0, dos de la main > 0, signe indépendant de la profondeur', () => {
    const palm = synthHand({ view: 'palm' }),
      back = synthHand({ view: 'palm', yaw: 180 });
    expect(palmSide2D(palm.hand)).toBeLessThan(-0.8);
    expect(palmSide2D(back.hand)).toBeGreaterThan(0.8);
  });
});

describe('poignet (wrist_rom) : défauts des séances réelles', () => {
  it('main qui entre dans le cadre puis se pose : pas de zéro pendant l’entrée, consigne de cadrage, 6 répétitions', () => {
    // 0–1,5 s : la main arrive du bord gauche (coupée par le bord, puis en mouvement), puis repos 1,2 s
    const r = run('wrist_rom', wrist, [{ kind: 'rest', dur: 2.7 }, ...reps(6)], (t) => ({
      dx: t < 1.5 ? -600 * (1 - ease(t / 1.5)) : 0,
    }));
    const firstCalib = r.sts.find((s) => s.st.phase !== 'calibrating');
    expect(firstCalib && firstCalib.t).toBeGreaterThan(1.4);
    expect(r.sts.some((s) => s.st.place === 'handInView')).toBe(true);
    // zéro = vraie position de repos (et non une orientation prise pendant l'entrée)
    const rest = metric('hAxis', synthHand(wrist(0)), null);
    expect(Math.abs((r.tr.base?.R ?? NaN) - rest)).toBeLessThan(3);
    expect(r.tr.summary().reps).toBe(6);
    expect(r.tr.summary().invalid).toBe(0);
  });
  it('avant-bras qui se réinstalle entre deux répétitions (glissement lent, nouveau repos à 12°) : toujours compté', () => {
    // à partir de la 3e répétition, la main repose 12° plus en extension et 0,5 taille de main plus loin
    const phases: Phase[] = [{ kind: 'rest', dur: 1.5 }, ...reps(6, 2.6, 1.6)];
    let restExt = 0;
    const r = run(
      'wrist_rom',
      (k, rep) => {
        restExt = rep >= 2 ? 12 : 0;
        return { view: 'side', curl: 0.15, flex: mix(-5 - restExt, -60, k) };
      },
      phases,
      (t) => ({ dx: t > 8 ? Math.min(1, (t - 8) / 3) * 220 : 0 }),
    );
    const s = r.tr.summary();
    expect(s.reps).toBeGreaterThanOrEqual(5);
    expect(s.rejected.forearmStill ?? 0).toBe(0);
    // jamais bloqué « en mouvement » : la série finit au repos
    expect(r.sts.at(-1)?.st.phase).toBe('rest');
  });
  it('trous de détection courts (≤ 0,3 s) pendant les répétitions : rien n’est réinitialisé, 6 répétitions', () => {
    const r = run('wrist_rom', wrist, [{ kind: 'rest', dur: 1.5 }, ...reps(6)], (t, i) => ({
      lost: t > 2 && i % 23 < 5,
    }));
    expect(r.tr.summary().reps).toBe(6);
    expect(r.tr.summary().invalid).toBe(0);
  });
  it('main perdue 2 s au repos (sortie du cadre) puis reposée ailleurs : le compte continue', () => {
    const r = run('wrist_rom', wrist, [{ kind: 'rest', dur: 1.5 }, ...reps(3), { kind: 'rest', dur: 3.5 }, ...reps(3)], (t) => ({
      lost: t > 13.2 && t < 15.2,
      dx: t > 15.2 ? -120 : 0,
      dy: t > 15.2 ? 60 : 0,
    })); // prettier-ignore
    expect(r.tr.summary().reps).toBe(6);
    expect(r.tr.summary().invalid).toBe(0);
  });
  it('vrai défaut toujours rejeté : avant-bras qui glisse PENDANT chaque répétition', () => {
    const r = run('wrist_rom', (k) => ({ ...wrist(k), shift: [0.09 * k, -0.04 * k] }), [
      { kind: 'rest', dur: 1.5 },
      ...reps(4),
    ]);
    expect(r.tr.summary().reps).toBe(0);
    expect(r.tr.summary().rejected.forearmStill).toBeGreaterThan(0);
  });
});

describe('opposition du pouce (thumb_opp) : chiralité qui alterne', () => {
  it('étiquette gauche / droite et repère 3D en miroir une image sur deux (main un peu de biais) : contacts comptés', () => {
    // main tournée de 35° (acceptable) : le miroir en profondeur fait basculer la normale à la paume de ~70° une image
    // sur deux (avant : « Garde la paume face à la caméra » à tort)
    const r = run(
      'thumb_opp',
      (k, rep) => ({ ...thumb(k, rep), yaw: 35 }),
      [{ kind: 'rest', dur: 1.5 }, ...reps(6, 1.8, 0.8)],
      (_t, i) => (i % 2 ? { label: 'L', mirror3d: true } : { label: 'R' }),
    );
    expect(r.tr.summary().reps).toBe(6);
    expect(r.tr.summary().rejected.palmToCam ?? 0).toBe(0);
  });
  it('images isolées de face opposée (points placés en miroir par le modèle) : ignorées', () => {
    const r = run(
      'thumb_opp',
      (k, rep) => thumb(k, rep),
      [{ kind: 'rest', dur: 1.5 }, ...reps(6, 1.8, 0.8)],
      (_t, i) => (i % 7 === 0 ? { label: 'L', mirror3d: true, dx: 0 } : {}),
    );
    expect(r.tr.summary().reps).toBe(6);
  });
  it('main réellement retournée (dos de la main vers la caméra) : contacts non comptés, consigne « paume »', () => {
    const r = run(
      'thumb_opp',
      (k, rep) => ({ ...thumb(k, rep), yaw: rep >= 2 ? 180 : 0 }),
      [{ kind: 'rest', dur: 1.5 }, ...reps(5, 1.8, 0.8)],
      (_t, i) => (i % 2 ? { label: 'L' } : {}),
    );
    const s = r.tr.summary();
    expect(s.reps).toBeLessThanOrEqual(2);
    expect(s.rejected.palmToCam).toBeGreaterThanOrEqual(2);
    expect(r.cues).toContain('palmToCam');
  });
});
