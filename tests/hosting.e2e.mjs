// Passage en privé, de bout en bout (Chromium, dist/) :
//  1. ancienne adresse (tools/ancienne-adresse) → transfert des données locales vers la nouvelle, liens patients conservés ;
//  2. service worker derrière une redirection /index.html → / (comportement de Cloudflare Pages) : l'app s'ouvre hors ligne ;
//  3. app chargée avec la CSP de www/_headers : aucune violation au démarrage.
//   npm run build && node tests/hosting.e2e.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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

let offline = false;
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ serviceWorkers: 'allow', locale: 'fr-CA', viewport: { width: 390, height: 844 } });
await ctx.route('**/*', (route) => {
  const u = new URL(route.request().url());
  if (offline) return route.abort('internetdisconnected');
  if (u.origin === OLD) {
    const f = path.join(ROOT, 'tools/ancienne-adresse', u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname);
    return fs.existsSync(f) ? route.fulfill({ body: fs.readFileSync(f), contentType: type(f) }) : route.fulfill({ status: 404, body: '' });
  }
  if (u.origin === NEW) {
    if (u.pathname === '/index.html') return route.fulfill({ status: 308, headers: { location: '/' } });
    const f = path.join(DIST, u.pathname === '/' ? 'index.html' : u.pathname);
    if (!fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ body: fs.readFileSync(f), contentType: type(f), headers: { 'Content-Security-Policy': csp } });
  }
  return route.abort();
});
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
  await new Promise((res) => { const r = indexedDB.open('mobilis-v2', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put('{"a":1}', 'mobilis.v2.local.x'); t.oncomplete = () => { r.result.close(); res(); }; }; });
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
  rec: await new Promise((res) => { const r = indexedDB.open('mobilis-v2', 1); r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('mobilis.v2.local.x'); g.onsuccess = () => res(g.result); }; }),
}));
assert.equal(JSON.parse(got.data).sessions[0].id, 's1', 'séance transférée');
assert.equal(got.other, null, 'données étrangères non transférées');
assert.equal(got.rec, '{"a":1}', 'dossier clinique transféré');
// 1d. données déjà présentes à la nouvelle adresse : refus, rien n'est remplacé
await t1.pop.close();
await c2.goto(`${OLD}/mobilis/sw.js`);
await c2.evaluate(() => { localStorage.removeItem('mobilis.moved'); localStorage.setItem('mobilis.data.local', '{"profile":{"name":"Autre"}}'); });
const t2 = await transfer();
assert.match(t2.text, /impossible/);
assert.equal(await probe.evaluate(() => JSON.parse(localStorage.getItem('mobilis.data.local')).sessions[0].id), 's1');

// 2. hors ligne derrière la redirection de /index.html
await page.goto(`${NEW}/`);
await page.evaluate(() => navigator.serviceWorker.ready.then(() => 1));
await page.waitForTimeout(500);
const red = await page.evaluate(async () => { const r = await caches.match(new URL('index.html', location.href).href); return r && { ok: r.ok, redirected: r.redirected }; });
assert.deepEqual(red, { ok: true, redirected: false }, 'copie hors ligne utilisable pour une navigation');
offline = true;
const off = await ctx.newPage();
await off.goto(`${NEW}/?hors-ligne=1`);
await off.waitForSelector('#app, main', { state: 'attached' });
assert.match(await off.title(), /Mobilis/);
assert.deepEqual(violations, [], 'aucune violation de la CSP');
await browser.close();
console.log('Hébergement (bout en bout) : OK');
