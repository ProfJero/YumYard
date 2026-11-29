// customer/js/common.js — shared code for the customer portal
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, sendPasswordResetEmail, updateProfile
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAhInYYbPMbRi_pLNo92Ms0pRSEP9tlEBo",
  authDomain: "smart-stock-6bb5c.firebaseapp.com",
  projectId: "smart-stock-6bb5c",
  storageBucket: "smart-stock-6bb5c.firebasestorage.app",
  messagingSenderId: "212205915090",
  appId: "1:212205915090:web:28ba462e3de2355ef0560b",
};

// A separately-named app keeps the customer's sign-in apart from any staff session in the same browser.
export const app = initializeApp(firebaseConfig, 'yumyard-customer');
export const auth = getAuth(app);
export const db = getFirestore(app);

// ------------------------------------------------------------ utils
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"'`]/g, (c) => ESC[c]);
export const money = (n) => 'GH₵' + (Number(n) || 0).toFixed(2);
export const $ = (id) => document.getElementById(id);

export function normalizePhone(input) {
  let s = String(input || '').replace(/[\s\-().]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('00233')) s = s.slice(2);
  if (/^0\d{9}$/.test(s)) s = '233' + s.slice(1);
  else if (/^[235]\d{8}$/.test(s)) s = '233' + s;
  return /^233[235]\d{8}$/.test(s) ? s : null;
}
export const localPhone = (p) => { const n = normalizePhone(p); return n ? '0' + n.slice(3) : String(p || ''); };

export function toDate(ts) {
  if (!ts) return null;
  if (typeof ts.toDate === 'function') return ts.toDate();
  if (typeof ts === 'object' && typeof ts.seconds === 'number') return new Date(ts.seconds * 1000);
  const d = new Date(ts); return Number.isNaN(d.getTime()) ? null : d;
}
export const fmtTime = (ts) => { const d = toDate(ts); return d ? d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; };

export const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
};

export function toast(message, type = 'success') {
  const t = $('toast'); if (!t) return;
  const icon = { success: 'fa-circle-check text-emerald-400', error: 'fa-circle-exclamation text-red-400', info: 'fa-circle-info text-sky-300' }[type] || 'fa-circle-check text-emerald-400';
  t.innerHTML = `<i class="fa-solid ${icon}"></i><span>${esc(message)}</span>`;
  t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), type === 'error' ? 6000 : 3500);
}

export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (crypto.getRandomValues(new Uint8Array(1))[0] & 15); return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
}));

// ------------------------------------------------------------ API
export async function api(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth.currentUser) headers.Authorization = 'Bearer ' + (await auth.currentUser.getIdToken());
  let res;
  try { res = await fetch('/api/' + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); }
  catch { throw Object.assign(new Error('No internet connection. Please try again.'), { status: 0 }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error?.message || 'Something went wrong. Please try again.'), { status: res.status, code: data.error?.code });
  return data;
}

// ------------------------------------------------------------ account
export let currentUser = undefined; // undefined until Firebase reports the auth state
export let profile = null;
const listeners = [];
export function onUser(fn) { listeners.push(fn); if (currentUser !== undefined) fn(currentUser, profile); }

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  profile = null;
  if (user) {
    try { const s = await getDoc(doc(db, 'customers', user.uid)); profile = s.exists() ? s.data() : null; } catch (e) { console.warn('profile', e); }
  }
  listeners.forEach((fn) => fn(user, profile));
  paintAccountButton();
});

export async function saveProfile(data) {
  if (!auth.currentUser) return;
  const clean = {
    name: String(data.name || '').replace(/[<>]/g, '').trim().slice(0, 60),
    phone: normalizePhone(data.phone) || '',
    email: auth.currentUser.email || '',
    lastAddress: String(data.lastAddress || '').replace(/[<>]/g, '').trim().slice(0, 200),
    marketingOptIn: data.marketingOptIn === true,
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, 'customers', auth.currentUser.uid), clean, { merge: true });
  profile = { ...(profile || {}), ...clean };
  return profile;
}

function authError(e) {
  const c = e.code || '';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found')) return 'Email or password is incorrect.';
  if (c.includes('email-already-in-use')) return 'An account with this email already exists. Sign in instead.';
  if (c.includes('weak-password')) return 'Use a password of at least 6 characters.';
  if (c.includes('invalid-email')) return 'That email address is not valid.';
  if (c.includes('too-many-requests')) return 'Too many attempts. Please wait a few minutes.';
  return e.message || 'Could not sign in.';
}

function paintAccountButton() {
  const btn = $('accountBtn'); if (!btn) return;
  btn.innerHTML = currentUser
    ? `<i class="fa-solid fa-circle-user text-lg"></i><span class="hidden sm:inline max-w-[8rem] truncate">${esc((profile?.name || currentUser.email || '').split(' ')[0])}</span>`
    : `<i class="fa-regular fa-user text-lg"></i><span class="hidden sm:inline">Sign in</span>`;
}

/** Account modal: sign in / create account / signed-in menu. Markup lives in #accountModal on each page. */
export function initAccountUi() {
  const modal = $('accountModal'); if (!modal) return;
  let mode = 'signin';
  const open = () => { render(); modal.classList.add('show'); };
  const close = () => modal.classList.remove('show');
  const render = () => {
    const body = $('accountBody');
    if (currentUser) {
      body.innerHTML = `
        <h3 class="text-lg font-bold mb-1">Hi ${esc((profile?.name || '').split(' ')[0] || 'there')} 👋</h3>
        <p class="text-sm text-gray-500 mb-4">${esc(currentUser.email)}</p>
        <div class="grid gap-2">
          <a href="/customer/track.html" class="c-btn c-btn-ghost justify-start"><i class="fa-solid fa-receipt w-5"></i>My orders & bookings</a>
          <a href="/customer/track.html#profile" class="c-btn c-btn-ghost justify-start"><i class="fa-solid fa-user-pen w-5"></i>My details</a>
          <button class="c-btn c-btn-ghost justify-start text-red-600" id="signOutBtn"><i class="fa-solid fa-right-from-bracket w-5"></i>Sign out</button>
        </div>`;
      $('signOutBtn').onclick = async () => { await signOut(auth); close(); toast('Signed out', 'info'); };
      return;
    }
    const signup = mode === 'signup';
    body.innerHTML = `
      <h3 class="text-lg font-bold mb-1">${signup ? 'Create your account' : 'Welcome back'}</h3>
      <p class="text-sm text-gray-500 mb-4">${signup ? 'Save your details, reorder faster and track every order live.' : 'Sign in to see your orders and check out faster.'}</p>
      <form id="authForm" class="space-y-3" novalidate>
        ${signup ? `<div><label class="c-label" for="au_name">Full name</label><input id="au_name" class="c-field" autocomplete="name" maxlength="60" required></div>
        <div><label class="c-label" for="au_phone">Phone</label><input id="au_phone" class="c-field" inputmode="tel" autocomplete="tel" placeholder="024 123 4567" maxlength="15" required></div>` : ''}
        <div><label class="c-label" for="au_email">Email</label><input id="au_email" type="email" class="c-field" autocomplete="email" maxlength="120" required></div>
        <div><label class="c-label" for="au_pw">Password</label><input id="au_pw" type="password" class="c-field" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="6" required></div>
        ${signup ? '<label class="flex items-start gap-2 text-sm text-gray-600"><input type="checkbox" id="au_optin" class="mt-1 rounded text-[#7a111a]"> Send me Yum Yard offers by SMS (you can stop anytime)</label>' : ''}
        <p id="authErr" class="text-sm text-red-600 hidden" role="alert"></p>
        <button class="c-btn c-btn-primary w-full !py-3" id="authSubmit">${signup ? 'Create account' : 'Sign in'}</button>
      </form>
      <div class="flex justify-between text-sm mt-4">
        <button class="text-[#7a111a] font-semibold hover:underline" id="authSwitch">${signup ? 'I have an account' : 'Create an account'}</button>
        ${signup ? '' : '<button class="text-gray-500 hover:underline" id="authReset">Forgot password?</button>'}
      </div>`;
    $('authSwitch').onclick = () => { mode = signup ? 'signin' : 'signup'; render(); };
    if ($('authReset')) $('authReset').onclick = async () => {
      const email = $('au_email').value.trim();
      if (!email) { showErr('Enter your email first.'); return; }
      try { await sendPasswordResetEmail(auth, email); toast('Password reset email sent'); } catch (e) { showErr(authError(e)); }
    };
    const showErr = (m) => { const el = $('authErr'); el.textContent = m; el.classList.remove('hidden'); };
    $('authForm').onsubmit = async (e) => {
      e.preventDefault();
      const email = $('au_email').value.trim(), pw = $('au_pw').value;
      if (!email || pw.length < 6) { showErr('Enter your email and a password of at least 6 characters.'); return; }
      let name = '', phone = '';
      if (signup) {
        name = $('au_name').value.trim(); phone = $('au_phone').value;
        if (!name) { showErr('Enter your name.'); return; }
        if (!normalizePhone(phone)) { showErr('Enter a valid Ghana phone number, e.g. 0241234567.'); return; }
      }
      const btn = $('authSubmit'); btn.disabled = true; btn.innerHTML = '<span class="c-spin"></span>';
      try {
        if (signup) {
          const cred = await createUserWithEmailAndPassword(auth, email, pw);
          await updateProfile(cred.user, { displayName: name }).catch(() => {});
          await saveProfile({ name, phone, marketingOptIn: $('au_optin').checked });
          listeners.forEach((fn) => fn(auth.currentUser, profile));
          paintAccountButton();
          toast('Account created. Welcome!');
        } else {
          await signInWithEmailAndPassword(auth, email, pw);
          toast('Signed in');
        }
        close();
      } catch (err) { showErr(authError(err)); btn.disabled = false; btn.textContent = signup ? 'Create account' : 'Sign in'; }
    };
  };
  $('accountBtn')?.addEventListener('click', open);
  modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  window.yyOpenAccount = (m) => { if (m) mode = m; open(); };
  paintAccountButton();
}

export const STATUS_STEPS = {
  delivery: ['pending', 'accepted', 'preparing', 'ready', 'out_for_delivery', 'completed'],
  pickup: ['pending', 'accepted', 'preparing', 'ready', 'completed'],
};
export const STATUS_TEXT = {
  pending: { label: 'Order received', desc: 'Waiting for the restaurant to confirm.', icon: 'fa-receipt' },
  accepted: { label: 'Confirmed', desc: 'The kitchen has accepted your order.', icon: 'fa-thumbs-up' },
  preparing: { label: 'Preparing', desc: 'Your food is being prepared.', icon: 'fa-fire-burner' },
  ready: { label: 'Ready', desc: 'Your order is ready.', icon: 'fa-bell-concierge' },
  out_for_delivery: { label: 'On the way', desc: 'Your rider is on the way.', icon: 'fa-motorcycle' },
  completed: { label: 'Completed', desc: 'Enjoy your meal!', icon: 'fa-face-smile' },
  cancelled: { label: 'Cancelled', desc: 'This order was cancelled.', icon: 'fa-ban' },
  rejected: { label: 'Not accepted', desc: 'The restaurant could not accept this order.', icon: 'fa-circle-xmark' },
};
