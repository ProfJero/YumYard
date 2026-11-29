// tests/api.test.mjs — integration + security tests for the Pages Functions API.
// Needs: Firebase emulators + `node start-stack.mjs` running (see tests/README.md).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { seed, signIn, signUp, USERS, getDocRest, writeDocs, queryRest } from './seed.mjs';

const BASE = process.env.API_BASE || 'http://127.0.0.1:8788';
const MOCK = process.env.MOCK_BASE || 'http://127.0.0.1:9100';
let admin, staff, customer;

async function call(path, { method = 'GET', body, token, headers = {} } = {}) {
  // Each request gets its own client IP so the per-IP rate limiter doesn't interfere (tested separately below).
  const h = { 'CF-Connecting-IP': `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
  let data = null; try { data = await r.json(); } catch { /* not json */ }
  return { status: r.status, data, headers: r.headers };
}
const sent = async () => (await fetch(MOCK + '/__sent')).json();
const rid = () => crypto.randomUUID();
/** SMS go out in the background (waitUntil) after the response, so poll for them. */
async function waitForSms(pred, from = 0, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const list = (await sent()).slice(from);
    if (list.some(pred) || Date.now() > end) return list;
    await new Promise((r) => setTimeout(r, 150));
  }
}
const order = (over = {}) => ({
  clientRequestId: rid(), customer: { name: 'Ama Mensah', phone: '0241234567', email: '' }, fulfillment: 'delivery',
  deliveryAddress: '12 Palm St, East Legon', landmark: 'Near the mall', notes: 'Extra shito', paymentMethod: 'cash',
  items: [{ menuId: 'jollof', optionId: 'o1', quantity: 2 }, { menuId: 'sobolo', quantity: 1 }], ...over,
});

before(async () => {
  await seed();
  admin = await signIn(USERS.admin.email, USERS.admin.password);
  staff = await signIn(USERS.staff.email, USERS.staff.password);
  customer = await signUp(USERS.customer.email, USERS.customer.password);
});

// ---------------------------------------------------------------- public store
test('store API returns only orderable items and hides recipes/cost data', async () => {
  const { status, data } = await call('/api/store');
  assert.equal(status, 200);
  assert.ok(data.items.length >= 6);
  assert.ok(!data.items.some((i) => i.id === 'secret'), 'inactive item must be hidden');
  for (const i of data.items) assert.equal(i.recipe, undefined);
  assert.equal(data.store.isOpen, true);
});

// ---------------------------------------------------------------- orders
test('placing an order re-prices from the menu (client prices ignored) and sends SMS', async () => {
  const before = (await sent()).length;
  const body = order({ items: [{ menuId: 'jollof', optionId: 'o1', quantity: 2, price: 0.01 }, { menuId: 'sobolo', quantity: 1, price: 0 }], subtotal: 0.02, totalAmount: 0.02 });
  const { status, data } = await call('/api/orders', { method: 'POST', body });
  assert.equal(status, 201, JSON.stringify(data));
  assert.match(data.order.orderCode, /^YY-[A-Z2-9]{6}$/);
  assert.equal(data.order.subtotal, 80);        // 2×35 + 10
  assert.equal(data.order.deliveryFee, 10);
  assert.equal(data.order.totalAmount, 90);
  await waitForSms((m) => m.to === '233241234567' && m.text.includes(data.order.orderCode), before);
  const msgs = await waitForSms((m) => m.to === '233200000001' && m.text.includes(data.order.orderCode), before);
  assert.ok(msgs.some((m) => m.to === '233241234567' && m.text.includes(data.order.orderCode)), 'customer SMS');
  assert.ok(msgs.some((m) => m.to === '233200000001' && m.text.includes('New online order')), 'admin alert SMS');
  const stored = await getDocRest(`onlineOrders/${data.order.id}`);
  assert.equal(stored.status, 'pending');
  assert.equal(stored.customerPhone, '233241234567');
  assert.equal(stored.customerUid, null);
});

test('free delivery threshold applies', async () => {
  const { status, data } = await call('/api/orders', { method: 'POST', body: order({ customer: { name: 'Big Order', phone: '0551112233' }, items: [{ menuId: 'banku', optionId: 'b2', quantity: 4 }] }) });
  assert.equal(status, 201);
  assert.equal(data.order.subtotal, 260);
  assert.equal(data.order.deliveryFee, 0);
});

test('retrying with the same clientRequestId never creates a duplicate order', async () => {
  const body = order({ customer: { name: 'Retry', phone: '0261112233' } });
  const a = await call('/api/orders', { method: 'POST', body });
  const b = await call('/api/orders', { method: 'POST', body });
  assert.equal(a.status, 201); assert.equal(b.status, 200);
  assert.equal(a.data.order.id, b.data.order.id);
  const all = await queryRest('onlineOrders');
  assert.equal(all.filter((o) => o.customerPhone === '233261112233').length, 1);
});

test('order validation errors are clear', async () => {
  const cases = [
    [order({ items: [] }), 400, /empty/],
    [order({ customer: { name: 'X', phone: '12345' } }), 400, /Ghana number/],
    [order({ customer: { name: '', phone: '0241234567' } }), 400, /name is required/],
    [order({ deliveryAddress: '' }), 400, /Delivery address/],
    [order({ items: [{ menuId: 'jollof', optionId: 'nope', quantity: 1 }] }), 400, /choose an option/],
    [order({ items: [{ menuId: 'secret', quantity: 1 }] }), 409, /no longer available/],
    [order({ items: [{ menuId: 'jollof', optionId: 'o1', quantity: 0 }] }), 400, /quantity/],
    [order({ items: [{ menuId: 'jollof', optionId: 'o1', quantity: 2.5 }] }), 400, /quantity/],
    [order({ items: [{ menuId: 'sobolo', quantity: 1 }], fulfillment: 'pickup' }), 400, /Minimum order/],
    [order({ paymentMethod: 'bitcoin' }), 400, /payment method/],
    [order({ fulfillment: 'teleport' }), 400, /delivery or pickup/],
    [order({ clientRequestId: 'short' }), 400, /clientRequestId/],
  ];
  for (const [body, code, re] of cases) {
    const r = await call('/api/orders', { method: 'POST', body });
    assert.equal(r.status, code, `${JSON.stringify(body).slice(0, 80)} → ${JSON.stringify(r.data)}`);
    assert.match(r.data.error.message, re);
  }
});

test('names and notes are sanitised (no HTML reaches the dashboard)', async () => {
  const { status, data } = await call('/api/orders', { method: 'POST', body: order({ customer: { name: '<img src=x onerror=alert(1)>Kofi', phone: '0271112233' }, notes: '<script>alert(1)</script>hi' }) });
  assert.equal(status, 201);
  const stored = await getDocRest(`onlineOrders/${data.order.id}`);
  assert.ok(!/[<>]/.test(stored.customerName) && !/[<>]/.test(stored.notes), stored.customerName + ' / ' + stored.notes);
});

test('cross-site requests and non-JSON bodies are rejected', async () => {
  const r1 = await call('/api/orders', { method: 'POST', body: order(), headers: { Origin: 'https://evil.example' } });
  assert.equal(r1.status, 403);
  const r2 = await fetch(BASE + '/api/orders', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'CF-Connecting-IP': '10.1.1.1' }, body: 'x' });
  assert.equal(r2.status, 415);
});

test('a phone number cannot flood the kitchen with pending orders', async () => {
  const phone = '0209998877';
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await call('/api/orders', { method: 'POST', body: order({ customer: { name: 'Spam', phone } }) })).status);
  assert.deepEqual(codes, [201, 201, 201, 429]);
});

test('per-IP rate limit stops scripted order spam', async () => {
  const ip = '10.250.250.' + Math.floor(Math.random() * 250);
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await call('/api/orders', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: order({ customer: { name: 'Bot', phone: '05' + String(10000000 + i) } }) })).status);
  assert.equal(codes.filter((c) => c === 429).length, 1, codes.join(','));
  assert.equal(codes.at(-1), 429);
});

test('orders are refused when ordering is paused or the store is closed', async () => {
  await writeDocs({ 'config/onlineOrdering': { ...(await getDocRest('config/onlineOrdering')), acceptingOrders: false } });
  let r = await call('/api/orders', { method: 'POST', body: order({ customer: { name: 'Late', phone: '0201231234' } }) });
  assert.equal(r.status, 403); assert.match(r.data.error.message, /not accepting/);
  await writeDocs({ 'config/onlineOrdering': { ...(await getDocRest('config/onlineOrdering')), acceptingOrders: true, openTime: '03:00', closeTime: '03:01' } });
  r = await call('/api/orders', { method: 'POST', body: order({ customer: { name: 'Late', phone: '0201231234' } }) });
  assert.equal(r.status, 403); assert.match(r.data.error.message, /closed/);
  await writeDocs({ 'config/onlineOrdering': { ...(await getDocRest('config/onlineOrdering')), openTime: '00:00', closeTime: '00:00' } });
});

test('guest tracking needs the right code AND phone', async () => {
  const { data } = await call('/api/orders', { method: 'POST', body: order({ customer: { name: 'Tracker', phone: '0241110000' } }) });
  const code = data.order.orderCode;
  assert.equal((await call(`/api/orders/track?code=${code}&phone=0241110000`)).status, 200);
  assert.equal((await call(`/api/orders/track?code=${code}&phone=0241110001`)).status, 404);
  assert.equal((await call(`/api/orders/track?code=YY-ZZZZZZ&phone=0241110000`)).status, 404);
  assert.equal((await call(`/api/orders/track?code=nonsense&phone=0241110000`)).status, 400);
  const t = (await call(`/api/orders/track?code=${code}&phone=0241110000`)).data.order;
  assert.equal(t.customerPhone, undefined, 'phone not echoed back');
  assert.equal(t.customerUid, undefined);
});

test('signed-in customer orders are linked to their account; customers can cancel only while pending', async () => {
  const { data } = await call('/api/orders', { method: 'POST', token: customer.idToken, body: order({ customer: { name: 'Ama Mensah', phone: '0241239999' } }) });
  const stored = await getDocRest(`onlineOrders/${data.order.id}`);
  assert.equal(stored.customerUid, customer.uid);
  const prof = await getDocRest(`customers/${customer.uid}`);
  assert.equal(prof.phone, '233241239999');

  // a stranger cannot cancel it
  assert.equal((await call(`/api/orders/${data.order.id}/cancel`, { method: 'POST', body: { phone: '0200000000', code: 'YY-AAAAAA' } })).status, 404);
  // the owner can
  const c = await call(`/api/orders/${data.order.id}/cancel`, { method: 'POST', token: customer.idToken, body: {} });
  assert.equal(c.status, 200); assert.equal(c.data.order.status, 'cancelled');
  // already-accepted orders cannot be cancelled by customers
  const { data: d2 } = await call('/api/orders', { method: 'POST', body: order({ customer: { name: 'Guest', phone: '0241238888' } }) });
  await writeDocs({ [`onlineOrders/${d2.order.id}`]: { ...(await getDocRest(`onlineOrders/${d2.order.id}`)), status: 'accepted' } });
  const c2 = await call(`/api/orders/${d2.order.id}/cancel`, { method: 'POST', body: { phone: '0241238888', code: d2.order.orderCode } });
  assert.equal(c2.status, 409);
});

// ---------------------------------------------------------------- staff notifications
test('order status SMS: staff only, follows the template, idempotent', async () => {
  const { data } = await call('/api/orders', { method: 'POST', body: order({ customer: { name: 'Yaw Owusu', phone: '0244445555' } }) });
  const id = data.order.id;
  assert.equal((await call(`/api/orders/${id}/notify`, { method: 'POST', body: {} })).status, 401);
  assert.equal((await call(`/api/orders/${id}/notify`, { method: 'POST', body: {}, token: customer.idToken })).status, 403);
  await writeDocs({ [`onlineOrders/${id}`]: { ...(await getDocRest(`onlineOrders/${id}`)), status: 'accepted', estimatedMinutes: 15 } });
  const before = (await sent()).length;
  const r = await call(`/api/orders/${id}/notify`, { method: 'POST', body: {}, token: staff.idToken });
  assert.equal(r.status, 200); assert.equal(r.data.ok, true);
  await call(`/api/orders/${id}/notify`, { method: 'POST', body: {}, token: staff.idToken }); // retry → same idempotency key
  const msgs = (await sent()).slice(before).filter((m) => m.to === '233244445555');
  assert.equal(msgs.length, 1, 'retry must not double-send');
  assert.match(msgs[0].text, /Hi Yaw, your order YY-\w+ has been accepted and will be ready in about 15 mins/);
  // statuses whose notification is switched off are skipped
  await writeDocs({ [`onlineOrders/${id}`]: { ...(await getDocRest(`onlineOrders/${id}`)), status: 'preparing' } });
  const r2 = await call(`/api/orders/${id}/notify`, { method: 'POST', body: {}, token: staff.idToken });
  assert.equal(r2.data.skipped, true);
});

test('forged or garbage tokens are rejected', async () => {
  const fake = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'x' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ sub: 'admin', aud: 'smart-stock-6bb5c' })).toString('base64url') + '.sig';
  for (const t of [fake, 'abc', 'a.b.c']) {
    const r = await call('/api/sms/balance', { token: t });
    assert.equal(r.status, 401, t);
  }
});

// ---------------------------------------------------------------- SMS admin API
test('SMS admin endpoints: admins only', async () => {
  assert.equal((await call('/api/sms/balance')).status, 401);
  assert.equal((await call('/api/sms/balance', { token: customer.idToken })).status, 403);
  assert.equal((await call('/api/sms/balance', { token: staff.idToken })).status, 403);
  const ok = await call('/api/sms/balance', { token: admin.idToken });
  assert.equal(ok.status, 200); assert.equal(typeof ok.data.availableUnits, 'number');
  const st = await call('/api/sms/status', { token: staff.idToken });
  assert.equal(st.status, 200); assert.equal(st.data.configured, true); assert.equal(st.data.senderId, 'YUMYARD');
  assert.equal((await call('/api/sms/../../functions/api/store.js', { token: admin.idToken })).status, 404);
  assert.equal((await call('/api/sms/unknown', { token: admin.idToken })).status, 404);
});

test('bulk send: validation, personalisation, idempotency and history', async () => {
  const key = 'yy-bulk-' + rid();
  const bad = await call('/api/sms/send', { method: 'POST', token: admin.idToken, body: { idempotencyKey: key, senderId: 'YUMYARD', message: 'hi', recipients: ['123'] } });
  assert.equal(bad.status, 400);
  const noKey = await call('/api/sms/send', { method: 'POST', token: admin.idToken, body: { senderId: 'YUMYARD', message: 'hi', recipients: ['0241234567'] } });
  assert.equal(noKey.status, 400);
  const body = { idempotencyKey: key, senderId: 'YUMYARD', message: 'Hi {first_name|Customer}, Friday deal!', recipients: [{ phone: '0241234567', fields: { first_name: 'Ama' } }, { phone: '024 123 4567' }, '0201234567', 'junk'] };
  const est = await call('/api/sms/estimate', { method: 'POST', token: admin.idToken, body });
  assert.equal(est.status, 200); assert.equal(est.data.recipients, 2); assert.deepEqual(est.data.invalid, ['junk']);
  const before = (await sent()).length;
  const r = await call('/api/sms/send', { method: 'POST', token: admin.idToken, body });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const again = await call('/api/sms/send', { method: 'POST', token: admin.idToken, body });
  assert.ok([200, 201].includes(again.status));
  const msgs = (await sent()).slice(before);
  assert.equal(msgs.length, 2, 'deduplicated and not double-sent');
  assert.ok(msgs.some((m) => m.text === 'Hi Ama, Friday deal!'));
  assert.ok(msgs.some((m) => m.text === 'Hi Customer, Friday deal!'));
  const hist = await call('/api/sms/batches', { token: admin.idToken });
  assert.ok(hist.data.batches.some((b) => b.id === key));
  const unapproved = await call('/api/sms/send', { method: 'POST', token: admin.idToken, body: { ...body, idempotencyKey: key + 'x', senderId: 'YYPROMO' } });
  assert.equal(unapproved.status, 403);
});

test('scheduling and cancelling a campaign', async () => {
  const when = new Date(Date.now() + 2 * 86400000).toISOString();
  const r = await call('/api/sms/send', { method: 'POST', token: admin.idToken, body: { idempotencyKey: 'yy-sched-' + rid(), senderId: 'YUMYARD', message: 'Weekend sale!', recipients: ['0241234567'], scheduleAt: when } });
  assert.equal(r.status, 201); assert.equal(r.data.scheduled, true);
  const id = r.data.campaign.id;
  const c = await call(`/api/sms/campaigns/${id}/cancel`, { method: 'POST', token: admin.idToken, body: {} });
  assert.equal(c.status, 200);
  const past = await call('/api/sms/send', { method: 'POST', token: admin.idToken, body: { idempotencyKey: 'yy-sched-' + rid(), senderId: 'YUMYARD', message: 'x', recipients: ['0241234567'], scheduleAt: '2020-01-01T00:00:00Z' } });
  assert.equal(past.status, 400);
});

test('buying SMS units: package checkout credits the wallet', async () => {
  const pricing = await call('/api/sms/pricing', { token: admin.idToken });
  assert.equal(pricing.status, 200);
  const before = (await call('/api/sms/balance', { token: admin.idToken })).data.availableUnits;
  const r = await call('/api/sms/payments', { method: 'POST', token: admin.idToken, body: { idempotencyKey: 'yy-topup-' + rid(), packageId: 'pkgStarter', method: 'mobile_money', email: 'billing@yumyard.test' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.match(r.data.checkoutUrl, /checkout/);
  const ref = r.data.payment.reference;
  const pay = await fetch(r.data.checkoutUrl, { redirect: 'manual' });  // mock payer completes checkout
  assert.equal(pay.status, 302);
  assert.match(pay.headers.get('location'), /\/sms\.html\?tab=buy&topup=done/);
  const st = await call(`/api/sms/payments/${ref}`, { token: admin.idToken });
  assert.equal(st.data.payment.status, 'paid');
  const after = (await call('/api/sms/balance', { token: admin.idToken })).data.availableUnits;
  assert.equal(after - before, 500);
  const custom = await call('/api/sms/payments', { method: 'POST', token: admin.idToken, body: { idempotencyKey: 'yy-topup-' + rid(), units: 120 } });
  assert.equal(custom.status, 201); assert.equal(custom.data.payment.units, 120);
  const badUnits = await call('/api/sms/payments', { method: 'POST', token: admin.idToken, body: { idempotencyKey: 'yy-topup-' + rid(), units: -5 } });
  assert.equal(badUnits.status, 400);
  assert.equal((await call('/api/sms/payments', { method: 'POST', token: staff.idToken, body: { idempotencyKey: 'yy-topup-' + rid(), units: 100 } })).status, 403);
});

test('in-store sale SMS receipt', async () => {
  const before = (await sent()).length;
  const r = await call('/api/sales/seed1/receipt', { method: 'POST', token: staff.idToken, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.ok, true);
  const last = (await waitForSms((m) => m.to === '233201112222', before)).find((m) => m.to === '233201112222');
  assert.equal(last.to, '233201112222'); assert.match(last.text, /Receipt S1001: GHS 70.00 paid by Mobile Money/);
  assert.equal((await call('/api/sales/seed0/receipt', { method: 'POST', token: staff.idToken, body: {} })).status, 400, 'no phone on sale');
  assert.equal((await call('/api/sales/seed1/receipt', { method: 'POST', body: {} })).status, 401);
});

// ---------------------------------------------------------------- services
test('booking request: create, track, staff notify', async () => {
  const date = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const r = await call('/api/services', { method: 'POST', body: { type: 'reservation', name: 'Efua Asante', phone: '0577001122', date, time: '19:30', guests: 6, details: 'Birthday' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const code = r.data.request.requestCode;
  assert.match(code, /^SR-/);
  const t = await call(`/api/services?code=${code}&phone=0577001122`);
  assert.equal(t.status, 200); assert.equal(t.data.request.status, 'new');
  assert.equal((await call(`/api/services?code=${code}&phone=0577001123`)).status, 404);
  assert.equal((await call('/api/services', { method: 'POST', body: { type: 'reservation', name: 'X', phone: '0577001122', date: '2001-01-01', guests: 2 } })).status, 400);
  assert.equal((await call('/api/services', { method: 'POST', body: { type: 'spa', name: 'X', phone: '0577001122', date } })).status, 400);
  await writeDocs({ [`serviceRequests/${r.data.request.id}`]: { ...(await getDocRest(`serviceRequests/${r.data.request.id}`)), status: 'confirmed' } });
  const n = await call(`/api/services/${r.data.request.id}/notify`, { method: 'POST', token: staff.idToken, body: {} });
  assert.equal(n.status, 200); assert.equal(n.data.ok, true);
  const conf = (await sent()).filter((m) => m.to === '233577001122');
  assert.ok(conf.some((m) => /received your table reservation request/.test(m.text)), 'request received SMS');
  assert.ok(conf.some((m) => /table reservation for .* 19:30 is confirmed/.test(m.text)), 'confirmation SMS');
});

// ---------------------------------------------------------------- hosting hardening
test('repository internals are not served', async () => {
  for (const p of ['/functions/api/store.js', '/functions/_lib/google.js', '/firestore.rules', '/tests/seed.mjs', '/.dev.vars', '/firebase.json', '/.firebaserc', '/SETUP.md', '/.wrangler/cache/pages.json']) {
    const r = await fetch(BASE + p);
    assert.equal(r.status, 404, p);
  }
  const page = await fetch(BASE + '/customer/');
  assert.equal(page.status, 200);
});
