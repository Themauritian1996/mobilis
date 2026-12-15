// Page de connexion Google externe pour l'APK Android (ouverte dans le navigateur système, retour via ca.mobilis.app://auth).
import { CONFIG } from './config.js';

const m = await import('../vendor/firebase.js');
const t = document.getElementById('t');
const d = document.getElementById('d');
const go = document.getElementById('go');
const back = document.getElementById('back');
const err = document.getElementById('err');

const params = new URLSearchParams(location.search);
const en = params.get('lang') === 'en';
if (en) {
  document.documentElement.lang = 'en';
  t.textContent = 'Sign in to Mobilis';
  d.textContent = 'Choose your Google account. You will then return to the app.';
  go.textContent = 'Continue with Google';
  back.textContent = 'Return to Mobilis';
}

const app = m.initializeApp(CONFIG.firebase);
const auth = m.getAuth(app);
const provider = new m.GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

function done(result) {
  const cred = m.GoogleAuthProvider.credentialFromResult(result);
  if (!cred || !cred.idToken) throw new Error('no token');
  const url = 'ca.mobilis.app://auth#id_token=' + encodeURIComponent(cred.idToken);
  back.href = url;
  back.hidden = false;
  go.hidden = true;
  d.textContent = en
    ? 'Signed in. Tap the button to return to the app.'
    : 'Connexion réussie. Touche le bouton pour revenir dans l’application.';
  location.href = url;
}

function fail(e) {
  err.hidden = false;
  err.textContent = (en ? 'Sign-in failed: ' : 'Connexion impossible : ') + (e.code || e.message);
}

try {
  const r = await m.getRedirectResult(auth);
  if (r) done(r);
} catch (e) {
  fail(e);
}

go.onclick = async () => {
  try {
    done(await m.signInWithPopup(auth, provider));
  } catch (e) {
    if (String(e.code).includes('popup')) {
      try {
        await m.signInWithRedirect(auth, provider);
      } catch (e2) {
        fail(e2);
      }
    } else fail(e);
  }
};
