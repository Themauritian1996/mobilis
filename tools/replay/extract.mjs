#!/usr/bin/env node
// Extraction de repères (Pose + Hands) depuis une vidéo .mp4 : outil de DÉBOGAGE hors ligne, jamais livré dans l'app.
//
// Usage : node tools/replay/extract.mjs <video.mp4> [--out fichier.landmarks.json] [--crop x,y,w,h] [--mirror]
//           [--max-fps 25] [--hands 2] [--no-pose] [--no-hands] [--limit N] [--keep-frames] [--min-conf 0.5]
//
// - Les images sont extraites avec ffmpeg avec leur horodatage réel (pts, base de temps variable) ; `--max-fps` décime
//   par horodatage (une image est gardée si elle arrive ≥ 1000/max-fps ms après la dernière gardée ; 0 = toutes).
// - Modèles : paquets npm HÉRITÉS @mediapipe/pose et @mediapipe/hands (modèles inclus, hors ligne), exécutés dans
//   Chromium headless (Playwright) ; modelComplexity 1, smoothLandmarks désactivé (l'app n'en a pas).
// - Vidéos = ENREGISTREMENTS D'ÉCRAN de l'app (1080×2640) : on recadre la zone de l'image caméra (voir DEFAULT_CROP) ;
//   `--mirror` défait le miroir selfie (caméra avant : l'écran est retourné, l'app analyse l'image NON retournée).
// - Sortie : { video, width, height, source, crop, mirrorUndone, frames: [{ t, pose, poseWorld, hands: [...] }] }
//   `width`/`height` = taille de l'image analysée (ce que l'app appelle V.fw/V.fh) ; t en ms depuis le début de la vidéo.
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  existsSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const { chromium } = require('playwright');

/** Zone de l'image caméra dans l'enregistrement d'écran 1080×2640 (déterminée sur des images de l'app v2.0.2) :
 *  la caméra remplit tout l'écran derrière l'interface ; on exclut la barre d'état + les boutons du haut (y < 220)
 *  et la barre du bas « Pause / Terminer » (y > 2340). Le cadrage « cover » de l'app est conservé (échelle uniforme). */
export const DEFAULT_CROP = { x: 0, y: 220, w: 1080, h: 2120 };
const FRAME_MAX = 960; // même plafond que l'app (train.ts / rom.ts : FRAME_MAX)

function parseArgs(argv) {
  const a = {
    _: [],
    maxFps: 25,
    hands: 2,
    pose: true,
    handsOn: true,
    limit: 0,
    mirror: false,
    keep: false,
    crop: DEFAULT_CROP,
    minConf: 0.5,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--out') a.out = argv[++i];
    else if (k === '--crop') {
      const [x, y, w, h] = argv[++i].split(',').map(Number);
      a.crop = { x, y, w, h };
    } else if (k === '--mirror') a.mirror = true;
    else if (k === '--max-fps') a.maxFps = Number(argv[++i]);
    else if (k === '--hands') a.hands = Number(argv[++i]);
    else if (k === '--no-pose') a.pose = false;
    else if (k === '--no-hands') a.handsOn = false;
    else if (k === '--limit') a.limit = Number(argv[++i]);
    else if (k === '--keep-frames') a.keep = true;
    else if (k === '--min-conf') a.minConf = Number(argv[++i]);
    else a._.push(k);
  }
  return a;
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${cmd} a échoué : ${r.stderr}`);
  return r.stdout;
}

const r5 = (n) => Math.round(n * 1e5) / 1e5;
const pt = (l) => ({
  x: r5(l.x),
  y: r5(l.y),
  z: r5(l.z ?? 0),
  ...(l.visibility !== undefined ? { visibility: r5(l.visibility) } : {}),
});

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const video = a._[0];
  if (!video) throw new Error('usage : node tools/replay/extract.mjs <video.mp4> [options]');
  const out = a.out || join(process.cwd(), basename(video, extname(video)) + '.landmarks.json');
  const { crop } = a;

  // 1. horodatages réels (ordre de présentation)
  const probe = run('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'frame=best_effort_timestamp_time',
    '-of',
    'csv=p=0',
    video,
  ]);
  const stamps = probe
    .split('\n')
    .map((s) => parseFloat(s))
    .filter(Number.isFinite)
    .sort((x, y) => x - y);
  const t0 = stamps[0] ?? 0;
  const info = JSON.parse(
    run('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height',
      '-of',
      'json',
      video,
    ]),
  ).streams[0];

  // 2. images recadrées, réduites (plus grand côté ≤ 960 comme l'app), JPEG q=2
  const k = Math.min(1, FRAME_MAX / Math.max(crop.w, crop.h));
  const fw = Math.round(crop.w * k) & ~1,
    fh = Math.round(crop.h * k) & ~1;
  const dir = mkdtempSync(join(tmpdir(), 'replay-frames-'));
  const vf = [
    `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`,
    ...(a.mirror ? ['hflip'] : []),
    `scale=${fw}:${fh}`,
    'setpts=N/30/TB',
  ].join(',');
  run('ffmpeg', [
    '-v',
    'error',
    '-i',
    video,
    '-vf',
    vf,
    '-fps_mode',
    'passthrough',
    '-q:v',
    '2',
    join(dir, '%06d.jpg'),
  ]);
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.jpg'))
    .sort();
  if (files.length !== stamps.length)
    console.error(`attention : ${files.length} images pour ${stamps.length} horodatages`);

  // décimation par horodatage
  const pick = [];
  let last = -1e9;
  const minDt = a.maxFps > 0 ? 1000 / a.maxFps - 2 : 0;
  files.forEach((f, i) => {
    const t = ((stamps[i] ?? i / 30) - t0) * 1000;
    if (t - last >= minDt) {
      pick.push({ f, t });
      last = t;
    }
  });
  const todo = a.limit ? pick.slice(0, a.limit) : pick;
  console.error(`${basename(video)} : ${files.length} images, ${todo.length} analysées (${fw}×${fh})`);

  // 3. serveur local + page Chromium
  const mp = (n) => join(ROOT, 'node_modules/@mediapipe', n);
  const page = `<!doctype html><meta charset=utf-8><script src="/pose/pose.js"></script><script src="/hands/hands.js"></script><body><canvas id=c></canvas><script>
const cfg = ${JSON.stringify({ hands: a.hands, pose: a.pose, handsOn: a.handsOn, minConf: a.minConf })};
let poseRes = null, handRes = null;
const pose = new Pose({ locateFile: (f) => '/pose/' + f });
pose.setOptions({ modelComplexity: 1, smoothLandmarks: false, enableSegmentation: false, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
pose.onResults((r) => { poseRes = r; });
const hands = new Hands({ locateFile: (f) => '/hands/' + f });
hands.setOptions({ maxNumHands: cfg.hands, modelComplexity: 1, minDetectionConfidence: cfg.minConf, minTrackingConfidence: cfg.minConf });
hands.onResults((r) => { handRes = r; });
window.ready = (async () => { if (cfg.pose) await pose.initialize(); if (cfg.handsOn) await hands.initialize(); return true; })();
window.analyse = async (url) => {
  const img = new Image(); img.src = url; await img.decode();
  const c = document.getElementById('c'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  poseRes = null; handRes = null;
  if (cfg.pose) await pose.send({ image: c });
  if (cfg.handsOn) await hands.send({ image: c });
  const P = poseRes, H = handRes;
  return {
    pose: P && P.poseLandmarks ? P.poseLandmarks : null,
    poseWorld: P && P.poseWorldLandmarks ? P.poseWorldLandmarks : null,
    hands: H && H.multiHandLandmarks ? H.multiHandLandmarks.map((lm, i) => ({
      landmarks: lm,
      world: H.multiHandWorldLandmarks ? H.multiHandWorldLandmarks[i] || null : null,
      handedness: H.multiHandedness && H.multiHandedness[i] ? { label: H.multiHandedness[i].label, score: H.multiHandedness[i].score } : null,
    })) : [],
  };
};
</script>`;
  const types = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.jpg': 'image/jpeg' };
  const server = createServer((req, res) => {
    const u = decodeURIComponent((req.url || '/').split('?')[0]);
    let p = null;
    if (u === '/') {
      res.setHeader('content-type', 'text/html');
      res.end(page);
      return;
    }
    if (u.startsWith('/pose/')) p = mp('pose/' + u.slice(6));
    else if (u.startsWith('/hands/')) p = mp('hands/' + u.slice(7));
    else if (u.startsWith('/f/')) p = join(dir, u.slice(3));
    if (!p || p.includes('..') || !existsSync(p) || !statSync(p).isFile()) {
      res.statusCode = 404;
      res.end('404');
      return;
    }
    res.setHeader('content-type', types[extname(p)] || 'application/octet-stream');
    res.end(readFileSync(p));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const pg = await browser.newPage();
  pg.on('pageerror', (e) => console.error('page:', e.message));
  await pg.goto(base + '/');
  await pg.evaluate(() => window.ready);

  // 4. analyse image par image
  const frames = [];
  const started = Date.now();
  for (let i = 0; i < todo.length; i++) {
    const { f, t } = todo[i];
    const r = await pg.evaluate((u) => window.analyse(u), `${base}/f/${f}`);
    frames.push({
      t: Math.round(t * 10) / 10,
      pose: r.pose ? r.pose.map(pt) : null,
      poseWorld: r.poseWorld ? r.poseWorld.map(pt) : null,
      hands: r.hands.map((h) => ({
        landmarks: h.landmarks.map(pt),
        world: h.world ? h.world.map(pt) : null,
        handedness: h.handedness,
      })),
    });
    if (i % 100 === 0) console.error(`  ${i}/${todo.length} (${Math.round((Date.now() - started) / 1000)} s)`);
  }
  await browser.close();
  server.close();
  if (!a.keep) rmSync(dir, { recursive: true, force: true });
  else console.error('images gardées dans', dir);

  const json = {
    video: basename(video),
    width: fw,
    height: fh,
    source: {
      width: info.width,
      height: info.height,
      frames: files.length,
      durationMs: Math.round(((stamps.at(-1) ?? 0) - t0) * 1000),
    },
    crop: {
      ...crop,
      note: 'zone caméra de l’enregistrement d’écran (barre d’état/boutons et barre du bas exclus) ; échelle uniforme vers width×height',
    },
    mirrorUndone: a.mirror,
    handednessConvention:
      'legacy @mediapipe/hands : étiquette pour une image MIROIR (selfie) ; image non retournée → inverser pour obtenir celle de tasks-vision',
    models: {
      pose: '@mediapipe/pose modelComplexity 1',
      hands: `@mediapipe/hands modelComplexity 1, maxNumHands ${a.hands}, minConf ${a.minConf}`,
    },
    frames,
  };
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, JSON.stringify(json));
  const nPose = frames.filter((f) => f.pose).length,
    nHand = frames.filter((f) => f.hands.length).length;
  console.error(`écrit ${out} : ${frames.length} images, pose ${nPose}, main ${nHand}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
