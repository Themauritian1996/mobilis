// Démarrage d'une série avec caméra (Chromium + caméra simulée), SANS les vrais modèles MediaPipe : le module
// vendor/mediapipe/vision_bundle.mjs est remplacé par un faux modèle (main ouverte fixe, ~25 ms par analyse, horodatages
// strictement croissants exigés comme le vrai). Les modèles réels (storage.googleapis.com) sont souvent inaccessibles
// depuis l'environnement d'intégration (proxy) : ce test vérifie la logique d'état, pas la précision du suivi.
//
//   npm run build && MOBILIS_WWW=dist node tests/session.e2e.mjs
//
// Vérifie :
//  1. modèle préchargé dès l'écran de préparation (avant « Démarrer la série »), chargé une seule fois ;
//  2. inférence d'échauffement (petite image vide) avant le compte à rebours ;
//  3. compte à rebours : bas d'écran = « Annuler » seul (plus de « Mode guidé (sans caméra) »), image déjà analysée ;
//  4. assistant de placement (pas de compte à rebours) : l'indicateur « Préparation de la caméra… » disparaît dès la
//     première image analysée et ne revient pas pendant la série ;
//  5. une seule boucle : cadence d'analyse ≤ plafond, pas plus de rappels requestAnimationFrame à la 2e série qu'à la 1re
//     (plus de boucles orphelines des schémas animés) ;
//  6. « Annuler » pendant le compte à rebours ramène à l'écran de préparation.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WWW = path.resolve(process.env.MOBILIS_WWW || path.join(HERE, '../dist'));
let chromium;
for (const base of [import.meta.url, '/opt/npm-tools/node_modules/']) {
  try {
    ({ chromium } = createRequire(base)('playwright'));
    break;
  } catch (_) {}
}
if (!chromium) {
  console.log('Séance (bout en bout) : IGNORÉ — Playwright non installé');
  process.exit(0);
}
if (!fs.existsSync(path.join(WWW, 'index.html'))) {
  console.log(`Séance (bout en bout) : IGNORÉ — ${WWW}/index.html absent (npm run build)`);
  process.exit(0);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(WWW, path.normalize(u === '/' ? '/index.html' : u));
  if (!f.startsWith(WWW)) {
    r.writeHead(403);
    return r.end();
  }
  fs.readFile(f, (e, d) => {
    if (e) {
      r.writeHead(404);
      return r.end();
    }
    r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    r.end(d);
  });
});
await new Promise((res) => server.listen(0, '127.0.0.1', res));
const ORIGIN = `http://127.0.0.1:${server.address().port}/index.html`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Faux MediaPipe : main droite ouverte, paume vers la caméra, au centre de l'image
const FAKE_MP = `
const log = (window.__mp = window.__mp || { creates: 0, createT: [], calls: [], lastTs: -1, errors: [] });
const hand = () => {
  const pts = [];
  const base = [[0.5,0.78],[0.42,0.72],[0.37,0.64],[0.34,0.57],[0.31,0.51],[0.44,0.55],[0.43,0.45],[0.43,0.39],[0.43,0.34],
    [0.5,0.54],[0.5,0.43],[0.5,0.36],[0.5,0.31],[0.56,0.55],[0.57,0.45],[0.57,0.39],[0.57,0.34],[0.62,0.58],[0.64,0.5],[0.65,0.45],[0.66,0.41]];
  for (const [x, y] of base) pts.push({ x, y, z: 0 });
  return pts;
};
const busy = (ms) => { const t = performance.now(); while (performance.now() - t < ms) {} };
function model(kind) {
  return {
    detectForVideo(src, ts) {
      if (!(ts > log.lastTs)) { log.errors.push('timestamp ' + ts + ' <= ' + log.lastTs); throw new Error('Packet timestamp mismatch'); }
      log.lastTs = ts;
      log.calls.push({ t: performance.now(), w: src.width || src.videoWidth || 0, kind });
      busy(25);
      if (kind === 'hand') {
        const lm = hand();
        return { landmarks: [lm], worldLandmarks: [lm.map((p) => ({ x: (p.x - 0.5) * 0.1, y: (p.y - 0.5) * 0.1, z: 0 }))], handedness: [[{ categoryName: 'Right', score: 0.95 }]] };
      }
      return { landmarks: [], worldLandmarks: [] };
    },
  };
}
export const FilesetResolver = { forVisionTasks: async () => ({}) };
const make = (kind) => ({ createFromOptions: async () => { log.creates++; log.createT.push(performance.now()); await new Promise((r) => setTimeout(r, 300)); return model(kind); } });
export const HandLandmarker = make('hand');
export const PoseLandmarker = make('pose');
`;

let fails = 0;
const ok = (c, msg, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok ' : 'ÉCHEC'} ${msg}${detail ? ' — ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
try {
  async function open(exercise, { place }) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, permissions: ['camera'], serviceWorkers: 'block' });
    await ctx.route('**/vendor/mediapipe/vision_bundle.mjs', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_MP }));
    await ctx.route('**/*.task', (r) => r.fulfill({ status: 200, contentType: 'application/octet-stream', body: 'x' }));
    await ctx.route((u) => !u.href.startsWith('http://127.0.0.1'), (r) => r.abort());
    await ctx.addInitScript(({ exercise }) => {
      localStorage.setItem('mobilis.localUser', JSON.stringify({ uid: 'local', local: true, name: '' }));
      localStorage.setItem('mobilis.settings', JSON.stringify({ selfView: true, guides: false, countAloud: false, vibrate: false, voice: 'off', liveAI: false }));
      localStorage.setItem('mobilis.data.local', JSON.stringify({ profile: { role: 'patient', pathology: 'lateral_epicondylalgia', lang: 'fr', side: 'R', sides: { [exercise]: 'R' }, levels: {}, days: [1, 3, 5], painBase: 2 }, sessions: [], journal: [] }));
      try { window.speechSynthesis.speak = () => {}; } catch (_) {}
      // nombre de rappels requestAnimationFrame par image affichée (boucles concurrentes)
      window.__raf = { perFrame: [] };
      const raf = window.requestAnimationFrame.bind(window);
      let pending = 0;
      let counting = false;
      window.requestAnimationFrame = (cb) => {
        pending++;
        if (!counting) {
          counting = true;
          raf(() => { window.__raf.perFrame.push(pending); pending = 0; counting = false; });
        }
        return raf(cb);
      };
    }, { exercise });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${ORIGIN}${place ? '' : '?noplace'}#/train/${exercise}`);
    await page.waitForSelector('.train [data-t="go"]', { timeout: 20000 });
    return { ctx, page, errors };
  }
  const st = (page) =>
    page.evaluate(() => {
      const r = document.querySelector('.train');
      const vis = (s) => { const e = r.querySelector(s); return !!e && !e.hidden; };
      const c = r.querySelector('.center-msg');
      return {
        prep: !c.hidden && !!c.querySelector('.spinner'),
        bignum: !!c.querySelector('.bignum'),
        guided: vis('[data-t="guided"]'),
        cancel: vis('[data-t="cancel"]'),
        pause: vis('[data-t="pause"]'),
        end: vis('[data-t="end"]'),
        setup: vis('.setup'),
        ticks: r.__overlay().ticks,
        drawn: !!r.__overlay().drawn,
        mp: { creates: window.__mp?.creates || 0, calls: (window.__mp?.calls || []).length, first: window.__mp?.calls?.[0] || null, errors: window.__mp?.errors || [] },
      };
    });

  console.log('Compte à rebours (pouce, sans placement)');
  {
    const { ctx, page, errors } = await open('thumb_opp', { place: false });
    await sleep(800);
    let s = await st(page);
    ok(s.mp.creates === 1, 'modèle préchargé dès l’écran de préparation', `${s.mp.creates} création(s) avant « Démarrer »`);
    ok(s.guided && !s.cancel, 'écran de préparation : « Mode guidé (sans caméra) » proposé');
    await page.click('.train [data-t="go"]');
    let cd = null;
    for (let i = 0; i < 80 && !cd; i++) {
      s = await st(page);
      if (s.bignum) cd = s;
      else await sleep(50);
    }
    ok(!!cd, 'compte à rebours affiché');
    if (cd) {
      ok(!cd.guided && cd.cancel && !cd.pause && !cd.end, 'compte à rebours : « Annuler » seul en bas', JSON.stringify({ guided: cd.guided, cancel: cd.cancel, pause: cd.pause, end: cd.end }));
      ok(!cd.prep, 'compte à rebours : plus d’indicateur de préparation');
      ok(cd.mp.first && cd.mp.first.w === 64, 'inférence d’échauffement (image 64 px) avant la première image de la caméra', JSON.stringify(cd.mp.first));
      await sleep(600);
      const s2 = await st(page);
      ok(s2.ticks > cd.ticks && s2.drawn, 'pendant le compte à rebours, l’image affichée est déjà l’image analysée (même boucle qu’en série)', `${cd.ticks} → ${s2.ticks} analyses`);
    }
    ok((await st(page)).mp.creates === 1, 'modèle chargé une seule fois (préchargement + démarrage)');
    // série
    await page.waitForFunction(() => !document.querySelector('.train .bignum') && !document.querySelector('.train [data-t="end"]').hidden, null, { timeout: 10000 });
    s = await st(page);
    ok(s.pause && s.end && !s.guided && !s.cancel, 'série : Pause + Terminer la série');
    const a = await st(page);
    const t0 = Date.now();
    await sleep(2000);
    const b = await st(page);
    const hz = (b.mp.calls - a.mp.calls) / ((Date.now() - t0) / 1000);
    ok(hz > 3 && hz <= 20.5, 'une seule boucle d’analyse (cadence ≤ plafond de 18/s)', `${hz.toFixed(1)} analyses/s`);
    ok(b.mp.errors.length === 0, 'horodatages strictement croissants', b.mp.errors.slice(0, 2).join(' | '));
    ok(errors.length === 0, 'aucune erreur dans la page', errors.slice(0, 2).join(' | '));
    await ctx.close();
  }

  console.log('Annuler pendant le compte à rebours');
  {
    const { ctx, page } = await open('thumb_opp', { place: false });
    await page.click('.train [data-t="go"]');
    await page.waitForSelector('.train .bignum', { timeout: 10000 });
    const clicked = await page
      .click('.train [data-t="cancel"]', { timeout: 2000 })
      .then(() => true)
      .catch(() => false);
    ok(clicked, '« Annuler » cliquable pendant le compte à rebours');
    await sleep(3200);
    const s = await st(page);
    ok(s.setup && s.guided && !s.cancel && !s.end && !s.bignum, '« Annuler » : retour à l’écran de préparation, aucune série lancée');
    await ctx.close();
  }

  console.log('Assistant de placement (poignet, 1re série) : indicateur retiré dès la première image analysée');
  {
    const { ctx, page, errors } = await open('wrist_rom', { place: true });
    await page.click('.train [data-t="go"]');
    let seenPrep = false;
    let cleared = false;
    for (let i = 0; i < 100 && !cleared; i++) {
      const s = await st(page);
      if (s.prep) seenPrep = true;
      if (!s.prep && s.ticks > 0) cleared = true;
      else await sleep(30);
    }
    ok(seenPrep, 'indicateur « Préparation de la caméra… » affiché pendant l’ouverture');
    ok(cleared, 'indicateur retiré dès la première image analysée');
    let back = 0;
    for (let i = 0; i < 20; i++) {
      if ((await st(page)).prep) back++;
      await sleep(100);
    }
    const s = await st(page);
    ok(back === 0 && s.ticks > 10, 'l’indicateur ne revient pas pendant la série (placement, suivi en cours)', `${s.ticks} analyses`);
    ok(s.pause && s.end && !s.guided, 'placement : Pause + Terminer la série');
    // 2e lancement de la série (« Refaire ») : pas plus de rappels d'animation qu'au 1er (pas de boucle orpheline)
    const perFrame = async () => {
      await page.evaluate(() => (window.__raf.perFrame.length = 0));
      await sleep(1500);
      const a = await page.evaluate(() => window.__raf.perFrame.slice(5));
      a.sort((x, y) => x - y);
      return a[a.length >> 1] || 0;
    };
    const n1 = await perFrame();
    await page.click('.train [data-t="end"]');
    await page.waitForSelector('[data-e="redo"]', { timeout: 8000 });
    await page.click('[data-e="redo"]');
    await page.waitForSelector('.train [data-t="go"]', { timeout: 8000 });
    await page.click('.train [data-t="go"]');
    await page.waitForFunction(() => !document.querySelector('.train [data-t="end"]').hidden && document.querySelector('.train').__overlay().ticks > 5, null, { timeout: 10000 });
    const n2 = await perFrame();
    ok(n2 <= n1, 'série relancée : pas de boucle d’animation supplémentaire', `${n1} → ${n2} rappels requestAnimationFrame par image`);
    const s3 = await st(page);
    ok(!s3.prep, '2e série : pas d’indicateur de préparation pendant la série');
    ok(errors.length === 0, 'aucune erreur dans la page', errors.slice(0, 2).join(' | '));
    await ctx.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(fails ? `\nSéance (bout en bout) : ${fails} ÉCHEC(S)` : '\nSéance (bout en bout) : OK');
process.exit(fails ? 1 : 0);
