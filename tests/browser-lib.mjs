// tests/browser-lib.mjs — Playwright helpers: serve CDN assets locally and point Firebase at the emulators.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const FB = path.join(here, 'node_modules/firebase');
const MOCK = process.env.MOCK_BASE || 'http://127.0.0.1:9100';
export const BASE = process.env.APP_BASE || 'http://127.0.0.1:8788';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const V = 'https://www.gstatic.com/firebasejs/10.7.1';

const WRAPPERS = {
  'firebase-analytics.js': 'export function getAnalytics() { return {}; }\nexport function logEvent() {}',
  'firebase-auth.js': `export * from '${V}/__real/firebase-auth.js';
import { getAuth as _getAuth, connectAuthEmulator } from '${V}/__real/firebase-auth.js';
const wired = new WeakSet();
export function getAuth(app) { const a = _getAuth(app); if (!wired.has(a)) { wired.add(a); connectAuthEmulator(a, 'http://127.0.0.1:9099', { disableWarnings: true }); } return a; }`,
  'firebase-firestore.js': `export * from '${V}/__real/firebase-firestore.js';
import { getFirestore as _getFirestore, connectFirestoreEmulator } from '${V}/__real/firebase-firestore.js';
const wired = new WeakSet();
export function getFirestore(app, ...rest) { const d = _getFirestore(app, ...rest); if (!wired.has(d)) { wired.add(d); try { connectFirestoreEmulator(d, '127.0.0.1', 8080); } catch (e) {} } return d; }`,
};

export async function wireContext(context) {
  await context.route(/^https:\/\/www\.gstatic\.com\/firebasejs\/10\.7\.1\/(.*)$/, (route) => {
    const name = route.request().url().split('/10.7.1/')[1];
    if (name.startsWith('__real/')) return route.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(path.join(FB, name.slice(7))) });
    if (WRAPPERS[name]) return route.fulfill({ contentType: 'application/javascript', body: WRAPPERS[name] });
    if (fs.existsSync(path.join(FB, name))) return route.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(path.join(FB, name)) });
    return route.abort();
  });
  await context.route(/^https:\/\/cdn\.tailwindcss\.com\/.*/, (r) => r.fulfill({ contentType: 'application/javascript', body: `window.tailwind = window.tailwind || {}; document.write('<link rel="stylesheet" href="${MOCK}/cdn/tw.css">');` }));
  await context.route(/^https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/.*/, async (r) => r.fulfill({ contentType: 'text/css', body: await (await fetch(MOCK + '/cdn/fa.css')).text() }));
  await context.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/chart\.js.*/, async (r) => r.fulfill({ contentType: 'application/javascript', body: await (await fetch(MOCK + '/cdn/chart.js')).text() }));
  await context.route(/^https:\/\/(ui-avatars\.com|res\.cloudinary\.com)\/.*/, (r) => r.fulfill({ contentType: 'image/png', body: PNG }));
  await context.route(/^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|www\.googletagmanager\.com|firebase\.googleapis\.com|firebaseinstallations\.googleapis\.com)\/.*/, (r) => r.abort());
}

export async function loginAdminUi(page, identifier, password) {
  await page.goto(BASE + '/index.html');
  await page.fill('#loginIdentifier', identifier);
  await page.fill('#password', password);
  await page.click('#signInBtn');
  await page.waitForURL(/\/dashboard(\.html)?(\?|$)/, { timeout: 20000 });
}

/** Elements sticking out past the right edge of the viewport (not clipped by a scrolling/hidden ancestor). */
export function overflowReport(page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out = [];
    // OK if a scrollable ancestor (overflow-x auto/scroll) holds it, or it lives in an off-canvas (transformed fixed) drawer.
    // Content cut off by overflow:hidden is NOT ok — it is invisible to the user.
    const acceptable = (el) => {
      for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (['auto', 'scroll'].includes(s.overflowX) && p.getBoundingClientRect().right <= vw + 1) return true;
        if (s.position === 'fixed' && s.transform !== 'none') return true;
        if (s.display === 'none' || s.visibility === 'hidden') return true;
        if (p.classList.contains('truncate')) return true;
      }
      return false;
    };
    for (const el of document.querySelectorAll('body *')) {
      const s = getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (s.position === 'fixed' && (s.transform !== 'none' || r.left >= vw)) continue;
      if (r.right > vw + 1 && !acceptable(el)) {
        if (s.position === 'fixed' && s.transform !== 'none') continue;
        out.push({ tag: el.tagName.toLowerCase(), id: el.id, cls: String(el.className).slice(0, 80), right: Math.round(r.right), text: (el.innerText || '').trim().slice(0, 40) });
      }
    }
    return { vw, docScroll: document.documentElement.scrollWidth, overflow: document.documentElement.scrollWidth > vw + 1, items: out.slice(0, 8), count: out.length };
  });
}
