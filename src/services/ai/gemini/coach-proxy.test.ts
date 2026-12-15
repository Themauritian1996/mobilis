import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestOptions, onRequestPost, tokenOk } from '../../../../functions/api/coach.js';
import { CONFIG } from '../../../platform/assets.ts';
import { callProxy } from './index.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

interface CoachEnv {
  GEMINI_API_KEY?: string;
  PATIENT_TOKENS?: string;
  TOKEN_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  ALLOW_PUBLIC_COACH?: string;
  ALLOWED_MODELS?: string;
  GEMINI_MODEL?: string;
  GEMINI_TTS_MODEL?: string;
}

const ROUTES: readonly { readonly kind: string; readonly payload: Record<string, unknown> }[] = [
  { kind: 'tts', payload: { kind: 'tts', text: 'Bravo', lang: 'fr' } },
  { kind: 'transcribe', payload: { kind: 'transcribe', audio: 'AAAA', mime: 'audio/webm', lang: 'fr' } },
  { kind: 'set', payload: { kind: 'set', data: { reps: 5 }, lang: 'fr' } },
  { kind: 'week', payload: { kind: 'week', data: { sessions: 3 }, lang: 'fr' } },
  { kind: 'reply', payload: { kind: 'reply', data: { comment: 'Bien' }, lang: 'fr' } },
];

const signToken = (exp: string, secret: string): string =>
  `${exp}.${createHmac('sha256', secret).update(exp).digest('base64url').slice(0, 32)}`;

const makeUpstreamResponse = (kind?: string): Response => {
  if (kind === 'tts') {
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: 'UklGRg==' } }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Réponse OK' }] } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};

const postCoach = (
  body: Record<string, unknown>,
  env: CoachEnv,
  opts: { token?: string; origin?: string; url?: string } = {},
): Promise<Response> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers['x-mobilis-token'] = opts.token;
  if (opts.origin) headers['Origin'] = opts.origin;
  const request = new Request(opts.url ?? 'https://mobilis.pages.dev/api/coach', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return onRequestPost({ request, env });
};

describe('relais Cloudflare functions/api/coach.js — authentification et origines', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async (_url: string, init?: { body?: string }) => {
      const parsed = init?.body
        ? (JSON.parse(init.body) as { generationConfig?: { responseModalities?: string[] } })
        : null;
      const isTts = parsed?.generationConfig?.responseModalities?.includes('AUDIO') ?? false;
      return makeUpstreamResponse(isTts ? 'tts' : 'text');
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(ROUTES)('exige un jeton PATIENT_TOKENS sur la route $kind', async ({ payload }) => {
    const env: CoachEnv = { GEMINI_API_KEY: 'G', PATIENT_TOKENS: 'tok-a, tok-b' };

    const withoutToken = await postCoach(payload, env);
    expect(withoutToken.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();

    const wrongToken = await postCoach(payload, env, { token: 'mauvais' });
    expect(wrongToken.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();

    const validToken = await postCoach(payload, env, { token: 'tok-b' });
    expect(validToken.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(ROUTES)('exige un jeton HMAC TOKEN_SECRET sur la route $kind', async ({ payload }) => {
    const env: CoachEnv = { GEMINI_API_KEY: 'G', TOKEN_SECRET: 'mon-secret' };

    const missing = await postCoach(payload, env);
    expect(missing.status).toBe(401);

    const expired = await postCoach(payload, env, { token: signToken('2001-01-01', 'mon-secret') });
    expect(expired.status).toBe(401);

    const valid = await postCoach(payload, env, { token: signToken('2099-01-01', 'mon-secret') });
    expect(valid.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('autorise les routes du site sans jeton si ALLOW_PUBLIC_COACH=true mais garde gen fermé', async () => {
    const env: CoachEnv = { GEMINI_API_KEY: 'G', PATIENT_TOKENS: 'tok-a', ALLOW_PUBLIC_COACH: 'true' };

    for (const { payload } of ROUTES) {
      const res = await postCoach(payload, env);
      expect(res.status).toBe(200);
    }

    const genRes = await postCoach(
      { kind: 'gen', model: 'gemini-flash-lite-latest', contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      env,
    );
    expect(genRes.status).toBe(401);
  });

  it('conserve Access-Control-Allow-Origin: * quand ALLOWED_ORIGINS est absent', async () => {
    const env: CoachEnv = { GEMINI_API_KEY: 'G', PATIENT_TOKENS: 'tok-a' };
    const res = await postCoach({ kind: 'set', data: { reps: 5 } }, env, { token: 'tok-a' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const opt = await onRequestOptions();
    expect(opt.status).toBe(200);
    expect(opt.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('filtre ALLOWED_ORIGINS, reflète l’origine autorisée avec Vary: Origin et refuse les autres en 403', async () => {
    const env: CoachEnv = {
      GEMINI_API_KEY: 'G',
      PATIENT_TOKENS: 'tok-a',
      ALLOWED_ORIGINS: 'https://mobilis.app, https://clinique.ca/',
    };

    const allowedOrigins = [
      'https://mobilis.app',
      'https://clinique.ca',
      'https://mobilis.pages.dev', // même origine
      'https://localhost', // APK Capacitor
      'http://localhost',
      'capacitor://localhost',
    ];

    for (const origin of allowedOrigins) {
      const res = await postCoach({ kind: 'set', data: { reps: 3 } }, env, { token: 'tok-a', origin });
      expect(res.status, origin).toBe(200);
      expect(res.headers.get('Access-Control-Allow-Origin'), origin).toBe(origin);
      expect(res.headers.get('Vary'), origin).toBe('Origin');

      const opt = await onRequestOptions({
        request: new Request('https://mobilis.pages.dev/api/coach', { method: 'OPTIONS', headers: { Origin: origin } }),
        env,
      });
      expect(opt.status, `OPTIONS ${origin}`).toBe(200);
      expect(opt.headers.get('Access-Control-Allow-Origin'), `OPTIONS ${origin}`).toBe(origin);
      expect(opt.headers.get('Vary'), `OPTIONS ${origin}`).toBe('Origin');
    }

    fetchMock.mockClear();
    const evilPost = await postCoach({ kind: 'set', data: { reps: 3 } }, env, {
      token: 'tok-a',
      origin: 'https://evil.example',
    });
    expect(evilPost.status).toBe(403);
    expect(evilPost.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(evilPost.headers.get('Vary')).toBe('Origin');
    expect(fetchMock).not.toHaveBeenCalled();

    const evilOpt = await onRequestOptions({
      request: new Request('https://mobilis.pages.dev/api/coach', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
      env,
    });
    expect(evilOpt.status).toBe(403);
    expect(evilOpt.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(evilOpt.headers.get('Vary')).toBe('Origin');
  });

  it('refuse en 403 une origine tierce sur les routes du site sans jeton configuré (sauf ALLOW_PUBLIC_COACH=true)', async () => {
    const env: CoachEnv = { GEMINI_API_KEY: 'G' };

    for (const { payload } of ROUTES) {
      const blocked = await postCoach(payload, env, { origin: 'https://evil.example' });
      expect(blocked.status).toBe(403);
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // gen reste fermé en 401
    const genBlocked = await postCoach(
      { kind: 'gen', model: 'gemini-flash-lite-latest', contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
      env,
      { origin: 'https://mobilis.pages.dev' },
    );
    expect(genBlocked.status).toBe(401);

    // Même origine et origines APK acceptées sans jeton configuré
    for (const origin of [
      'https://mobilis.pages.dev',
      'https://localhost',
      'http://localhost',
      'capacitor://localhost',
    ]) {
      const ok = await postCoach({ kind: 'reply', data: { comment: 'ok' } }, env, { origin });
      expect(ok.status, origin).toBe(200);
    }

    // ALLOW_PUBLIC_COACH=true autorise aussi une origine tierce si ALLOWED_ORIGINS n’est pas défini
    const publicRes = await postCoach(
      { kind: 'set', data: { reps: 5 } },
      { GEMINI_API_KEY: 'G', ALLOW_PUBLIC_COACH: 'true' },
      { origin: 'https://tiers.example' },
    );
    expect(publicRes.status).toBe(200);
  });

  it('tokenOk valide les jetons de liste et les jetons signés', async () => {
    expect(await tokenOk('abc', { PATIENT_TOKENS: 'abc,def' })).toBe(true);
    expect(await tokenOk('xyz', { PATIENT_TOKENS: 'abc,def' })).toBe(false);
    expect(await tokenOk(signToken('2099-12-31', 's'), { TOKEN_SECRET: 's' }, '2026-12-10')).toBe(true);
    expect(await tokenOk(signToken('2025-01-01', 's'), { TOKEN_SECRET: 's' }, '2026-12-10')).toBe(false);
  });
});

describe('client callProxy — envoi de x-mobilis-token', () => {
  const mem: Record<string, string> = {};
  const originalEndpoint = CONFIG.coachEndpoint;

  beforeEach(() => {
    for (const k of Object.keys(mem)) Reflect.deleteProperty(mem, k);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem[k] ?? null,
      setItem: (k: string, v: string) => void (mem[k] = v),
      removeItem: (k: string) => void Reflect.deleteProperty(mem, k),
    });
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { language: 'fr', onLine: true });
    vi.stubGlobal('document', { documentElement: {} });
    (CONFIG as { coachEndpoint: string }).coachEndpoint = '/api/coach';
  });

  afterEach(() => {
    (CONFIG as { coachEndpoint: string }).coachEndpoint = originalEndpoint;
    vi.unstubAllGlobals();
  });

  it('ajoute x-mobilis-token quand aiProxy() expose un jeton', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ text: 'Super série !' }) }));
    vi.stubGlobal('fetch', fetchMock);
    mem['mobilis.settings'] = JSON.stringify({
      sharedAI: { proxy: 'https://r.example/api/coach', token: 'jeton-patient-42' },
    });

    const out = await callProxy({ kind: 'set', data: { reps: 10 } });
    expect(out).toBe('Super série !');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(init.headers['x-mobilis-token']).toBe('jeton-patient-42');
  });

  it('n’envoie pas x-mobilis-token sans jeton de relais', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ text: 'OK' }) }));
    vi.stubGlobal('fetch', fetchMock);
    mem['mobilis.settings'] = JSON.stringify({});

    const out = await callProxy({ kind: 'week', data: {} });
    expect(out).toBe('OK');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(init.headers['x-mobilis-token']).toBeUndefined();
  });
});

describe('sécurité web : CSP active et zéro script inline dans www/index.html', () => {
  it('firebase.json active Content-Security-Policy sans script-src unsafe-inline', () => {
    const raw = fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8');
    const cfg = JSON.parse(raw) as {
      hosting: { headers: { source: string; headers: { key: string; value: string }[] }[] };
    };
    const globalHeaders = cfg.hosting.headers.find((h) => h.source === '**')?.headers ?? [];
    expect(globalHeaders.find((h) => h.key === 'Content-Security-Policy-Report-Only')).toBeUndefined();

    const csp = globalHeaders.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    expect(csp.length).toBeGreaterThan(0);

    const directives = new Map(
      csp
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [name = '', ...values] = part.split(/\s+/);
          return [name, values.join(' ')] as const;
        }),
    );

    const scriptSrc = directives.get('script-src') ?? '';
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");

    const styleSrc = directives.get('style-src') ?? '';
    expect(styleSrc).toContain("'unsafe-inline'");
  });

  it('www/index.html ne contient aucun script inline et charge js/boot.js pré-caché dans www/sw.js', () => {
    const html = fs.readFileSync(path.join(ROOT, 'www/index.html'), 'utf8');
    const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scriptTags.length).toBeGreaterThanOrEqual(2);

    for (const [, attrs = '', content = ''] of scriptTags) {
      expect(attrs).toMatch(/\bsrc=["'][^"']+["']/i);
      expect(content.trim()).toBe('');
    }

    expect(html).toContain('<script src="js/boot.js"></script>');
    expect(fs.existsSync(path.join(ROOT, 'www/js/boot.js'))).toBe(true);

    const authHtml = fs.readFileSync(path.join(ROOT, 'www/auth.html'), 'utf8');
    const authScripts = [...authHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(authScripts.length).toBeGreaterThanOrEqual(1);
    for (const [, attrs = '', content = ''] of authScripts) {
      expect(attrs).toMatch(/\bsrc=["'][^"']+["']/i);
      expect(content.trim()).toBe('');
    }
    expect(authHtml).toContain('<script type="module" src="js/auth-apk.js"></script>');
    expect(fs.existsSync(path.join(ROOT, 'www/js/auth-apk.js'))).toBe(true);

    const onboarding = fs.readFileSync(path.join(ROOT, 'src/ui/views/onboarding.ts'), 'utf8');
    expect(onboarding).not.toMatch(/\bonclick=/i);

    const sw = fs.readFileSync(path.join(ROOT, 'www/sw.js'), 'utf8');
    const coreMatch = sw.match(/const CORE = \[([\s\S]*?)\];/);
    expect(coreMatch).not.toBeNull();
    expect(coreMatch?.[1]).toContain("'js/boot.js'");
  });
});
