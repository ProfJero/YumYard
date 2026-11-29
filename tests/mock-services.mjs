// tests/mock-services.mjs — local stand-ins for external services used during testing:
//   • Google OAuth token endpoint (returns "owner", which the Firestore emulator treats as admin)
//   • ProfJero Connect SMS API (faithful to the public docs: auth, idempotency, 402, personalisation, payments)
//   • CDN assets (Tailwind CSS, Font Awesome, Chart.js) because the sandbox blocks those hosts
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const NM = process.env.TEST_NODE_MODULES || path.join(here, 'node_modules');
const PORT = Number(process.env.MOCK_PORT || 9100);
export const API_KEY = 'pk_live_testkey_0123456789abcdef';

const state = {
  units: 1000, reserved: 0,
  senderIds: [{ senderId: 'YUMYARD', status: 'approved', purpose: 'Business Notifications' }, { senderId: 'YYPROMO', status: 'pending', purpose: 'Marketing' }],
  idem: new Map(), batches: [], payments: [], campaigns: [], transactions: [], sent: [],
};
const PRICING = { services: [{ service: 'sms', currency: 'GHS', unitPriceGhs: 0.06, minPurchaseUnits: 50, active: true, packages: [
  { id: 'pkgStarter', name: 'Starter', units: 500, priceGhs: 20, effectiveRate: 0.04, active: true, displayOrder: 10 },
  { id: 'pkgBasic', name: 'Basic', units: 1300, priceGhs: 50, effectiveRate: 0.038462, active: true, displayOrder: 20 },
  { id: 'pkgGrowth', name: 'Growth', units: 2750, priceGhs: 100, effectiveRate: 0.036364, active: true, displayOrder: 30 },
] }] };

const GSM = /^[A-Za-z0-9 \r\n@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\\[~\]|€]*$/;
const pages = (t) => { const u = !GSM.test(t); const n = u ? [...t].length : t.length; return n <= (u ? 70 : 160) ? 1 : Math.ceil(n / (u ? 67 : 153)); };
const norm = (p) => { let s = String(p).replace(/\D/g, ''); if (/^0\d{9}$/.test(s)) s = '233' + s.slice(1); return /^233\d{9}$/.test(s) ? s : null; };

function err(res, status, message) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { code: `http_${status}`, message, requestId: crypto.randomUUID() } }));
}
function ok(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function render(message, recipients) {
  const out = [];
  for (const r of recipients) {
    const phone = norm(typeof r === 'object' ? r.phone : r);
    if (!phone) return { error: `Invalid phone number: ${typeof r === 'object' ? r.phone : r}` };
    const fields = (typeof r === 'object' && r.fields) || {};
    let missing = null;
    const text = message.replace(/\{(\w+)(?:\|([^}]*))?\}/g, (_, k, fb) => { const v = fields[k]; if (v) return v; if (fb !== undefined) return fb; missing = k; return ''; });
    if (missing) return { error: `Field {${missing}} has no value for 1 recipient(s) and no fallback.` };
    out.push({ phone, text, segments: pages(text) });
  }
  return { out };
}

async function body(req) {
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString();
  return raw ? JSON.parse(raw) : {};
}

async function sms(req, res, url) {
  const p = url.pathname.replace(/^\/sms/, '');
  if (p === '/v1/pricing') return ok(res, 200, PRICING);
  if (p === '/v1/platform') return ok(res, 200, { platformName: 'ProfJero Connect (mock)' });
  if (req.headers.authorization !== `Bearer ${API_KEY}`) return err(res, 401, 'Invalid API key.');
  const b = req.method === 'POST' ? await body(req) : {};

  if (req.method === 'GET' && p === '/v1/balance') return ok(res, 200, { availableUnits: state.units, lowBalance: state.units < 50, updatedAt: new Date().toISOString() });
  if (req.method === 'GET' && p === '/v1/wallet') return ok(res, 200, { availableUnits: state.units, reservedUnits: state.reserved, totalUnits: state.units, lowBalanceThreshold: 100, updatedAt: new Date().toISOString() });
  if (req.method === 'GET' && p === '/v1/wallet/transactions') return ok(res, 200, { transactions: state.transactions.slice().reverse(), nextCursor: null });
  if (req.method === 'GET' && p === '/v1/sender-ids') return ok(res, 200, { senderIds: state.senderIds, count: state.senderIds.length });
  if (req.method === 'GET' && p === '/v1/sms/batches') return ok(res, 200, { batches: state.batches.slice().reverse().map((x) => x.batch), nextCursor: null });
  const bm = p.match(/^\/v1\/sms\/batches\/([^/]+)$/);
  if (req.method === 'GET' && bm) { const x = state.batches.find((y) => y.batch.id === decodeURIComponent(bm[1])); return x ? ok(res, 200, x) : err(res, 404, 'Not found'); }
  if (req.method === 'GET' && p === '/v1/campaigns') return ok(res, 200, { campaigns: state.campaigns });
  const cm = p.match(/^\/v1\/campaigns\/([^/]+)\/cancel$/);
  if (req.method === 'POST' && cm) { const c = state.campaigns.find((x) => x.id === cm[1]); if (!c) return err(res, 404, 'Not found'); c.status = 'cancelled'; return ok(res, 200, { campaign: c }); }

  if (req.method === 'POST' && (p === '/v1/sms/estimate' || p === '/v1/sms/send')) {
    if (!b.message || !Array.isArray(b.recipients) || !b.recipients.length) return err(res, 400, 'message and recipients are required');
    const r = render(b.message, b.recipients);
    if (r.error) return err(res, 400, r.error);
    const units = r.out.reduce((s, x) => s + x.segments, 0);
    if (p === '/v1/sms/estimate') return ok(res, 200, { recipients: r.out.length, units, availableUnits: state.units, sufficient: units <= state.units, personalized: /\{/.test(b.message), samples: r.out.slice(0, 3).map((x) => ({ phone: x.phone, message: x.text, segments: x.segments })) });
    const key = req.headers['idempotency-key'];
    if (!key || key.length < 8 || key.length > 120) return err(res, 400, 'Idempotency-Key header (8-120 chars) is required');
    const hash = crypto.createHash('sha256').update(JSON.stringify(b)).digest('hex');
    const prev = state.idem.get(key);
    if (prev) return prev.hash === hash ? ok(res, 200, prev.response) : err(res, 409, 'Idempotency-Key reused with a different request');
    const sender = state.senderIds.find((s) => s.senderId === b.senderId);
    if (!sender || sender.status !== 'approved') return err(res, 403, 'Sender ID is not approved for your account');
    if (b.scheduleAt) {
      const campaign = { id: 'auto' + String(state.campaigns.length + 1).padStart(6, '0'), status: 'scheduled', nextRunAt: new Date(b.scheduleAt).toISOString(), message: b.message, estimate: { recipients: r.out.length, units } };
      state.campaigns.push(campaign);
      const response = { scheduled: true, campaign };
      state.idem.set(key, { hash, response });
      return ok(res, 201, response);
    }
    if (units > state.units) return err(res, 402, 'Insufficient units. Top up your wallet (POST /v1/payments) and retry.');
    state.units -= units;
    state.transactions.push({ type: 'charge', units: -units, description: `SMS batch ${key}`, createdAt: new Date().toISOString() });
    const records = r.out.map((x, i) => ({ id: `${key}__r${i}`, recipient: x.phone, message: x.text, unitsPerMessage: x.segments, unitsCharged: x.segments, status: 'submitted' }));
    const batch = { id: key, status: 'completed', senderId: b.senderId, message: b.message, personalized: /\{/.test(b.message), totalRecipients: records.length, totalUnitsReserved: units, totalUnitsCharged: units, submittedCount: records.length, failedCount: 0, unknownCount: 0, deliveredCount: 0, createdAt: new Date().toISOString(), completedAt: new Date().toISOString() };
    state.batches.push({ batch, records });
    records.forEach((x) => state.sent.push({ to: x.recipient, text: x.message, senderId: b.senderId, key }));
    const response = { batch: { ...batch, status: 'submitting' }, records: records.map((x) => ({ ...x, status: 'queued' })) };
    state.idem.set(key, { hash, response });
    return ok(res, 201, response);
  }

  if (req.method === 'POST' && p === '/v1/payments') {
    const key = req.headers['idempotency-key'];
    if (!key || key.length < 8) return err(res, 400, 'Idempotency-Key header is required');
    const prev = state.idem.get('pay:' + key); if (prev) return ok(res, 200, prev);
    let units, amount, packageId = null;
    if (b.packageId) { const pk = PRICING.services[0].packages.find((x) => x.id === b.packageId); if (!pk) return err(res, 400, 'Unknown packageId'); units = pk.units; amount = pk.priceGhs; packageId = pk.id; }
    else { units = Number(b.units); if (!Number.isInteger(units) || units < 50) return err(res, 400, 'units must be at least 50'); amount = Math.round(units * 0.06 * 100) / 100; }
    const ref = 'pja_' + crypto.randomBytes(12).toString('hex');
    const payment = { reference: ref, packageId, units, amountGhs: amount, currency: 'GHS', status: 'pending', paidAt: null, walletCreditedAt: null, createdAt: new Date().toISOString(), callbackUrl: b.callbackUrl, method: b.method || null };
    state.payments.push(payment);
    const response = { payment, checkoutUrl: `http://127.0.0.1:${PORT}/checkout/${ref}` };
    state.idem.set('pay:' + key, response);
    return ok(res, 201, response);
  }
  if (req.method === 'GET' && p === '/v1/payments') return ok(res, 200, { payments: state.payments.slice().reverse(), totals: {} });
  const pm = p.match(/^\/v1\/payments\/([^/]+)$/);
  if (req.method === 'GET' && pm) { const x = state.payments.find((y) => y.reference === pm[1]); return x ? ok(res, 200, { payment: x }) : err(res, 404, 'Not found'); }
  return err(res, 404, 'Not found');
}

// ---------------------------------------------------------------- CDN stand-ins
let twCss = '';
function cdn(req, res, url) {
  const p = url.pathname;
  if (p === '/cdn/tailwind.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript', 'Access-Control-Allow-Origin': '*' });
    return res.end(`window.tailwind = window.tailwind || {}; document.write('<link rel="stylesheet" href="http://127.0.0.1:${PORT}/cdn/tw.css">');`);
  }
  if (p === '/cdn/tw.css') { res.writeHead(200, { 'Content-Type': 'text/css', 'Access-Control-Allow-Origin': '*' }); return res.end(twCss); }
  if (p === '/cdn/fa.css') {
    const css = fs.readFileSync(path.join(NM, '@fortawesome/fontawesome-free/css/all.min.css'), 'utf8').replace(/\.\.\/webfonts\//g, `http://127.0.0.1:${PORT}/cdn/webfonts/`);
    res.writeHead(200, { 'Content-Type': 'text/css', 'Access-Control-Allow-Origin': '*' }); return res.end(css);
  }
  if (p.startsWith('/cdn/webfonts/')) {
    const f = path.join(NM, '@fortawesome/fontawesome-free/webfonts', path.basename(p));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'font/woff2', 'Access-Control-Allow-Origin': '*' }); return res.end(fs.readFileSync(f));
  }
  if (p === '/cdn/chart.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(fs.readFileSync(path.join(NM, 'chart.js/dist/chart.umd.js'))); }
  res.writeHead(404); res.end();
}

export function startMockServices({ tailwindCss = '' } = {}) {
  twCss = tailwindCss;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    try {
      if (url.pathname === '/token' && req.method === 'POST') return ok(res, 200, { access_token: 'owner', expires_in: 3600, token_type: 'Bearer' });
      if (url.pathname.startsWith('/sms/')) return await sms(req, res, url);
      if (url.pathname.startsWith('/cdn/')) return cdn(req, res, url);
      if (url.pathname.startsWith('/checkout/')) {
        // Simulated payment page: pays instantly, credits the wallet, returns the payer to callbackUrl.
        const pay = state.payments.find((x) => x.reference === url.pathname.split('/').pop());
        if (!pay) return err(res, 404, 'Unknown payment');
        if (pay.status !== 'paid') { pay.status = 'paid'; pay.paidAt = pay.walletCreditedAt = new Date().toISOString(); state.units += pay.units; state.transactions.push({ type: 'top_up', units: pay.units, description: `Top-up ${pay.reference}`, createdAt: pay.paidAt }); }
        const back = new URL(pay.callbackUrl); back.searchParams.set('reference', pay.reference);
        res.writeHead(302, { Location: back.toString() }); return res.end();
      }
      if (url.pathname === '/__sent') return ok(res, 200, state.sent);
      if (url.pathname === '/__state') return ok(res, 200, { units: state.units, batches: state.batches.length, payments: state.payments, campaigns: state.campaigns });
      err(res, 404, 'Not found');
    } catch (e) { console.error(e); err(res, 500, e.message); }
  });
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve({ server, state, url: `http://127.0.0.1:${PORT}` })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startMockServices().then(({ url }) => console.log('mock services on', url));
}
