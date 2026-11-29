// Rejeu d'un JSON de repères (tools/replay/extract.mjs) dans la logique réelle de l'app, pour déboguer le suivi sur de vraies données.
//
//   npx tsx tools/replay/replay.ts <fichier.landmarks.json> --train <id exercice> [--side L|R] [--level 3] [--plane hand|side|front]
//   npx tsx tools/replay/replay.ts <fichier.landmarks.json> --rom <id test> [--side L|R] [--stage start|measure] [--selfie]
//   options communes : --step <ms> (ligne de valeur toutes les N ms, 500) · --from <s> --to <s> · --verbose (chaque image analysée)
//                      --hz <n> (cadence d'analyse, défaut = celle de l'app) · --cost <ms> (coût simulé d'une analyse, 0) · --labels legacy|tasks
//
// (a) --train : reproduit train.ts (stepHand / stepBody) : même Pacer, mêmes pickHand / HandSideVote / handInFrame, mêmes
//     appels `tracker.update(...)` (hand en pixels + hand3 = worldLandmarks ; corps : toPx + depthFor + worldLandmarks + SegmentCalibrator),
//     même horodatage (t de la vidéo en ms), mêmes garde-fous (« Fais face », « Tourne-toi de côté », main de l'autre côté…).
// (b) --rom   : reproduit rom.ts : étape « start » (sampleOf / checkStart / StartGate / startCue : « Fais face », « Tourne-toi de côté »…),
//     puis « measure » (measureFrame = goniométrie + correction hors plan, SegmentCalibrator, HoldDetector, confiance).
// Limites : l'étape de PLACEMENT (assessPlacement : cadrage, luminosité, inclinaison du téléphone) n'est pas rejouée ; la voix est
// supposée dite dès qu'elle est proposée ; le coût d'analyse du téléphone est simulé (--cost).
import { readFileSync } from 'node:fs';
import { argv, exit } from 'node:process';
import {
  Tracker,
  detectPlane,
  bodyVisible,
  metric,
  type TrackedExercise,
  type TrackStatus,
} from '../../src/vision/rep-tracker.ts';
import { toPx, depthFor } from '../../src/vision/pose.ts';
import { handFrame3, handMotion, towardCamera, knuckleRatio2D } from '../../src/vision/hand-kinematics.ts';
import { SegmentCalibrator } from '../../src/vision/out-of-plane.ts';
import { Pacer, SubjectGuard } from '../../src/vision/overlay.ts';
import {
  HandSideVote,
  handInFrame,
  handPx,
  pickHand,
  type DetectedHand,
  type HandLandmark,
} from '../../src/vision/hand.ts';
import { EXERCISES, UNILATERAL } from '../../src/domains/rehab/data/exercises.ts';
import { doseFor } from '../../src/domains/rehab/program.ts';
import {
  HoldDetector,
  PlaneCue,
  StartGate,
  checkStart,
  confidence,
  measureFrame,
  orientation,
  planeCueText,
  planeIssues,
  sampleOf,
  startCue,
  testInfo,
  type StartCheck,
} from '../../src/domains/outcomes/rom.ts';

// ---------- Fichier de repères ----------
interface Lm {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}
interface HandRec {
  landmarks: Lm[];
  world: Lm[] | null;
  handedness: { label: string; score: number } | null;
}
interface FrameRec {
  t: number;
  pose: Lm[] | null;
  poseWorld: Lm[] | null;
  hands: HandRec[];
}
interface Capture {
  video: string;
  width: number;
  height: number;
  crop?: unknown;
  mirrorUndone?: boolean;
  frames: FrameRec[];
}

// ---------- Arguments ----------
const args = argv.slice(2);
const flag = (n: string): boolean => args.includes(n);
const opt = (n: string, d?: string): string | undefined => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : d;
};
const file = args.find((a) => a.endsWith('.json'));
if (!file || (!opt('--train') && !opt('--rom'))) {
  console.error(
    'usage : npx tsx tools/replay/replay.ts <fichier.landmarks.json> (--train <exercice> | --rom <test>) [--side L|R] [...]',
  );
  exit(2);
}
const cap = JSON.parse(readFileSync(file, 'utf8')) as Capture;
const side = (opt('--side') ?? null) as 'L' | 'R' | null;
const STEP = Number(opt('--step', '500'));
const FROM = Number(opt('--from', '0')) * 1000;
const TO = Number(opt('--to', '1e9')) * 1000;
const VERBOSE = flag('--verbose');
const COST = Number(opt('--cost', '0'));
const labels = (opt('--labels', 'tasks') ?? 'tasks') as 'legacy' | 'tasks';
const frames = cap.frames.filter((f) => f.t >= FROM && f.t <= TO);
const FW = cap.width,
  FH = cap.height;

// ---------- Sortie ----------
const lines: string[] = [];
const fmtT = (t: number): string => (t / 1000).toFixed(2).padStart(6) + 's';
const out = (t: number, kind: string, msg: string): void => {
  lines.push(`${fmtT(t)}  ${kind.padEnd(7)} ${msg}`);
};
const n1 = (x: number | null | undefined, d = 1): string =>
  x === null || x === undefined || !Number.isFinite(x) ? '–' : x.toFixed(d);
let lastStepT = -1e9;
let lastSig = '';
/** Ligne de valeur : à chaque changement de `sig` et au plus toutes les STEP ms sinon. */
function sample(t: number, sig: string, msg: string): void {
  if (VERBOSE || sig !== lastSig || t - lastStepT >= STEP) {
    out(t, 'val', msg);
    lastStepT = t;
    lastSig = sig;
  }
}

/** Étiquette de main comme la verrait l'app (tasks-vision) : l'ancienne bibliothèque donne l'étiquette d'une image miroir. */
const swap = (l: string | undefined): 'L' | 'R' | null =>
  l === 'Left' ? (labels === 'tasks' ? 'R' : 'L') : l === 'Right' ? (labels === 'tasks' ? 'L' : 'R') : null;
const handsOf = (f: FrameRec): DetectedHand[] =>
  f.hands.map((h) => ({
    lm: h.landmarks as HandLandmark[],
    world: h.world && h.world.length === 21 ? (h.world as HandLandmark[]) : null,
    label: swap(h.handedness?.label),
    score: h.handedness?.score ?? 1,
  }));

// =====================================================================================================================
// (a) Tracker de répétitions : reproduction de train.ts
// =====================================================================================================================
/** Grandeurs que le Tracker compare aux seuils de validité (VALID_DEFAULTS) : permet de voir QUELLE valeur déclenche un rejet. */
function handDiag(
  tr: Tracker,
  hand: readonly HandLandmark[],
  px: ReturnType<typeof handPx>,
  hand3: readonly HandLandmark[] | null,
): string {
  const hb = tr.hb;
  if (!hb) return '';
  const parts: string[] = [];
  const wr = px[0] as { x: number; y: number };
  parts.push(
    `poignetΔ ${n1(Math.hypot(wr.x - hb.wrist.x, wr.y - hb.wrist.y) / hb.size, 2)}/${tr.valid.wristMoveMax ?? '–'}`,
  );
  const close = metric('hClose', { hand: px, hand3 }, null);
  parts.push(`ΔfermetureΔ ${n1(Math.abs(close - hb.close), 2)}/${tr.valid.closeMax ?? '–'}`);
  parts.push(`krΔ ${n1(Math.abs(knuckleRatio2D(px) - hb.kr), 2)} kr ${n1(knuckleRatio2D(px) / (hb.kr || 1), 2)}`);
  if (hand3 && hb.f3?.ok) {
    const f3 = handFrame3(hand3);
    if (f3.ok) {
      const m = handMotion(hb.f3, f3);
      parts.push(
        `flex ${n1(m.flex, 0)}° dev ${n1(m.dev, 0)}° twist ${n1(m.twist, 0)}°/${tr.valid.twistMax ?? '–'} turn ${n1(m.turn, 0)}°/${tr.valid.turnMax ?? '–'}`,
      );
      const axis = tr.valid.hand === 'wristFE' ? f3.w : tr.valid.hand === 'wristDev' ? f3.n : f3.u;
      parts.push(
        `axeCam ${n1(towardCamera(axis), 2)}/${tr.valid.axisCamMin ?? '–'} paume↔cam ${n1(towardCamera(f3.n), 2)}/${tr.valid.facingMin ?? '–'}`,
      );
    }
  } else parts.push('(2D seul)');
  void hand;
  return parts.join(' ');
}

function replayTrain(id: string): void {
  const ex = (
    EXERCISES as unknown as Record<
      string,
      (TrackedExercise & { track?: { kind?: string; planes: Record<string, unknown> } }) | undefined
    >
  )[id];
  if (!ex || !ex.track) {
    console.error(`exercice inconnu ou sans suivi caméra : ${id}`);
    exit(2);
  }
  const planes = Object.keys(ex.track.planes);
  const plane = opt('--plane') ?? (planes[0] as string);
  const handEx = ex.track.kind === 'hand';
  const dose = doseFor(id, Number(opt('--level', '3')), false);
  const uni = UNILATERAL.has(id);
  const sd = uni ? side : null;
  out(
    0,
    'info',
    `exercice ${id} plan ${plane} côté ${sd ?? '–'} niveau ${opt('--level', '3')} romFactor ${dose.romFactor} ; ${handEx ? 'main (18 Hz)' : 'corps (25 Hz)'} ; image ${FW}×${FH}`,
  );
  const tr = new Tracker(ex as TrackedExercise, plane, {
    side: sd,
    romFactor: dose.romFactor ?? 1,
    onCue: (k) => out(curT, 'CUE', k),
    onReject: (r) =>
      out(
        curT,
        'REJET',
        `${r.reason} (raisons : ${r.reasons.join(', ')}) durée ${n1(r.dur, 2)} s amplitude ${n1(r.peak, 2)}`,
      ),
    onRep: (r) =>
      out(
        curT,
        'REP',
        `#${r.n} ${r.full ? 'complète' : 'partielle'} durée ${n1(r.dur, 2)} s romPct ${n1(r.meas.romPct, 0)} fautes [${r.faults.join(', ')}]`,
      ),
  });
  let curT = 0;
  const pace = new Pacer(Number(opt('--hz', handEx ? '18' : '25')));
  const guard = new SubjectGuard();
  const sideVote = new HandSideVote();
  const segCal = new SegmentCalibrator();
  let handPrev: DetectedHand | null = null;
  let lastWarn = 0;
  let wrongHandMs = 0;
  let wrongHandT = 0;
  let prevPhase = '';
  let prevReps = 0;
  let prevInvalid = 0;
  let analysed = 0;
  let skippedNoHand = 0;
  let skippedGate = 0;
  const gate = new Map<string, number>();
  const bump = (k: string): void => void gate.set(k, (gate.get(k) ?? 0) + 1);
  let firstCalibT: number | null = null;
  let lastPlace = '';
  let lastPlaceT = -1e9;

  const report = (st: TrackStatus, now: number, extra = ''): void => {
    analysed++;
    if (st.phase !== prevPhase) out(now, 'état', `${prevPhase || '∅'} → ${st.phase}`);
    prevPhase = st.phase;
    if (tr.calibrated && firstCalibT === null) firstCalibT = now;
    if (st.issues?.length) bump('issues:' + st.issues.join('+'));
    if (st.outOfPlane) bump('outOfPlane');
    if ((st.reps ?? 0) !== prevReps || (st.invalid ?? 0) !== prevInvalid) {
      prevReps = st.reps ?? 0;
      prevInvalid = st.invalid ?? 0;
    }
    const sig = `${st.phase}|${st.reps}|${st.invalid}|${(st.issues ?? []).join('+')}|${st.rejected ?? ''}|${st.guard ? 'G' : ''}|${st.outOfPlane ? 'O' : ''}`;
    sample(
      now,
      sig,
      `valeur ${n1(st.value)} cible ${n1(st.target)} prog ${n1(st.progress, 2)} état ${tr.state} reps ${st.reps ?? 0}/${st.invalid ?? 0}rej ` +
        `${st.issues?.length ? 'issues[' + st.issues.join(',') + '] ' : ''}${st.rejected ? 'rejeté:' + st.rejected + ' ' : ''}${st.guard ? 'GARDE ' : ''}` +
        `${st.outOfPlane ? 'HORS-PLAN ' : ''}${st.tiltDeg !== null && st.tiltDeg !== undefined ? 'inclin ' + n1(st.tiltDeg, 0) + '° ' : ''}${extra}`,
    );
  };

  for (const f of frames) {
    const now = f.t;
    curT = now;
    if (!pace.due(now)) continue;
    if (handEx) {
      // --- stepHand ---
      const hd = pickHand(handsOf(f), sd, handPrev);
      pace.done(now, now + COST);
      handPrev = hd;
      if (!hd) {
        skippedNoHand++;
        if (now - lastWarn > 3000) {
          lastWarn = now;
          out(now, 'CUE', 'handInView (aucune main détectée)');
        }
        continue;
      }
      const inFrame = handInFrame(hd.lm);
      if (!inFrame && now - lastWarn > 4000) {
        lastWarn = now;
        out(now, 'CUE', 'handInView (main hors image)');
      }
      const wrongSide = !tr.calibrated && sideVote.push(hd, sd);
      if (sd && hd.label && !tr.calibrated && !sideVote.ready) {
        skippedGate++;
        continue;
      }
      if (wrongSide && wrongHandMs < 6000) {
        wrongHandMs += Math.min(200, now - (wrongHandT || now));
        wrongHandT = now;
        if (now - lastWarn > 4000) {
          lastWarn = now;
          out(now, 'CUE', `wrongHand${sd} (étiquette ${hd.label} score ${n1(hd.score, 2)})`);
        }
        skippedGate++;
        continue;
      }
      wrongHandT = 0;
      // (comme train.ts) avant la calibration, le Tracker vérifie lui-même le cadrage (main entière avec marge) ; ensuite,
      // les images où la main sort de l'image ne sont pas analysées
      if (tr.calibrated && !handInFrame(hd.lm, 0.04)) {
        skippedGate++;
        bump('main-hors-image(>4%)');
        continue;
      }
      const st = tr.update(
        { hand: handPx(hd.lm, FW, FH), hand3: hd.world || null, view: { w: FW, h: FH }, label: hd.label },
        now,
      );
      if (st.place && (st.place !== lastPlace || now - lastPlaceT > 4000)) {
        lastPlace = st.place;
        lastPlaceT = now;
        out(now, 'CUE', `${st.place} (cadrage avant la calibration)`);
      }
      const gk = st.guard ? (tr.spec.guard?.cue ?? 'guard') : undefined;
      if (gk && (st.phase === 'calibrating' || now - lastWarn > 6000)) {
        if (now - lastWarn > 6000) lastWarn = now;
        out(now, 'CUE', `${gk} (condition de départ non respectée)`);
      }
      report(
        st,
        now,
        `main ${hd.label ?? '?'}${n1(hd.score, 2)} | ${handDiag(tr, hd.lm, handPx(hd.lm, FW, FH), hd.world)}`,
      );
    } else {
      // --- stepBody ---
      const lmN = f.pose;
      const gd = guard.check(lmN, now, FW / FH);
      pace.done(now, now + COST);
      const lm = gd.lm;
      if (!lm) {
        skippedNoHand++;
        continue;
      }
      if (gd.jumped) {
        bump('jumped');
        continue;
      }
      const world = f.poseWorld && f.poseWorld.length === 33 ? f.poseWorld : null;
      const p = { ...toPx(lm, FW, FH), ...depthFor(lm, FW, FH, world, segCal) };
      if (!bodyVisible(p)) {
        if (now - lastWarn > 3000) {
          lastWarn = now;
          out(now, 'CUE', 'notVisible');
        }
        continue;
      }
      const dp = detectPlane(p);
      if (dp && dp !== 'between' && dp !== plane && !tr.calibrated) {
        if (now - lastWarn > 3500) {
          lastWarn = now;
          out(now, 'CUE', `${plane === 'side' ? 'turnSide' : 'turnFront'} (plan détecté ${dp}, attendu ${plane})`);
        }
        skippedGate++;
        continue;
      }
      const st = tr.update(p, now);
      if (st.outOfPlane && now - lastWarn > 6000) {
        lastWarn = now;
        out(
          now,
          'CUE',
          `${plane === 'side' ? 'turnSide' : 'turnFront'} (hors plan, inclinaison ${n1(st.tiltDeg, 0)}°)`,
        );
      }
      report(st, now, `plan ${dp ?? '?'}`);
    }
  }

  const sum = tr.summary();
  lines.push('');
  lines.push('=== RÉSUMÉ ===');
  lines.push(
    `images dans le fichier ${frames.length}, analysées (cadence app) ${analysed}, sans main/corps ${skippedNoHand}, filtrées avant le Tracker ${skippedGate}`,
  );
  lines.push(
    `calibré : ${tr.calibrated ? 'oui, à ' + fmtT(firstCalibT ?? 0) : 'NON'} ; base ${tr.base ? JSON.stringify(tr.base).slice(0, 120) : '–'}`,
  );
  lines.push(
    `répétitions comptées ${sum.reps} (complètes ${sum.full}, partielles ${sum.partial}) ; mouvements rejetés ${sum.invalid} ${JSON.stringify(sum.rejected)}`,
  );
  lines.push(`fautes ${JSON.stringify(sum.faults)}`);
  const issues = [...gate.entries()].filter(
    ([k]) => k.startsWith('issues:') || k === 'outOfPlane' || k === 'jumped' || k.startsWith('main'),
  );
  if (issues.length) lines.push('images avec écarts (par raison) : ' + issues.map(([k, v]) => `${k}=${v}`).join(' ; '));
  for (const r of sum.rejects_detail)
    lines.push(`  rejet : ${r.reason} [${r.reasons.join(', ')}] durée ${n1(r.dur, 2)} s`);
}

// =====================================================================================================================
// (b) Mesure d'amplitude : reproduction de rom.ts
// =====================================================================================================================
function replayRom(id: string): void {
  const T = testInfo(id);
  if (!T) {
    console.error(`test d'amplitude inconnu : ${id}`);
    exit(2);
  }
  const sd = T.sided ? (side === 'R' ? 'R' : 'L') : null;
  const mirror = flag('--selfie') || (cap.mirrorUndone ?? false);
  const o = orientation(T, sd, mirror);
  out(
    0,
    'info',
    `test ${T.id} côté ${sd ?? '–'} vue ${T.view} ; orientation ${JSON.stringify(o)} ; plage de départ ${T.start?.lo}…${T.start?.hi}° ; minTravel ${T.minTravel ?? 15} ; image ${FW}×${FH}`,
  );
  const pace = new Pacer(Number(opt('--hz', '20')));
  const guard = new SubjectGuard();
  const segCal = new SegmentCalibrator();
  let stage: 'start' | 'measure' = (opt('--stage', 'start') ?? 'start') as 'start' | 'measure';
  const gateS = new StartGate();
  let t0 = frames[0]?.t ?? 0;
  let introSaid = false;
  let lastCueKey = '';
  let det = new HoldDetector({ dir: T.dir ?? 1, minTravel: T.minTravel ?? 15, tol: 3, holdMs: 1500 });
  const trials: { deg: number; conf: number; sd: number; peak: number }[] = [];
  const restDegs: number[] = [];
  let measured = 0;
  let oopFrames = 0;
  let lost = 0;
  let firstOopT: number | null = null;
  const planeCue = new PlaneCue();
  let cueShownSince: number | null = null;
  const cueIntervals: [number, number][] = [];
  const stat = { ratioMin: Infinity, ratioMax: -Infinity, turnFrontFrames: 0, startFrames: 0 };
  const issuesCount: Record<string, number> = {};
  if (stage === 'measure') out(t0, 'étape', 'mesure (étape « start » ignorée)');
  else out(t0, 'étape', 'start (position de départ)');

  for (const f of frames) {
    const now = f.t;
    if (!pace.due(now)) continue;
    const lm0 = f.pose;
    const world = f.poseWorld && f.poseWorld.length === 33 ? f.poseWorld : null;
    pace.done(now, now + COST);
    const gd = guard.check(lm0, now, FW / FH);
    const lm = gd.lm ?? null;
    if (stage === 'start') {
      if (gd.jumped) continue;
      stat.startFrames++;
      const s = lm ? sampleOf(T, sd, lm, FW, FH) : null; // (rom.ts n'envoie pas les worldLandmarks à l'étape de départ)
      const chk: StartCheck = checkStart(T, sd, s);
      const r = gateS.push(now, chk, s);
      const cue = startCue(T, sd, chk, r, mirror);
      if (s?.ratio !== null && s?.ratio !== undefined) {
        stat.ratioMin = Math.min(stat.ratioMin, s.ratio);
        stat.ratioMax = Math.max(stat.ratioMax, s.ratio);
      }
      const iss = chk.issues[0] ?? 'ok';
      issuesCount[iss] = (issuesCount[iss] ?? 0) + 1;
      if (iss === 'turnFront') stat.turnFrontFrames++;
      if (s?.deg !== null && s?.deg !== undefined && chk.inRange) restDegs.push(s.deg);
      const sig = `${cue.key}|${iss}`;
      sample(
        now,
        sig,
        `START cue=${cue.key} issues=[${chk.issues.join(',')}] angle ${n1(s?.deg)} vis ${n1(s?.vis, 2)} ratio épaules/tronc ${n1(s?.ratio, 2)} (face ≥ ${0.35}, profil ≤ ${0.45}) regard ${n1(s?.facing, 0)} proche ${chk.near ?? '–'} immobile ${r.still ? 'oui' : 'non'} ${n1(r.progress, 2)}`,
      );
      if (!introSaid) {
        introSaid = true;
        out(now, 'DIT', 'intro (côté + orientation)');
      } else if (cue.say && cue.key !== lastCueKey) out(now, 'DIT', `${cue.key} : « ${cue.say} »`);
      lastCueKey = cue.key;
      if (cue.key === 'go' && introSaid) {
        out(now, 'étape', 'départ validé → essai (measure)');
        stage = 'measure';
        det = new HoldDetector({ dir: T.dir ?? 1, minTravel: T.minTravel ?? 15, tol: 3, holdMs: 1500 });
      } else if (now - t0 > 45000) {
        out(now, 'étape', 'délai de 45 s écoulé → essai sans validation de départ');
        stage = 'measure';
      }
      continue;
    }
    // --- measure ---
    if (lm && !gd.jumped) segCal.add(lm, FW, FH);
    if (gd.jumped) continue;
    const { r, ratio } = measureFrame(T, sd, lm, FW, FH, world, segCal, null);
    // rom.ts : consigne d'orientation avec hystérésis (PlaneCue) : tronc → « Fais face… », membre → consigne du test
    if (r?.outOfPlane) {
      oopFrames++;
      firstOopT ??= now;
    }
    {
      const pk = planeCue.shown;
      const nk = planeCue.push(now, planeIssues(T, r, ratio));
      if (nk !== pk) {
        if (pk !== null && cueShownSince !== null) cueIntervals.push([cueShownSince, now]);
        cueShownSince = nk ? now : null;
        out(
          now,
          'CUE',
          nk
            ? `« ${planeCueText(T, nk)} » AFFICHÉ (${nk}) : inclinaison ${n1(r?.tiltDeg, 0)}°, tronc ${r?.trunkOff ? 'hors' : 'ok'}, membre ${r?.limbOff ? 'hors' : 'ok'}, ratio ${n1(ratio, 2)}, angle ${n1(r?.deg)}°`
            : `consigne d'orientation effacée`,
        );
      }
    }
    if (!r || !lm) {
      lost++;
      det.push({ t: now, deg: NaN, vis: 0 });
      sample(now, 'lost', 'MESURE perdue (pas de pose / points manquants)');
      continue;
    }
    measured++;
    const st = det.push({ t: now, deg: r.deg, vis: r.vis, ratio, q: r.q ?? 1 });
    if (st.state === 'rest' || st.state === 'lost' || st.state === 'moving') restDegs.push(r.deg);
    sample(
      now,
      `${st.state}|${r.outOfPlane ? 'O' : ''}`,
      `MESURE angle ${n1(r.deg)}° (${r.method ?? '?'}) vis ${n1(r.vis, 2)} q ${n1(r.q ?? 1, 2)} ratio ${n1(ratio, 2)} ${r.outOfPlane ? `HORS-PLAN (${r.trunkOff ? 'tronc' : 'membre'}) inclin ${n1(r.tiltDeg, 0)}° ` : ''}détecteur ${st.state} ${n1(st.progress, 2)} départ ${n1(det.start)}`,
    );
    if (st.state === 'fired' && st.result) {
      const res = st.result;
      const conf = confidence({
        vis: res.vis,
        ratio: res.ratio,
        view: T.view ?? 'side',
        sd: res.sd,
        maxConf: T.maxConf ?? 1,
        q: res.q,
      });
      const row = { deg: res.deg, conf, sd: res.sd, peak: res.peak };
      if (res.upgrade && trials.length) trials[trials.length - 1] = row;
      else trials.push(row);
      out(
        now,
        'ESSAI',
        `#${trials.length}${res.upgrade ? ' (plateau plus haut, même essai : remplace)' : ''} ${n1(res.deg)}° (pic ${n1(res.peak)}°, écart-type ${n1(res.sd)}, confiance ${conf}, ratio ${n1(res.ratio, 2)}, q ${n1(res.q, 2)})`,
      );
    }
  }
  lines.push('');
  lines.push('=== RÉSUMÉ ===');
  lines.push(
    `étape start : ${stat.startFrames} images ; issues par priorité ${JSON.stringify(issuesCount)} ; ratio épaules/tronc min ${n1(stat.ratioMin, 2)} max ${n1(stat.ratioMax, 2)} (turnFront si < 0,35 de face)`,
  );
  lines.push(
    `mesure : ${measured} images mesurées, ${lost} perdues ; mesure hors plan sur ${oopFrames} images${firstOopT !== null ? ', première à ' + fmtT(firstOopT) : ''}`,
  );
  if (cueShownSince !== null) cueIntervals.push([cueShownSince, frames.at(-1)?.t ?? cueShownSince]);
  lines.push(
    `consigne d'orientation affichée : ${cueIntervals.length ? cueIntervals.map(([a, b]) => `${fmtT(a).trim()}→${fmtT(b).trim()}`).join(', ') : 'jamais'}`,
  );
  if (restDegs.length) {
    const s = [...restDegs].sort((a, b) => a - b);
    lines.push(
      `angle au repos / départ (images hors maintien) : min ${n1(s[0])} médiane ${n1(s[Math.floor(s.length / 2)])} max ${n1(s.at(-1))} ; position de départ du détecteur ${n1(det.start)}`,
    );
  }
  lines.push(
    `essais validés : ${trials.length ? trials.map((x) => `${n1(x.deg)}° (conf ${x.conf})`).join(', ') : 'aucun'}`,
  );
}

const tr = opt('--train');
const rm = opt('--rom');
if (tr) replayTrain(tr);
else if (rm) replayRom(rm);
console.log(
  `# ${cap.video} ${cap.width}×${cap.height} recadrage ${JSON.stringify(cap.crop ?? null)} miroir défait ${cap.mirrorUndone ?? false}`,
);
console.log(lines.join('\n'));
