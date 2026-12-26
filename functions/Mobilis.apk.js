// Cloudflare Pages Function : GET /Mobilis.apk
// Sert l'APK de la dernière Release GitHub quand le dépôt est privé (les Releases d'un dépôt privé ne sont pas téléchargeables par lien).
// Secret Cloudflare requis : GITHUB_APK_TOKEN = jeton GitHub « fine-grained », dépôt mobilis seulement, permission « Contents : Read-only ».
// Le jeton ne quitte jamais le serveur : la redirection signée de GitHub est suivie ici, sans l'en-tête d'autorisation.
// Voir docs/hebergement-prive.md.

const REPO = 'Themauritian1996/mobilis';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const HEADERS = { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' };

const page = (status, fr, en) =>
  new Response(
    `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Mobilis</title><body style="font:18px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem"><h1 style="font-size:1.5rem">Mobilis</h1><p>${fr}</p><p lang="en">${en}</p><p><a href="/">Ouvrir Mobilis / Open Mobilis</a></p></body></html>`,
    { status, headers: { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8' } },
  );
const unavailable = (status) =>
  page(
    status,
    'Le téléchargement de l’application Android n’est pas disponible pour le moment. Tu peux utiliser Mobilis dans ton navigateur.',
    'The Android app download is not available right now. You can use Mobilis in your browser.',
  );

async function serve({ request, env = {} }) {
  const token = String(env.GITHUB_APK_TOKEN || '').trim();
  if (!token) return unavailable(503);
  const gh = (accept) => ({
    Accept: accept,
    Authorization: `Bearer ${token}`,
    'User-Agent': 'mobilis-pages',
    'X-GitHub-Api-Version': '2022-11-28',
  });
  try {
    const rel = await fetch(API, { headers: gh('application/vnd.github+json') });
    if (!rel.ok) {
      console.error('release', rel.status);
      return unavailable(502);
    }
    const asset = ((await rel.json()).assets || []).find((a) => a.name === 'Mobilis.apk');
    if (!asset) return unavailable(404);
    const headers = {
      ...HEADERS,
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': 'attachment; filename="Mobilis.apk"',
      'X-Content-Type-Options': 'nosniff',
    };
    if (request.method === 'HEAD') {
      return new Response(null, { headers: { ...headers, 'Content-Length': String(asset.size) } });
    }
    let file = await fetch(`https://api.github.com/repos/${REPO}/releases/assets/${Number(asset.id)}`, {
      headers: gh('application/octet-stream'),
      redirect: 'manual',
    });
    if (file.status >= 300 && file.status < 400) file = await fetch(file.headers.get('location'));
    if (!file.ok || !file.body) {
      console.error('asset', file.status);
      return unavailable(502);
    }
    const len = file.headers.get('content-length');
    if (len) headers['Content-Length'] = len;
    return new Response(file.body, { headers });
  } catch (e) {
    console.error('apk', String(e));
    return unavailable(502);
  }
}

export const onRequestGet = serve;
export const onRequestHead = serve;
