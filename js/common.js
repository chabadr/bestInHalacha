import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import {
  getAuth, connectAuthEmulator, onAuthStateChanged, signOut,
  signInWithCustomToken, GoogleAuthProvider, signInWithPopup
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js";
import { getFirestore, connectFirestoreEmulator } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";
import { getFunctions, connectFunctionsEmulator, httpsCallable } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-functions.js";
import { firebaseConfig, USE_EMULATORS, isConfigured, REGION, DATABASE } from "./config.js";

// Keep in sync with CLASSES in functions/logic.js and validCls() in firestore.rules.
export const GRADES = ['ד', 'ה', 'ו'];
export const CLASSES = ['ד1', 'ד2', 'ה1', 'ה2', 'ו1', 'ו2'];

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, DATABASE);
export const functions = getFunctions(app, REGION);

if (USE_EMULATORS){
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
}

export { onAuthStateChanged, signOut, signInWithCustomToken };

export function notConfiguredBanner(){
  if (isConfigured) return;
  const div = document.createElement('div');
  div.className = 'msg error';
  div.textContent = 'האתר עוד לא מחובר ל-Firebase (צריך למלא את js/config.js).';
  document.body.prepend(div);
}

// Calls a Cloud Function. Errors come back with a Hebrew message from the server.
export async function call(name, data){
  try {
    const res = await httpsCallable(functions, name)(data || {});
    return res.data;
  } catch (e){
    const msg = e && e.message && /[\u0590-\u05FF]/.test(e.message) ? e.message : 'משהו השתבש. כדאי לבדוק את החיבור לאינטרנט ולנסות שוב.';
    const err = new Error(msg);
    err.code = e && e.code;
    throw err;
  }
}

export async function googleSignIn(){
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}

// Resolves once with the signed-in user (or null) and their token claims.
export function currentUser(){
  return new Promise((resolve) => {
    const stop = onAuthStateChanged(auth, async (user) => {
      stop();
      if (!user) return resolve({ user: null, claims: {} });
      const t = await user.getIdTokenResult();
      resolve({ user, claims: t.claims });
    });
  });
}

export function normalizePhone(raw){
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('972')) d = '0' + d.slice(3);
  return /^05\d{8}$/.test(d) ? d : '';
}

export function formatPhone(p){
  return p && p.length === 10 ? p.slice(0, 3) + '-' + p.slice(3) : (p || '');
}

export function fillClassSelect(select, placeholder = 'בחר כיתה'){
  select.innerHTML = `<option value="">${placeholder}</option>` +
    CLASSES.map(c => `<option value="${c}">${c[0]}'${c[1]}</option>`).join('');
}

export function classLabel(cls){
  return cls ? `${cls[0]}'${cls.slice(1)}` : '';
}

export function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function showMsg(el, text, kind = 'error'){
  el.textContent = text || '';
  el.className = 'msg ' + kind;
  el.hidden = !text;
}

export function setBusy(button, busy, busyText){
  if (busy){
    button.dataset.text = button.textContent;
    button.textContent = busyText || 'רגע...';
    button.disabled = true;
  } else {
    button.textContent = button.dataset.text || button.textContent;
    button.disabled = false;
  }
}

export function formatDate(ts){
  const d = ts && ts.toDate ? ts.toDate() : (ts instanceof Date ? ts : null);
  if (!d) return '';
  return d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' });
}

export function formatClock(ms){
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function scoreClass(score){
  if (score >= 90) return 'score-top';
  if (score >= 70) return 'score-good';
  if (score >= 55) return 'score-ok';
  return 'score-low';
}

export async function logout(to = 'index.html'){
  await signOut(auth);
  location.href = to;
}
