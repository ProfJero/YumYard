// tests/e2e.test.mjs — real-browser end-to-end flows (customer phone + staff desktop) against the emulators.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wireContext, loginAdminUi, BASE } from './browser-lib.mjs';
import { seed, USERS, getDocRest, queryRest } from './seed.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const shots = path.join(path.dirname(fileURLToPath(import.meta.url)), 'output', 'shots');
const MOCK = process.env.MOCK_BASE || 'http://127.0.0.1:9100';
const sent = async () => (await fetch(MOCK + '/__sent')).json();
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 250)); } };

let browser, phone, desk, cust, admin, orderCode;
const pageErrors = [];
const watch = (p, label) => p.on('pageerror', (e) => { if (!/INTERNAL ASSERTION FAILED/.test(e.message)) pageErrors.push(`${label}: ${e.message}`); });

before(async () => {
  await seed();
  browser = await chromium.launch();
  phone = await browser.newContext({ ...devices['iPhone 13'] });
  desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await wireContext(phone); await wireContext(desk);
  cust = await phone.newPage(); watch(cust, 'customer');
  admin = await desk.newPage(); watch(admin, 'admin');
  admin.on('dialog', (d) => d.accept());
});
after(async () => { await browser?.close(); });

test('customer orders on a phone as a guest', async () => {
  await cust.goto(BASE + '/customer/');
  await cust.click('[data-item="jollof"]');
  await cust.check('#itemOptions input[value="o2"]');
  await cust.click('#qtyPlus');
  await cust.fill('#itemNote', 'Extra pepper');
  await cust.click('#addToCart');
  await cust.click('.chip[data-cat="drinks"]');
  await cust.click('[data-item="sobolo"]');
  await cust.click('#addToCart');
  assert.equal(await cust.textContent('#cartBarCount'), '3');
  await cust.click('#cartBarBtn');
  await cust.click('#primaryBtn'); // → checkout
  await cust.fill('#c_name', 'Akosua Darko');
  await cust.fill('#c_phone', '024 555 1234');
  await cust.fill('#c_address', '7 Ring Road, Osu');
  await cust.check('#c_optin');
  assert.match(await cust.textContent('#sumTotal'), /GH₵90\.00/); // 2×35 + 10 + 10 delivery
  await cust.click('#primaryBtn'); // place order
  await cust.waitForSelector('[data-step="done"]:not([hidden])', { timeout: 15000 });
  orderCode = (await cust.textContent('#doneCode')).trim();
  assert.match(orderCode, /^YY-[A-Z2-9]{6}$/);
  await cust.screenshot({ path: path.join(shots, 'e2e-order-placed.png') });
  const msgs = await until(async () => (await sent()).filter((m) => m.to === '233245551234' && m.text.includes(orderCode)));
  assert.ok(msgs.length, 'order confirmation SMS sent');
});

test('customer tracks the order', async () => {
  await cust.click('#doneTrack');
  await cust.waitForSelector('text=Order received');
  assert.match(await cust.textContent('#trackResult'), new RegExp(orderCode));
});

test('admin signs in with username and sees the new order live', async () => {
  await loginAdminUi(admin, USERS.admin.username, USERS.admin.password);
  await admin.goto(BASE + '/online-orders.html');
  const card = admin.locator('.order-card', { hasText: orderCode });
  await card.waitFor({ timeout: 15000 });
  assert.match(await card.innerText(), /Akosua Darko/);
  assert.equal((await admin.textContent('.online-orders-badge')).trim(), '1');
});

test('admin moves the order through every status; customer gets SMS at each step', async () => {
  const card = () => admin.locator('.order-card', { hasText: orderCode });
  await card().locator('[data-to="accepted"]').click();
  await admin.fill('#pf_eta', '20');
  await admin.click('#promptOk');
  await admin.click('#statusTabs [data-filter="active"]');
  await card().locator('[data-to="preparing"]').click();
  await card().locator('[data-to="ready"]').waitFor();
  await card().locator('[data-to="ready"]').click();
  await admin.click('#statusTabs [data-filter="ready"]');
  await card().locator('[data-to="out_for_delivery"]').click();
  await admin.click('#statusTabs [data-filter="active"]');
  await card().locator('[data-to="completed"]').click();
  await admin.click('#statusTabs [data-filter="completed"]');
  await card().waitFor();
  await admin.screenshot({ path: path.join(shots, 'e2e-admin-completed.png') });

  const order = (await queryRest('onlineOrders')).find((o) => o.orderCode === orderCode);
  assert.equal(order.status, 'completed');
  assert.equal(order.paymentStatus, 'paid');
  assert.equal(order.estimatedMinutes, 20);
  assert.ok(order.saleId, 'a sale was recorded');
  assert.deepEqual(order.statusHistory.map((h) => h.status), ['pending', 'accepted', 'preparing', 'ready', 'out_for_delivery', 'completed']);

  const sale = await getDocRest(`sales/${order.saleId}`);
  assert.equal(sale.source, 'online'); assert.equal(sale.totalAmount, 90); assert.equal(sale.inventoryDeducted, true);
  // stock: jollof recipe = 1 rice + 1 chicken per plate (×2), + 1 small pack per line item unit (3 units, all < GH₵40)
  assert.equal((await getDocRest('stock/rice')).quantity, 98);
  assert.equal((await getDocRest('stock/chicken')).quantity, 58);
  assert.equal((await getDocRest('stock/pack-small')).quantity, 197);

  const texts = await until(async () => { const t = (await sent()).filter((m) => m.to === '233245551234').map((m) => m.text); return t.length >= 5 ? t : null; });
  assert.ok(texts, 'SMS for each enabled status');
  assert.ok(texts.some((t) => /accepted and will be ready in about 20 mins/.test(t)));
  assert.ok(texts.some((t) => /is ready/.test(t)));
  assert.ok(texts.some((t) => /on the way/.test(t)));
  assert.ok(texts.some((t) => /Thank you Akosua/.test(t)));
  assert.ok(!texts.some((t) => /being prepared/.test(t)), '"preparing" SMS is switched off in settings');
});

test('customer sees the final status', async () => {
  await cust.reload();
  await cust.waitForSelector('text=Completed', { timeout: 15000 });
  await cust.screenshot({ path: path.join(shots, 'e2e-customer-completed.png') });
});

test('admin buys SMS units through checkout and the balance goes up', async () => {
  await admin.goto(BASE + '/sms.html?tab=buy');
  await admin.waitForSelector('[data-pkg="pkgBasic"]');
  const before = Number((await admin.textContent('#headerBalanceText')).replace(/\D/g, ''));
  await admin.click('[data-pkg="pkgBasic"]');
  assert.match(await admin.textContent('#checkoutLabel'), /Pay GH₵50\.00 for 1,300 SMS/);
  await admin.click('#checkoutBtn');
  await admin.waitForURL(/topup=done/);
  await admin.waitForSelector('text=Payment successful', { timeout: 20000 });
  await until(async () => Number((await admin.textContent('#headerBalanceText')).replace(/\D/g, '')) === before + 1300);
  assert.equal(Number((await admin.textContent('#headerBalanceText')).replace(/\D/g, '')), before + 1300);
});

test('admin sends a personalised bulk SMS from a CSV-like list', async () => {
  await admin.goto(BASE + '/sms.html?tab=compose');
  await admin.fill('#manualNumbers', '0241112222, 020 333 4444\n0241112222, notanumber');
  await admin.waitForFunction(() => /2 recipients · 1 invalid/.test(document.getElementById('recipientSummary').textContent));
  await admin.fill('#smsMessage', 'Hi {first_name|friend}, enjoy 10% off at Yum Yard this Friday!');
  await admin.click('#sendBtn');
  await admin.waitForSelector('#confirmModal.show');
  await admin.click('#confirmSend');
  const got = await until(async () => (await sent()).filter((m) => m.text === 'Hi friend, enjoy 10% off at Yum Yard this Friday!').length === 2);
  assert.ok(got, 'both recipients received the personalised message');
});

test('admin edits a notification template; the next order uses it', async () => {
  await admin.goto(BASE + '/sms.html?tab=settings');
  await admin.waitForSelector('#tpl_orderPlaced');
  await admin.fill('#tpl_orderPlaced', 'Akwaaba {first_name}! Order {order_code} received ({total}).');
  await admin.click('#saveSmsSettings');
  await admin.waitForSelector('text=Notification settings saved');
  const r = await fetch(BASE + '/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.77.0.1' }, body: JSON.stringify({ clientRequestId: crypto.randomUUID(), customer: { name: 'Kojo Mensah', phone: '0277778888' }, fulfillment: 'pickup', paymentMethod: 'cash', items: [{ menuId: 'waakye', quantity: 1 }] }) });
  const { order } = await r.json();
  const m = await until(async () => (await sent()).find((x) => x.to === '233277778888' && x.text.includes(order.orderCode)));
  assert.equal(m?.text, `Akwaaba Kojo! Order ${order.orderCode} received (GHS 30.00).`);
});

test('in-store sale with SMS receipt (new-sale page)', async () => {
  await admin.goto(BASE + '/new-sale.html');
  await admin.waitForSelector('#productsGrid .product-card');
  await admin.locator('.product-card', { hasText: 'Kelewele' }).locator('button').click();
  await admin.click('#optionModalAdd');
  await admin.click('.desktop-cart-btn');
  await admin.fill('#customerName', 'Esi');
  await admin.fill('#customerPhone', '0501234567');
  await admin.waitForSelector('#smsReceiptRow:not([hidden])');
  assert.equal(await admin.isChecked('#smsReceiptToggle'), true);
  await admin.click('.payment-status-btn[data-status="paid"]');
  await admin.click('.delivery-status-btn[data-status="delivered"]');
  await admin.fill('#amountReceived', '20');
  await admin.click('#completeSaleBtn');
  const m = await until(async () => (await sent()).find((x) => x.to === '233501234567'));
  assert.match(m?.text || '', /Thank you for buying from Yum Yard! Receipt .*: GHS 15\.00 paid by Cash/);
});

test('booking request from the customer site is confirmed by staff', async () => {
  await cust.goto(BASE + '/customer/#services');
  await cust.click('[data-svc="event"]');
  await cust.fill('#s_name', 'Adwoa Pokuaa');
  await cust.fill('#s_phone', '0209871234');
  const d = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  await cust.fill('#s_date', d);
  await cust.fill('#s_time', '18:00');
  await cust.fill('#s_guests', '40');
  await cust.fill('#s_details', '30th birthday');
  await cust.click('#svcSubmit');
  await cust.waitForSelector('#svcDone:not([hidden])');
  const code = (await cust.textContent('#svcCode')).trim();
  await admin.goto(BASE + '/online-orders.html?tab=services');
  const card = admin.locator('[data-sid]', { hasText: code });
  await card.waitFor();
  await card.locator('[data-sact="confirmed"]').click();
  const m = await until(async () => (await sent()).find((x) => x.to === '233209871234' && /confirmed/.test(x.text)));
  assert.match(m?.text || '', /event booking for .* 18:00 is confirmed/);
});

test('customer account: sign up, order, see it live under "My orders", cancel it', async () => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await wireContext(ctx);
  const p = await ctx.newPage(); watch(p, 'account');
  p.on('dialog', (d) => d.accept());
  await p.goto(BASE + '/customer/');
  await p.click('#accountBtn');
  await p.click('#authSwitch');
  await p.fill('#au_name', 'Nana Yaa');
  await p.fill('#au_phone', '0598765432');
  await p.fill('#au_email', 'nana@example.test');
  await p.fill('#au_pw', 'secret123');
  await p.click('#authSubmit');
  await p.waitForSelector('text=Account created');
  await p.click('[data-item="attieke"]'); await p.click('#addToCart');
  await p.click('#cartBarBtn'); await p.click('#primaryBtn');
  assert.equal(await p.inputValue('#c_name'), 'Nana Yaa', 'checkout prefilled from profile');
  assert.equal(await p.inputValue('#c_phone'), '0598765432');
  await p.click('#fulfillSeg [data-f="pickup"]');
  await p.click('#primaryBtn');
  await p.waitForSelector('[data-step="done"]:not([hidden])');
  const code = (await p.textContent('#doneCode')).trim();
  await p.goto(BASE + '/customer/track.html#orders');
  await p.locator('#ordersList', { hasText: code }).waitFor({ timeout: 15000 });
  await p.click('#ordersList [data-cancel]');
  await p.locator('#ordersList', { hasText: 'Cancelled' }).waitFor({ timeout: 15000 });
  await p.screenshot({ path: path.join(shots, 'e2e-customer-account-orders.png') });
  await ctx.close();
});

test('a customer account cannot get into the staff dashboard', async () => {
  const ctx = await browser.newContext(); await wireContext(ctx);
  const p = await ctx.newPage();
  await p.goto(BASE + '/index.html');
  await p.fill('#loginIdentifier', 'nana@example.test');
  await p.fill('#password', 'secret123');
  await p.click('#signInBtn');
  await p.waitForURL(/index(\.html)?\?reason=not_staff|\/index(\.html)?$/, { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(2500);
  assert.ok(!/dashboard/.test(p.url()), 'should not stay on the dashboard: ' + p.url());
  await p.goto(BASE + '/sales.html');
  await p.waitForTimeout(2500);
  assert.ok(!/sales/.test(p.url()), 'sent back to the login page, got ' + p.url());
  await ctx.close();
});

test('staff cannot open admin-only pages (SMS Center)', async () => {
  const ctx = await browser.newContext(); await wireContext(ctx);
  const p = await ctx.newPage();
  await loginAdminUi(p, USERS.staff.username, USERS.staff.password);
  await p.goto(BASE + '/sms.html');
  await p.waitForURL(/dashboard/, { timeout: 15000 });
  // staff still see & process online orders
  await p.goto(BASE + '/online-orders.html');
  await p.waitForSelector('.order-card');
  assert.equal(await p.isHidden('.section-btn[data-section="settings"]'), true, 'setup tab is admin-only');
  await ctx.close();
});

test('no unexpected JavaScript errors in any flow', () => {
  assert.deepEqual(pageErrors, []);
});
