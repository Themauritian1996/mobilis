import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet, onRequestHead } from '../../functions/Mobilis.apk.js';
import { CONFIG } from './assets.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f: string): string => fs.readFileSync(path.join(ROOT, f), 'utf8');
const URL_APK = 'https://mobilis-96a.pages.dev/Mobilis.apk';
const env = { GITHUB_APK_TOKEN: 'jeton-secret' };

afterEach(() => vi.unstubAllGlobals());

describe('hébergement par lien (dépôt privé)', () => {
  it('Cloudflare et Firebase servent la même CSP, sans indexation', () => {
    const headers = read('www/_headers');
    const fb = (
      JSON.parse(read('firebase.json')) as {
        hosting: { headers: { source: string; headers: { key: string; value: string }[] }[] };
      }
    ).hosting.headers.find((h) => h.source === '**')?.headers;
    const csp = fb?.find((h) => h.key === 'Content-Security-Policy')?.value;
    expect(csp).toBeTruthy();
    expect(headers).toContain(`Content-Security-Policy: ${csp}`);
    expect(headers).toContain('X-Robots-Tag: noindex');
    // La fenêtre de connexion Google de Firebase charge ce script : sans lui, la connexion échoue.
    expect(csp).toMatch(/script-src [^;]*https:\/\/apis\.google\.com/);
    // Limite de Cloudflare Pages : 2 000 caractères par ligne.
    expect(Math.max(...headers.split('\n').map((l) => l.length))).toBeLessThan(2000);
  });

  it("l'app et les pages de l'ancienne adresse pointent vers la même nouvelle adresse", () => {
    expect(CONFIG.siteUrl).not.toContain('github.io');
    expect(read('tools/ancienne-adresse/mobilis/ancienne-adresse.js')).toContain(`'${CONFIG.siteUrl}'`);
    expect(read('tools/ancienne-adresse/mobilis/auth.html')).toContain(`${CONFIG.siteUrl}/auth.html`);
  });
});

describe('téléchargement de l’APK (functions/Mobilis.apk.js)', () => {
  it('sans jeton : message clair, aucun appel à GitHub', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    const r = await onRequestGet({ request: new Request(URL_APK), env: {} });
    expect(r.status).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });

  it('sert la dernière release sans transmettre le jeton au stockage de GitHub', async () => {
    const f = vi.fn(async (url: string) => {
      if (url.endsWith('/releases/latest'))
        return Response.json({ assets: [{ name: 'Mobilis.apk', id: 42, size: 3 }] });
      if (url.endsWith('/assets/42'))
        return new Response(null, { status: 302, headers: { location: 'https://stockage.example/x' } });
      return new Response('APK', { headers: { 'content-length': '3' } });
    });
    vi.stubGlobal('fetch', f);
    const r = await onRequestGet({ request: new Request(URL_APK), env });
    expect(await r.text()).toBe('APK');
    expect(r.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect(r.headers.get('content-length')).toBe('3');
    const last = f.mock.calls.at(-1) as unknown[];
    expect(last[0]).toBe('https://stockage.example/x');
    expect(last[1]).toBeUndefined();
    const head = await onRequestHead({ request: new Request(URL_APK, { method: 'HEAD' }), env });
    expect(head.headers.get('content-length')).toBe('3');
  });

  it('jeton expiré : page lisible, sans détail technique ni jeton', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Bad credentials', { status: 401 })),
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await onRequestGet({ request: new Request(URL_APK), env });
    expect(r.status).toBe(502);
    expect(await r.text()).not.toMatch(/jeton-secret|Bad credentials/);
  });
});
