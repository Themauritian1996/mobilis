// Passage en privé, de bout en bout (Chromium, dist/) :
//  1. ancienne adresse (tools/ancienne-adresse) → transfert des données locales vers la nouvelle, liens patients conservés ;
//  2. service worker derrière une redirection /index.html → / (comportement de Cloudflare Pages) : l'app s'ouvre hors ligne ;
//  3. app chargée avec la CSP de www/_headers : aucune violation au démarrage.
//   npm run build && node tests/hosting.e2e.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const OLD = 'https://themauritian1996.github.io';
const NEW = 'https://mobilis-96a.pages.dev';
let chromium;
for (const base of [import.meta.url, '/opt/npm-tools/node_modules/']) {
  try { ({ chromium } = createRequire(base)('playwright')); break; } catch (_) {}
}
if (!chromium || !fs.existsSync(path.join(DIST, 'index.html'))) { console.log('Hébergement (bout en bout) : IGNORÉ — Playwright ou dist/ absent'); process.exit(0); }
const exe = process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
const csp = fs.readFileSync(path.join(DIST, '_headers'), 'utf8').match(/Content-Security-Policy: (.*)/)[1];
const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json', webmanifest: 'application/manifest+json', woff2: 'font/woff2', png: 'image/png', wasm: 'application/wasm' };
const type = (f) => TYPES[f.split('.').pop()] || 'application/octet-stream';

// Vrai serveur HTTPS local pour les deux adresses (certificat jetable) : rien ne part vers les sites réels, même pour le
// service worker, que l'interception de Playwright ne couvre pas partout.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mobilis-e2e-'));
const crt = path.join(tmp, 'c.pem'), keyf = path.join(tmp, 'k.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', keyf, '-out', crt], { stdio: 'ignore' });
const seen = new Set();
const server = https.createServer({ key: fs.readFileSync(keyf), cert: fs.readFileSync(crt) }, (rq, rs) => {
  const u = new URL(rq.url, `https://${rq.headers.host}`);
  seen.add(u.host);
  const send = (f, h = {}) => {
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { rs.writeHead(404); return rs.end(); }
    rs.writeHead(200, { 'Content-Type': type(f), 'Cache-Control': 'no-store', ...h });
    rs.end(fs.readFileSync(f));
  };
  if (u.origin === OLD) return send(path.join(ROOT, 'tools/ancienne-adresse', u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname));
  if (u.origin !== NEW) { rs.writeHead(502); return rs.end(); }
  if (u.pathname === '/Mobilis.apk') { rs.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive' }); return rs.end('APK'); }
  if (u.pathname === '/index.html') { rs.writeHead(308, { location: '/' }); return rs.end(); }
  send(path.join(DIST, u.pathname === '/' ? 'index.html' : u.pathname), { 'Content-Security-Policy': csp });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({
  executablePath: exe,
  args: ['--no-sandbox', '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP *:443 127.0.0.1:${server.address().port}`],
});
const ctx = await browser.newContext({ serviceWorkers: 'allow', locale: 'fr-CA', viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true });
const violations = [];
ctx.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) violations.push(m.text()); });

// 1a. aucun contenu local : le lien patient mène directement à la nouvelle adresse, code conservé
const page = await ctx.newPage();
await page.goto(`${OLD}/mobilis/#/rx/ABC234/fr`);
await page.waitForURL((u) => u.origin === NEW);
assert.equal(new URL(page.url()).hash.startsWith('#/rx/ABC234'), true, 'code du programme conservé');
// 1b. connexion Google de l'APK déjà installé
await page.goto(`${OLD}/mobilis/auth.html?app=1&lang=fr`);
await page.waitForURL((u) => u.origin === NEW && u.pathname === '/auth.html' && u.search === '?app=1&lang=fr');

// 1c. données locales : proposées au transfert, copiées, sans rien effacer de l'ancien côté
const c2 = await ctx.newPage();
await c2.goto(`${NEW}/transfert.html`);
await c2.evaluate(() => localStorage.clear());
await c2.goto(`${OLD}/mobilis/sw.js`);
const data = JSON.stringify({ profile: { name: 'Test' }, sessions: [{ id: 's1', date: 1 }], journal: [] });
await c2.evaluate(async (d) => {
  localStorage.setItem('mobilis.data.local', d);
  localStorage.setItem('autre-site', 'x');
  await new Promise((res) => { const r = indexedDB.open('mobilis-v2', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put('{"f":1,"col":"assessments","doc":{"id":"x"}}', 'mobilis.v2.local.assessments.x'); t.oncomplete = () => { r.result.close(); res(); }; }; });
}, data);
const transfer = async () => {
  await c2.goto(`${OLD}/mobilis/`);
  await c2.waitForSelector('#move', { state: 'visible' });
  const [pop] = await Promise.all([ctx.waitForEvent('page'), c2.click('#move')]);
  await c2.waitForFunction(() => /Terminé|impossible/.test(document.getElementById('s').textContent));
  const text = await c2.textContent('#s');
  return { pop, text };
};
const t1 = await transfer();
assert.match(t1.text, /Terminé/);
await t1.pop.waitForURL(`${NEW}/**`);
const probe = await ctx.newPage();
await probe.goto(`${NEW}/transfert.html`);
const got = await probe.evaluate(async () => ({
  data: localStorage.getItem('mobilis.data.local'), other: localStorage.getItem('autre-site'),
  rec: await new Promise((res) => { const r = indexedDB.open('mobilis-v2', 1); r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('mobilis.v2.local.assessments.x'); g.onsuccess = () => res(g.result); }; }),
}));
assert.equal(JSON.parse(got.data).sessions[0].id, 's1', 'séance transférée');
assert.equal(got.other, null, 'données étrangères non transférées');
assert.equal(got.rec, '{"f":1,"col":"assessments","doc":{"id":"x"}}', 'dossier clinique transféré');
// 1d. données déjà présentes à la nouvelle adresse : refus, rien n'est remplacé
await t1.pop.close();
await c2.goto(`${OLD}/mobilis/sw.js`);
await c2.evaluate(() => { localStorage.removeItem('mobilis.moved'); localStorage.setItem('mobilis.data.local', '{"profile":{"name":"Autre"}}'); });
const t2 = await transfer();
assert.match(t2.text, /impossible/);
const [dl] = await Promise.all([c2.waitForEvent('download'), c2.click('#save')]);
const file = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
assert.equal(file.app, 'mobilis-backup');
assert.deepEqual(file.records.docs, [{ col: 'assessments', doc: { id: 'x' } }], 'dossiers cliniques dans la copie de sauvegarde');
assert.equal(await probe.evaluate(() => JSON.parse(localStorage.getItem('mobilis.data.local')).sessions[0].id), 's1');

// 2. hors ligne derrière la redirection de /index.html
await page.goto(`${NEW}/`);
await page.evaluate(() => navigator.serviceWorker.ready.then(() => 1));
await page.waitForTimeout(500);
const red = await page.evaluate(async () => { const r = await caches.match(new URL('index.html', location.href).href); return r && { ok: r.ok, redirected: r.redirected }; });
assert.deepEqual(red, { ok: true, redirected: false }, 'copie hors ligne utilisable pour une navigation');
await page.reload(); // page contrôlée par le service worker
assert.equal(await page.evaluate(async () => { await (await fetch('/Mobilis.apk')).text(); await new Promise((r) => setTimeout(r, 300)); return !!(await caches.match('/Mobilis.apk')); }), false, 'APK jamais gardé en cache');
server.closeAllConnections();
await new Promise((r) => { server.close(r); server.closeAllConnections(); }); // plus de réseau
const off = await ctx.newPage();
await off.goto(`${NEW}/?hors-ligne=1`);
await off.waitForSelector('#app, main', { state: 'attached' });
assert.match(await off.title(), /Mobilis/);
assert.deepEqual(violations, [], 'aucune violation de la CSP');
await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('Hébergement (bout en bout) : OK');
