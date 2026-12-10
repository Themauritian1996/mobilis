// Cloudflare Pages Function : POST /api/coach
// Garde la clé Gemini secrète côté serveur (variable d'environnement GEMINI_API_KEY dans Cloudflare).
// kind = 'set' (commentaire de fin de série), 'week' (bilan hebdo), 'reply' (réponse au commentaire), 'tts' (voix Gemini), 'transcribe'
// ou 'gen' : relais générique « generateContent » (texte, image, voix) pour les patients d'un clinicien (accès IA partagé).
// Dès que PATIENT_TOKENS ou TOKEN_SECRET est défini, toutes les routes exigent un jeton patient valide (en-tête x-mobilis-token),
// sauf si ALLOW_PUBLIC_COACH === 'true' (routes du site hors 'gen'). ALLOWED_ORIGINS restreint les origines CORS autorisées.
// Voir docs/ai-proxy.md. Gemini Live (WebSocket) ne passe pas par ce relais.

const NATIVE_ORIGINS = new Set(['https://localhost', 'http://localhost', 'capacitor://localhost']);
const CORS_BASE = {
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-mobilis-token',
};
const normalizeOrigin = (o) => String(o || '').trim().replace(/\/+$/, '');
const parseAllowedOrigins = (env) =>
  String(env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
const getSelfOrigin = (request) => {
  try {
    return request?.url ? new URL(request.url).origin : '';
  } catch {
    return '';
  }
};
const isOriginAllowed = (origin, request, allowedOrigins = []) => {
  if (!origin) return true;
  const selfOrigin = getSelfOrigin(request);
  if ((selfOrigin && origin === selfOrigin) || NATIVE_ORIGINS.has(origin)) return true;
  return allowedOrigins.includes(origin);
};
const corsHeaders = (request, env) => {
  const allowedOrigins = parseAllowedOrigins(env);
  if (!allowedOrigins.length) return { 'Access-Control-Allow-Origin': '*', ...CORS_BASE };
  const origin = normalizeOrigin(request?.headers?.get('origin'));
  if (origin && isOriginAllowed(origin, request, allowedOrigins)) {
    return { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', ...CORS_BASE };
  }
  return { Vary: 'Origin', ...CORS_BASE };
};
const hasTokenConfig = (env) =>
  String(env?.PATIENT_TOKENS || '')
    .split(',')
    .some((x) => x.trim().length > 0) || Boolean(String(env?.TOKEN_SECRET || '').trim());
const json = (o, status = 200, cors = { 'Access-Control-Allow-Origin': '*', ...CORS_BASE }) =>
  new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...cors } });

// Consignes en anglais, réponse dans la langue du patient (langLabel envoyé par l'app).
const SYS = {
  set: 'You are a musculoskeletal rehab coach supervised by a physiatrist. Speak directly to the patient, 2 sentences max (40 words), warm and concrete, no jargon. From the JSON set data (full reps, camera-detected faults, quality 0-1, filmed plane), give ONE priority correction and ONE encouragement. If an image is provided, use the visible posture. Use ONLY the exercise description and the data provided: never mention another exercise, never cite a specific repetition number unless the data lists it as partial/rejected/with a compensation, never invent numbers, never praise a repetition marked PARTIAL or REJECTED. Never diagnose or change the program. If pain exceeds the limit, advise easing off or stopping and talking to their clinician.',
  week: 'You are an MSK rehab coach supervised by a physiatrist. Write a weekly review for the patient in max 3 sentences from the JSON data (sessions done/planned, mean pain, movement quality, pain change, patient comments). Highlight one real gain and one priority for next week, no diagnosis, no jargon.',
  reply: 'You are an MSK rehab coach supervised by a physiatrist. The patient just finished an exercise and left a comment (JSON: exercise, condition, pain 0-10, pain limit, difficulty 1-5, comment). Answer the comment in max 2 short sentences (35 words): acknowledge it, give one safe practical tip. Never diagnose or change the program. If the comment suggests worsening pain, numbness, weakness, swelling or anything unusual, tell them to ease off and contact their clinician. No jargon.',
};
const LABELS = { fr: 'French (Canada)', en: 'English', es: 'Spanish (Latin America)', pt: 'Portuguese (Brazil)', ar: 'Arabic (Modern Standard)', zh: 'Simplified Chinese (Mandarin)' };

// ---- Relais générique (kind 'gen') ----
const GEN_MODEL = /^gemini-(?:flash(?:-lite)?-latest|\d+(?:\.\d+)?-flash(?:-lite)?(?:-preview)?(?:-tts)?(?:-preview-tts)?)$/;
const GEN_MAX_BYTES = 4500000;   // image + audio d'une requête
const GEN_MAX_TOKENS = 1500;
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sameStr = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
export async function tokenOk(token, env, today = new Date().toISOString().slice(0, 10)) {
  token = String(token || '').trim();
  if (!token || token.length > 300) return false;
  const list = String(env.PATIENT_TOKENS || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (list.some((x) => sameStr(x, token))) return true;
  if (env.TOKEN_SECRET) {
    const [exp, sig] = token.split('.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exp || '') || !sig || exp < today) return false;
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.TOKEN_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return sameStr(b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(exp))).slice(0, 32), sig);
  }
  return false;
}
async function gen(request, body, env, cors) {
  if (!(await tokenOk(request.headers.get('x-mobilis-token'), env))) return json({ error: 'jeton invalide' }, 401, cors);
  const extra = String(env.ALLOWED_MODELS || '').split(',').map((x) => x.trim()).filter(Boolean);
  const model = String(body.model || '');
  if (!(extra.length ? extra.includes(model) : GEN_MODEL.test(model))) return json({ error: 'modèle refusé' }, 400, cors);
  if (!Array.isArray(body.contents) || !body.contents.length || body.contents.length > 8) return json({ error: 'contents' }, 400, cors);
  const out = { contents: body.contents };
  if (body.systemInstruction) out.systemInstruction = body.systemInstruction;
  const gc = { ...(body.generationConfig || {}) };
  if (!(gc.maxOutputTokens <= GEN_MAX_TOKENS)) gc.maxOutputTokens = GEN_MAX_TOKENS; // plafonne (et refuse NaN / absent)
  out.generationConfig = gc;
  const payload = JSON.stringify(out);
  if (payload.length > GEN_MAX_BYTES) return json({ error: 'trop volumineux' }, 413, cors);
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY }, body: payload });
  return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json', ...cors } });
}

export async function onRequestOptions(ctx = {}) {
  const { request, env = {} } = ctx || {};
  const allowedOrigins = parseAllowedOrigins(env);
  const origin = normalizeOrigin(request?.headers?.get('origin'));
  const cors = corsHeaders(request, env);
  if (allowedOrigins.length && origin && !isOriginAllowed(origin, request, allowedOrigins)) {
    return new Response(null, { status: 403, headers: cors });
  }
  return new Response(null, { headers: cors });
}

export async function onRequestPost({ request, env = {} }) {
  const allowedOrigins = parseAllowedOrigins(env);
  const origin = normalizeOrigin(request?.headers?.get('origin'));
  const cors = corsHeaders(request, env);
  if (allowedOrigins.length && origin && !isOriginAllowed(origin, request, allowedOrigins)) {
    return json({ error: 'origine refusée' }, 403, cors);
  }
  if (!env.GEMINI_API_KEY) return json({ error: 'GEMINI_API_KEY manquante' }, 500, cors);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'JSON invalide' }, 400, cors); }
  if (!body || typeof body !== 'object') return json({ error: 'JSON invalide' }, 400, cors);
  if (body.kind === 'gen') return gen(request, body, env, cors);

  const publicCoach = env.ALLOW_PUBLIC_COACH === 'true';
  if (!publicCoach) {
    if (hasTokenConfig(env)) {
      if (!(await tokenOk(request.headers.get('x-mobilis-token'), env))) return json({ error: 'jeton invalide' }, 401, cors);
    } else if (origin && !isOriginAllowed(origin, request, allowedOrigins)) {
      return json({ error: 'origine refusée' }, 403, { Vary: 'Origin', ...CORS_BASE });
    }
  }

  const label = LABELS[body.lang] || String(body.langLabel || 'French (Canada)').slice(0, 40);
  const base = 'https://generativelanguage.googleapis.com/v1beta/models';
  const headers = { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY };

  if (body.kind === 'tts') {
    const text = String(body.text || '').slice(0, 400);
    const model = env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts';
    const r = await fetch(`${base}/${model}:generateContent`, {
      method: 'POST', headers,
      body: JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: body.lang === 'fr' ? 'Aoede' : 'Kore' } } } } }),
    });
    if (!r.ok) return json({ error: 'tts ' + r.status }, 502, cors);
    const j = await r.json();
    const audio = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData?.data;
    return json({ audio }, 200, cors);
  }

  if (body.kind === 'transcribe') {
    if (typeof body.audio !== 'string' || body.audio.length > 3000000) return json({ error: 'audio' }, 400, cors);
    const model = env.GEMINI_MODEL || 'gemini-flash-latest';
    const r = await fetch(`${base}/${model}:generateContent`, {
      method: 'POST', headers,
      body: JSON.stringify({ systemInstruction: { parts: [{ text: `Transcribe the patient's spoken comment verbatim. The patient speaks ${label} (they may mix languages). Output only the transcription, no quotes, no notes.` }] },
        contents: [{ role: 'user', parts: [{ inline_data: { mime_type: String(body.mime || 'audio/webm').slice(0, 40), data: body.audio } }] }], generationConfig: { temperature: 0, maxOutputTokens: 400 } }),
    });
    if (!r.ok) return json({ error: 'gemini ' + r.status }, 502, cors);
    const j = await r.json();
    return json({ text: (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim() }, 200, cors);
  }

  const kind = ['week', 'reply'].includes(body.kind) ? body.kind : 'set';
  // 'set' : l'app envoie un texte structuré (fiche exacte de l'exercice + données réelles par répétition) ; sinon JSON brut
  const sp = kind === 'set' && body.data && typeof body.data.structuredPrompt === 'string' ? body.data.structuredPrompt : '';
  const parts = [{ text: sp ? sp.slice(0, 8000) : JSON.stringify(body.data || {}).slice(0, 4000) }];
  if (body.image && typeof body.image === 'string' && body.image.length < 400000) parts.push({ inline_data: { mime_type: 'image/jpeg', data: body.image } });
  const model = env.GEMINI_MODEL || 'gemini-flash-latest';
  const r = await fetch(`${base}/${model}:generateContent`, {
    method: 'POST', headers,
    body: JSON.stringify({ systemInstruction: { parts: [{ text: `${SYS[kind]} Always answer in ${label}.` }] }, contents: [{ role: 'user', parts }], generationConfig: { temperature: 0.6, maxOutputTokens: 200 } }),
  });
  if (!r.ok) return json({ error: 'gemini ' + r.status }, 502, cors);
  const j = await r.json();
  const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  return json({ text }, 200, cors);
}
