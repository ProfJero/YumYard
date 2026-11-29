// js/sms.js — SMS Center: balance, buy units, send (bulk/personalised/scheduled), history, notification settings
import { auth, db } from './firebase-config.js';
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { collection, getDocs, doc, getDoc, setDoc, serverTimestamp, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { api, newIdempotencyKey } from './api.js';
import { esc, money, fmtDateTime, normalizePhone, phoneDisplay, showToast, smsInfo } from './ui-utils.js';
import { NOTIFY_DEFAULTS, TEMPLATE_DEFAULTS, TEMPLATE_META } from './sms-defaults.js';

const $ = (id) => document.getElementById(id);
const TABS = ['overview', 'compose', 'buy', 'history', 'settings'];

let tab = 'overview';
let senderIds = [];
let smsSettings = { senderId: '', adminAlertPhones: [], notify: { ...NOTIFY_DEFAULTS }, templates: { ...TEMPLATE_DEFAULTS } };
let pricing = null;
let selectedPkg = null; // { packageId } | { units }
let audience = 'manual';
let recipients = [];   // [{ phone, fields }]
let csvRows = [];
let customerCache = null;
let composeKey = newIdempotencyKey('yy-bulk');
let batchCursor = null, walletCursor = null;
const loaded = new Set();

// ---------------------------------------------------------------- helpers
/** Find the list in a provider response regardless of its key name. */
function listOf(res, keys) {
  if (Array.isArray(res)) return res;
  for (const k of keys) if (Array.isArray(res?.[k])) return res[k];
  const any = Object.values(res || {}).find(Array.isArray);
  return any || [];
}
const num = (n) => (Number(n) || 0).toLocaleString();

function statusPill(s) {
  const map = { completed: 'bg-emerald-100 text-emerald-800', delivered: 'bg-emerald-100 text-emerald-800', submitted: 'bg-sky-100 text-sky-800', paid: 'bg-emerald-100 text-emerald-800', success: 'bg-emerald-100 text-emerald-800',
    submitting: 'bg-amber-100 text-amber-800', queued: 'bg-amber-100 text-amber-800', pending: 'bg-amber-100 text-amber-800', scheduled: 'bg-indigo-100 text-indigo-800', partial: 'bg-orange-100 text-orange-800',
    failed: 'bg-red-100 text-red-700', cancelled: 'bg-gray-200 text-gray-700', unknown: 'bg-gray-100 text-gray-700', error: 'bg-red-100 text-red-700' };
  return `<span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold capitalize ${map[s] || 'bg-gray-100 text-gray-700'}">${esc(String(s || '—').replace(/_/g, ' '))}</span>`;
}

function handleError(e, prefix = '') {
  console.error(e);
  if (e.code === 'sms_not_configured' || e.code === 'not_configured') showConfigWarning(e.message);
  showToast((prefix ? prefix + ': ' : '') + e.message, 'error');
}

function showConfigWarning(msg) {
  const w = $('configWarning');
  w.innerHTML = `<p class="font-semibold mb-1"><i class="fa-solid fa-triangle-exclamation mr-1"></i>SMS needs setting up</p><p>${esc(msg)}</p><p class="mt-1 text-xs">Add the secrets in Cloudflare Pages → Settings → Environment variables, then redeploy. See SETUP.md in the project.</p>`;
  w.classList.remove('hidden');
}

// ---------------------------------------------------------------- tabs
function switchTab(name) {
  tab = TABS.includes(name) ? name : 'overview';
  document.querySelectorAll('.sms-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  const url = new URL(location.href); url.searchParams.set('tab', tab); history.replaceState(null, '', url);
  if (!loaded.has(tab)) { loaded.add(tab); loadTab(tab); }
}

function loadTab(t) {
  if (t === 'overview') { loadBalance(); loadBatches(true, 'ovBatches'); renderAutoList(); }
  if (t === 'compose') { refreshRecipients(); }
  if (t === 'buy') { loadPricing(); loadPayments(); }
  if (t === 'history') { loadBatches(true); }
  if (t === 'settings') { renderSettings(); }
}

// ---------------------------------------------------------------- balance
async function loadBalance() {
  try {
    const w = await api('sms/wallet');
    const avail = Number(w.availableUnits) || 0;
    $('balUnits').textContent = num(avail);
    $('balReserved').textContent = num(w.reservedUnits);
    const low = w.lowBalanceThreshold != null ? avail <= w.lowBalanceThreshold : avail < 50;
    $('balMeta').textContent = (low ? '⚠ Low balance · ' : '') + 'Updated ' + fmtDateTime(w.updatedAt);
    $('headerBalanceText').textContent = `${num(avail)} units`;
    $('headerBalance').className = `flex items-center gap-2 rounded-full px-3 py-1.5 text-xs sm:text-sm font-semibold border ${low ? 'bg-red-50 text-red-700 border-red-100' : 'bg-emerald-50 text-emerald-800 border-emerald-100'}`;
    return avail;
  } catch (e) {
    $('balUnits').textContent = '—';
    $('balMeta').textContent = 'Could not load balance';
    $('headerBalanceText').textContent = 'SMS offline';
    handleError(e, 'Balance');
    return null;
  }
}

async function loadSenderIds() {
  try {
    const res = await api('sms/sender-ids');
    senderIds = listOf(res, ['senderIds']).map((s) => ({ id: s.senderId || s.id, status: s.status || 'unknown', purpose: s.purpose || '' })).filter((s) => s.id);
  } catch (e) {
    senderIds = [];
    if (e.code !== 'sms_not_configured') console.warn('sender ids', e);
    else showConfigWarning(e.message);
  }
  const approved = senderIds.filter((s) => s.status === 'approved');
  const opts = approved.length
    ? approved.map((s) => `<option value="${esc(s.id)}">${esc(s.id)}</option>`).join('')
    : '<option value="">No approved Sender ID yet</option>';
  $('composeSender').innerHTML = opts;
  $('settingsSender').innerHTML = '<option value="">— choose —</option>' + senderIds.map((s) => `<option value="${esc(s.id)}" ${s.status !== 'approved' ? 'disabled' : ''}>${esc(s.id)}${s.status !== 'approved' ? ` (${esc(s.status)})` : ''}</option>`).join('');
  if (smsSettings.senderId) { $('composeSender').value = smsSettings.senderId; $('settingsSender').value = smsSettings.senderId; }
  const cur = senderIds.find((s) => s.id === smsSettings.senderId);
  $('ovSender').textContent = smsSettings.senderId || (approved[0]?.id ?? 'Not set');
  $('ovSenderStatus').innerHTML = smsSettings.senderId ? (cur ? statusPill(cur.status) : 'Not found in your account') : '<a class="text-burgundy underline" href="?tab=settings">Choose a Sender ID</a>';
  updatePreview();
}

// ---------------------------------------------------------------- batches / history
function batchRow(b) {
  const total = b.totalRecipients ?? b.recipients ?? '';
  return `<button class="w-full text-left px-4 py-3 hover:bg-gray-50 flex items-center gap-3" data-batch="${esc(b.id)}">
    <div class="w-9 h-9 rounded-full bg-burgundy/10 text-burgundy flex items-center justify-center shrink-0"><i class="fa-solid fa-comment-sms"></i></div>
    <div class="min-w-0 flex-1"><p class="truncate font-medium">${esc(b.message || '(no text)')}</p>
      <p class="text-xs text-gray-500">${esc(fmtDateTime(b.createdAt))} · ${esc(b.senderId || '')} · ${esc(total)} recipient${total === 1 ? '' : 's'} · ${esc(b.totalUnitsCharged ?? b.totalUnitsReserved ?? 0)} units</p></div>
    ${statusPill(b.status)}</button>`;
}

async function loadBatches(reset, target = 'batchesList') {
  const el = $(target);
  if (reset) { if (target === 'batchesList') batchCursor = null; el.innerHTML = '<p class="text-gray-500 py-6 text-center text-sm"><span class="spinner"></span></p>'; }
  try {
    const q = new URLSearchParams({ limit: target === 'ovBatches' ? 5 : 20 });
    if (!reset && batchCursor) q.set('before', batchCursor);
    const res = await api('sms/batches?' + q);
    const items = listOf(res, ['batches', 'items', 'data']);
    const html = items.map(batchRow).join('');
    if (reset) el.innerHTML = html || '<p class="text-gray-500 py-8 text-center text-sm">No messages sent yet.</p>';
    else el.insertAdjacentHTML('beforeend', html);
    if (target === 'batchesList') { batchCursor = res.nextCursor || null; $('moreBatches').hidden = !batchCursor; }
  } catch (e) {
    el.innerHTML = `<p class="text-red-600 py-6 text-center text-sm">${esc(e.message)}</p>`;
  }
}

async function openBatch(id) {
  $('batchBody').innerHTML = '<p class="py-6 text-center"><span class="spinner"></span></p>';
  $('batchModal').classList.add('show');
  try {
    const res = await api('sms/batches/' + encodeURIComponent(id));
    const b = res.batch || {};
    const recs = res.records || [];
    $('batchBody').innerHTML = `
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
        ${[['Status', statusPill(b.status)], ['Recipients', esc(b.totalRecipients)], ['Units charged', esc(b.totalUnitsCharged ?? 0)], ['Failed', esc(b.failedCount ?? 0)]]
          .map(([k, v]) => `<div class="rounded-lg bg-gray-50 p-2"><p class="text-[11px] text-gray-500">${k}</p><p class="font-semibold">${v}</p></div>`).join('')}
      </div>
      <p class="rounded-lg bg-gray-50 p-3 whitespace-pre-wrap break-words mb-3">${esc(b.message)}</p>
      <div class="max-h-72 overflow-y-auto border border-gray-100 rounded-lg">
        <table class="w-full text-sm"><thead class="bg-gray-50 text-xs text-gray-500 sticky top-0"><tr><th class="text-left p-2">Recipient</th><th class="text-left p-2">Status</th><th class="text-right p-2">Units</th></tr></thead>
        <tbody>${recs.map((r) => `<tr class="border-t border-gray-100"><td class="p-2">${esc(phoneDisplay(r.recipient))}</td><td class="p-2">${statusPill(r.status)}</td><td class="p-2 text-right">${esc(r.unitsCharged ?? r.unitsPerMessage ?? '')}</td></tr>`).join('') || '<tr><td class="p-3 text-gray-500" colspan="3">No recipient records.</td></tr>'}</tbody></table>
      </div>`;
  } catch (e) {
    $('batchBody').innerHTML = `<p class="text-red-600">${esc(e.message)}</p>`;
  }
}

async function loadCampaigns() {
  const el = $('campaignsList');
  el.innerHTML = '<p class="text-gray-500 py-6 text-center"><span class="spinner"></span></p>';
  try {
    const items = listOf(await api('sms/campaigns'), ['campaigns', 'items']);
    el.innerHTML = items.map((c) => `
      <div class="px-4 py-3 flex flex-wrap items-center gap-3">
        <div class="min-w-0 flex-1"><p class="font-medium truncate">${esc(c.name || c.message || c.id)}</p>
        <p class="text-xs text-gray-500">${esc(c.type || 'scheduled')} · next run ${esc(fmtDateTime(c.nextRunAt))}${c.estimate ? ` · ~${esc(c.estimate.units)} units` : ''}</p></div>
        ${statusPill(c.status)}
        ${c.status === 'scheduled' ? `<button class="btn btn-danger !py-1 text-xs" data-cancel="${esc(c.id)}">Cancel</button>` : ''}
      </div>`).join('') || '<p class="text-gray-500 py-8 text-center text-sm">No scheduled messages.</p>';
  } catch (e) { el.innerHTML = `<p class="text-red-600 py-6 text-center text-sm">${esc(e.message)}</p>`; }
}

async function loadWallet(reset) {
  const body = $('walletBody');
  if (reset) { walletCursor = null; body.innerHTML = '<tr><td colspan="4" class="p-6 text-center"><span class="spinner"></span></td></tr>'; }
  try {
    const q = new URLSearchParams({ limit: 50 });
    if (!reset && walletCursor) q.set('before', walletCursor);
    const res = await api('sms/wallet/transactions?' + q);
    const items = listOf(res, ['transactions', 'items']);
    const html = items.map((t) => {
      const units = Number(t.units ?? t.amount ?? t.delta ?? 0);
      return `<tr class="border-t border-gray-100"><td class="p-3 whitespace-nowrap">${esc(fmtDateTime(t.createdAt))}</td><td class="p-3 capitalize">${esc(String(t.type || t.kind || '').replace(/_/g, ' '))}</td><td class="p-3 text-gray-600">${esc(t.description || t.reference || t.note || '')}</td><td class="p-3 text-right font-semibold ${units < 0 ? 'text-red-600' : 'text-emerald-700'}">${units > 0 ? '+' : ''}${num(units)}</td></tr>`;
    }).join('');
    if (reset) body.innerHTML = html || '<tr><td colspan="4" class="p-6 text-center text-gray-500">No transactions yet.</td></tr>';
    else body.insertAdjacentHTML('beforeend', html);
    walletCursor = res.nextCursor || null;
    $('moreWallet').hidden = !walletCursor;
  } catch (e) { body.innerHTML = `<tr><td colspan="4" class="p-6 text-center text-red-600">${esc(e.message)}</td></tr>`; }
}

// ---------------------------------------------------------------- buy
async function loadPricing() {
  try {
    const res = await api('sms/pricing');
    pricing = (res.services || []).find((s) => s.service === 'sms') || res.services?.[0] || null;
  } catch (e) { handleError(e, 'Pricing'); }
  const box = $('packages');
  if (!pricing) { box.innerHTML = '<p class="col-span-full text-red-600 text-sm">Pricing is unavailable right now.</p>'; return; }
  const pkgs = (pricing.packages || []).filter((p) => p.active !== false).sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
  const base = Number(pricing.unitPriceGhs) || 0;
  $('unitPrice').textContent = base ? `Standard price GH₵${base.toFixed(3)} per unit` : '';
  $('customUnits').min = pricing.minPurchaseUnits || 1;
  $('customHint').textContent = `Minimum ${num(pricing.minPurchaseUnits || 1)} units at GH₵${base.toFixed(3)} each.`;
  box.innerHTML = pkgs.map((p, i) => {
    const save = base ? Math.round((1 - (p.effectiveRate || p.priceGhs / p.units) / base) * 100) : 0;
    return `<div class="pkg-card relative border border-gray-200 rounded-xl p-3 sm:p-4 bg-white" tabindex="0" role="button" data-pkg="${esc(p.id)}" data-units="${esc(p.units)}" data-price="${esc(p.priceGhs)}">
      ${i === 1 ? '<span class="absolute -top-2 right-2 text-[10px] font-bold bg-burgundy text-white px-2 py-0.5 rounded-full">POPULAR</span>' : ''}
      <p class="font-semibold text-gray-900">${esc(p.name)}</p>
      <p class="text-2xl font-bold mt-1">${num(p.units)}<span class="text-sm font-medium text-gray-500"> SMS</span></p>
      <p class="text-lg font-semibold text-burgundy">GH₵${Number(p.priceGhs).toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
      <p class="text-[11px] text-gray-500">GH₵${Number(p.effectiveRate || p.priceGhs / p.units).toFixed(3)}/SMS${save > 0 ? ` · <span class="text-emerald-700 font-semibold">save ${save}%</span>` : ''}</p>
    </div>`;
  }).join('') || '<p class="col-span-full text-gray-500 text-sm">No packages available; use a custom amount.</p>';
}

function selectPackage(el) {
  document.querySelectorAll('.pkg-card').forEach((c) => c.classList.toggle('selected', c === el));
  if (el.id === 'customPkg') {
    const units = parseInt($('customUnits').value, 10);
    const min = pricing?.minPurchaseUnits || 1;
    if (!units || units < min) { selectedPkg = null; $('checkoutBtn').disabled = true; $('checkoutLabel').textContent = `Enter at least ${num(min)} units`; return; }
    selectedPkg = { units, price: units * (pricing?.unitPriceGhs || 0) };
  } else {
    selectedPkg = { packageId: el.dataset.pkg, units: Number(el.dataset.units), price: Number(el.dataset.price) };
  }
  $('checkoutBtn').disabled = false;
  $('checkoutLabel').textContent = `Pay GH₵${selectedPkg.price.toFixed(2)} for ${num(selectedPkg.units)} SMS`;
}

async function checkout() {
  if (!selectedPkg) return;
  const btn = $('checkoutBtn');
  btn.disabled = true; $('checkoutLabel').innerHTML = '<span class="spinner light"></span> Opening checkout…';
  try {
    const body = { idempotencyKey: newIdempotencyKey('yy-topup'), method: document.querySelector('input[name=payMethod]:checked')?.value };
    if (selectedPkg.packageId) body.packageId = selectedPkg.packageId; else body.units = selectedPkg.units;
    const email = $('receiptEmail').value.trim();
    if (email) body.email = email;
    const res = await api('sms/payments', { method: 'POST', body });
    const ref = res.payment?.reference;
    try { if (ref) localStorage.setItem('yy_pending_topup', ref); } catch { /* ignore */ }
    let urlOk = false;
    try { const u = new URL(res.checkoutUrl); urlOk = u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)); } catch { /* invalid */ }
    if (!urlOk) throw new Error('Checkout link was not returned. Try again.');
    location.href = res.checkoutUrl;
  } catch (e) {
    handleError(e, 'Top-up');
    btn.disabled = false; selectPackage(document.querySelector('.pkg-card.selected') || $('customPkg'));
  }
}

async function checkReturnedPayment() {
  const params = new URLSearchParams(location.search);
  let ref = params.get('reference') || params.get('ref') || params.get('trxref');
  try { ref = ref || localStorage.getItem('yy_pending_topup'); } catch { /* ignore */ }
  if (!ref || !params.has('topup')) return;
  const box = $('topupResult');
  box.className = 'mb-4 rounded-xl p-4 text-sm bg-gray-50 border border-gray-200';
  box.innerHTML = '<span class="spinner"></span> Checking your payment…';
  box.classList.remove('hidden');
  for (let i = 0; i < 5; i++) {
    try {
      const res = await api('sms/payments/' + encodeURIComponent(ref));
      const p = res.payment || res;
      if (p.status === 'paid' || p.walletCreditedAt) {
        box.className = 'mb-4 rounded-xl p-4 text-sm bg-emerald-50 border border-emerald-200 text-emerald-900';
        box.innerHTML = `<i class="fa-solid fa-circle-check mr-1"></i><b>Payment successful.</b> ${num(p.units)} SMS units were added to your wallet.`;
        try { localStorage.removeItem('yy_pending_topup'); } catch { /* ignore */ }
        loadBalance(); loadPayments();
        return;
      }
      if (['failed', 'cancelled', 'abandoned', 'expired'].includes(p.status)) {
        box.className = 'mb-4 rounded-xl p-4 text-sm bg-red-50 border border-red-200 text-red-800';
        box.innerHTML = `<i class="fa-solid fa-circle-xmark mr-1"></i>Payment ${esc(p.status)}. No units were added. You can try again.`;
        try { localStorage.removeItem('yy_pending_topup'); } catch { /* ignore */ }
        return;
      }
    } catch (e) { console.warn(e); }
    await new Promise((r) => setTimeout(r, 3000));
  }
  box.className = 'mb-4 rounded-xl p-4 text-sm bg-amber-50 border border-amber-200 text-amber-900';
  box.innerHTML = '<i class="fa-solid fa-clock mr-1"></i>Payment is still pending. Units are added automatically once it completes — refresh this page in a minute.';
}

async function loadPayments() {
  const body = $('paymentsBody');
  body.innerHTML = '<tr><td colspan="5" class="py-6 text-center"><span class="spinner"></span></td></tr>';
  try {
    const items = listOf(await api('sms/payments?limit=20'), ['payments', 'items']);
    body.innerHTML = items.map((p) => `<tr class="border-t border-gray-100"><td class="py-2 whitespace-nowrap">${esc(fmtDateTime(p.createdAt || p.paidAt))}</td><td class="font-mono text-xs">${esc(p.reference)}</td><td class="text-right">${num(p.units)}</td><td class="text-right">GH₵${Number(p.amountGhs || 0).toFixed(2)}</td><td class="text-right">${statusPill(p.status)}</td></tr>`).join('')
      || '<tr><td colspan="5" class="py-6 text-center text-gray-500">No top-ups yet.</td></tr>';
  } catch (e) { body.innerHTML = `<tr><td colspan="5" class="py-6 text-center text-red-600">${esc(e.message)}</td></tr>`; }
}

// ---------------------------------------------------------------- compose
/** Split a pasted list into numbers. Commas, semicolons and new lines separate numbers; spaces inside a
 *  number (e.g. "020 333 4444") are allowed, but a line like "0241234567 0201234567" is split on spaces too. */
function splitNumbers(text) {
  const out = [];
  for (const chunk of String(text).split(/[,;\n\r]+/)) {
    const c = chunk.trim(); if (!c) continue;
    if (normalizePhone(c) || !/\s/.test(c)) { out.push(c); continue; }
    out.push(...c.split(/\s+/));
  }
  return out;
}

function firstName(n) { return String(n || '').trim().split(/\s+/)[0] || ''; }

async function loadCustomers() {
  if (customerCache) return customerCache;
  const map = new Map();
  const add = (phone, name, optIn) => {
    const p = normalizePhone(phone); if (!p) return;
    const cur = map.get(p) || { phone: p, name: '', optIn: false };
    if (name && !cur.name) cur.name = String(name).slice(0, 60);
    if (optIn) cur.optIn = true;
    map.set(p, cur);
  };
  const tasks = [
    getDocs(collection(db, 'customers')).then((s) => s.forEach((d) => { const x = d.data(); add(x.phone, x.name, x.marketingOptIn === true); })),
    getDocs(query(collection(db, 'onlineOrders'), orderBy('createdAt', 'desc'), limit(2000))).then((s) => s.forEach((d) => { const x = d.data(); add(x.customerPhone, x.customerName, x.marketingOptIn === true); })),
    getDocs(query(collection(db, 'sales'), orderBy('createdAt', 'desc'), limit(3000))).then((s) => s.forEach((d) => { const x = d.data(); add(x.customerPhone, x.customerName, false); })),
  ];
  const results = await Promise.allSettled(tasks);
  results.forEach((r) => r.status === 'rejected' && console.warn('customer source failed', r.reason));
  customerCache = [...map.values()];
  return customerCache;
}

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

async function refreshRecipients() {
  const info = $('customerAudienceInfo');
  let invalid = 0;
  if (audience === 'manual') {
    const parts = splitNumbers($('manualNumbers').value);
    const seen = new Set(); recipients = [];
    parts.forEach((p) => { const n = normalizePhone(p); if (!n) { invalid++; return; } if (!seen.has(n)) { seen.add(n); recipients.push({ phone: n, fields: {} }); } });
  } else if (audience === 'csv') {
    recipients = csvRows;
  } else {
    info.innerHTML = '<span class="spinner"></span> Loading customers…';
    const list = await loadCustomers();
    const chosen = audience === 'optin' ? list.filter((c) => c.optIn) : list;
    recipients = chosen.map((c) => ({ phone: c.phone, fields: { first_name: firstName(c.name) || 'Customer', name: c.name || 'Customer' } }));
    info.innerHTML = audience === 'optin'
      ? `<p><b>${num(recipients.length)}</b> customers agreed to receive offers by SMS (from online orders & customer accounts).</p>`
      : `<p><b>${num(recipients.length)}</b> unique customer numbers from online orders, accounts and in-store sales.</p><p class="text-xs text-amber-700 mt-1"><i class="fa-solid fa-triangle-exclamation mr-1"></i>Only send promotions to people who expect to hear from you. Use “Opted-in” for marketing.</p>`;
  }
  $('recipientSummary').textContent = `${num(recipients.length)} recipient${recipients.length === 1 ? '' : 's'}${invalid ? ` · ${invalid} invalid number${invalid === 1 ? '' : 's'} skipped` : ''}`;
  updatePreview();
}

function updatePreview() {
  const text = $('smsMessage').value;
  const info = smsInfo(text);
  $('msgCounter').textContent = `${info.length} characters · ${info.pages} page${info.pages === 1 ? '' : 's'} per recipient`;
  $('msgEncoding').innerHTML = info.unicode ? '<span class="text-amber-700">Unicode (emoji/special symbols): 70 chars/page</span>' : 'Standard text: 160 chars/page';
  const sample = recipients[0]?.fields || {};
  const filled = text.replace(/\{(\w+)(?:\|([^}]*))?\}/g, (_, k, fb) => sample[k] || fb || (k === 'first_name' ? 'Ama' : k === 'name' ? 'Ama Mensah' : `{${k}}`));
  $('previewText').textContent = filled || 'Your message preview appears here.';
  $('previewSender').textContent = $('composeSender').value || 'SENDER';
}

function composeBody() {
  const message = $('smsMessage').value.trim();
  const hasFields = /\{\w+/.test(message);
  const recips = recipients.map((r) => (hasFields && Object.keys(r.fields || {}).length ? { phone: r.phone, fields: r.fields } : r.phone));
  const body = { message, recipients: recips, senderId: $('composeSender').value, audience };
  if ($('scheduleToggle').checked && $('scheduleAt').value) body.scheduleAt = new Date($('scheduleAt').value).toISOString();
  return body;
}

function validateCompose() {
  if (!recipients.length) { showToast('Add at least one valid recipient', 'error'); return false; }
  if (!$('smsMessage').value.trim()) { showToast('Type a message', 'error'); return false; }
  if (!$('composeSender').value) { showToast('No approved Sender ID. Request one in ProfJero Connect.', 'error'); return false; }
  if ($('scheduleToggle').checked) {
    const v = $('scheduleAt').value;
    if (!v || new Date(v).getTime() < Date.now() + 60000) { showToast('Pick a schedule time at least 1 minute from now', 'error'); return false; }
  }
  return true;
}

async function estimate() {
  if (!recipients.length || !$('smsMessage').value.trim()) { showToast('Add recipients and a message first', 'error'); return null; }
  const btn = $('estimateBtn'); btn.disabled = true;
  try {
    const { senderId, audience: _a, scheduleAt, ...body } = composeBody();
    const res = await api('sms/estimate', { method: 'POST', body });
    $('estimateCard').hidden = false;
    $('estimateBody').innerHTML = [
      ['Recipients', num(res.recipients)], ['Units needed', `<b>${num(res.units)}</b>`], ['Your balance', num(res.availableUnits)],
      ['Enough units?', res.sufficient ? '<span class="text-emerald-700 font-semibold">Yes</span>' : '<span class="text-red-600 font-semibold">No – buy more</span>'],
      ...(res.invalid?.length ? [['Invalid skipped', esc(res.invalid.length)]] : []),
    ].map(([k, v]) => `<dt class="text-gray-500">${k}</dt><dd class="text-right">${v}</dd>`).join('');
    return res;
  } catch (e) {
    handleError(e, 'Estimate');
    return null;
  } finally { btn.disabled = false; }
}

async function reviewAndSend(e) {
  e.preventDefault();
  if (!validateCompose()) return;
  const est = await estimate();
  if (!est) return;
  const sched = $('scheduleToggle').checked ? new Date($('scheduleAt').value) : null;
  $('confirmBody').innerHTML = [
    ['From', esc($('composeSender').value)], ['Recipients', num(est.recipients)], ['Units', num(est.units)], ['Balance after', num((est.availableUnits || 0) - (sched ? 0 : est.units))],
    ['When', sched ? esc(sched.toLocaleString()) : 'Immediately'],
  ].map(([k, v]) => `<dt class="text-gray-500">${k}</dt><dd class="text-right font-medium">${v}</dd>`).join('');
  $('confirmMsg').textContent = $('smsMessage').value.trim();
  $('confirmSend').innerHTML = `<i class="fa-solid fa-paper-plane"></i>${sched ? 'Schedule' : 'Send now'}`;
  $('confirmSend').disabled = !est.sufficient && !sched;
  if (!est.sufficient && !sched) $('confirmBody').insertAdjacentHTML('beforeend', '<p class="col-span-2 text-red-600 text-sm mt-2">Not enough units. Buy more SMS first.</p>');
  $('confirmModal').classList.add('show');
}

async function doSend() {
  const btn = $('confirmSend'); btn.disabled = true; btn.innerHTML = '<span class="spinner light"></span> Sending…';
  try {
    const res = await api('sms/send', { method: 'POST', body: { ...composeBody(), idempotencyKey: composeKey } });
    $('confirmModal').classList.remove('show');
    showToast(res.scheduled ? 'SMS scheduled ✔' : `Sending to ${num(res.batch?.totalRecipients)} recipient(s) ✔`);
    composeKey = newIdempotencyKey('yy-bulk'); // next message gets a new key
    $('smsMessage').value = ''; $('estimateCard').hidden = true; updatePreview();
    loadBalance(); loaded.delete('history');
  } catch (e) {
    handleError(e, 'Send failed');
    btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i>Try again';
  }
}

// ---------------------------------------------------------------- settings
async function loadSmsSettings() {
  try {
    const snap = await getDoc(doc(db, 'config', 'sms'));
    if (snap.exists()) {
      const d = snap.data();
      smsSettings = { senderId: d.senderId || '', adminAlertPhones: d.adminAlertPhones || [], notify: { ...NOTIFY_DEFAULTS, ...(d.notify || {}) }, templates: { ...TEMPLATE_DEFAULTS, ...(d.templates || {}) } };
    }
  } catch (e) { console.warn('sms settings', e); }
}

const NOTIFY_LABELS = {
  orderPlaced: 'Customer places an order', accepted: 'Order accepted', preparing: 'Order being prepared', ready: 'Order ready',
  out_for_delivery: 'Out for delivery', completed: 'Order completed', cancelled: 'Order cancelled', rejected: 'Order rejected',
  adminNewOrder: 'Alert admins about new orders/bookings', serviceRequest: 'Booking request received', serviceStatus: 'Booking confirmed/declined',
  saleReceipt: 'Offer SMS receipt after in-store sales',
};

function renderAutoList() {
  $('ovAuto').innerHTML = Object.entries(NOTIFY_LABELS).map(([k, label]) =>
    `<li class="flex items-center justify-between gap-2"><span>${esc(label)}</span>${smsSettings.notify[k] ? '<span class="text-emerald-700 text-xs font-semibold"><i class="fa-solid fa-check"></i> On</span>' : '<span class="text-gray-400 text-xs">Off</span>'}</li>`).join('');
}

function renderSettings() {
  $('adminPhones').value = (smsSettings.adminAlertPhones || []).map((p) => '0' + String(p).slice(3)).join(', ');
  $('settingsSender').value = smsSettings.senderId || '';
  $('notifyToggles').innerHTML = Object.entries(NOTIFY_LABELS).map(([k, label]) => `
    <label class="flex items-center justify-between gap-3"><span>${esc(label)}</span><span class="switch"><input type="checkbox" data-notify="${k}" ${smsSettings.notify[k] ? 'checked' : ''}><span class="slider"></span></span></label>`).join('');
  $('templateEditors').innerHTML = Object.entries(TEMPLATE_META).map(([k, m]) => {
    const v = smsSettings.templates[k] ?? TEMPLATE_DEFAULTS[k];
    const info = smsInfo(v);
    return `<div class="rounded-xl border border-gray-100 p-3">
      <div class="flex items-center justify-between gap-2 mb-1"><label class="field-label !mb-0" for="tpl_${k}">${esc(m.label)}</label>
        <button type="button" class="text-[11px] text-burgundy hover:underline" data-reset="${k}">Reset</button></div>
      <textarea id="tpl_${k}" data-tpl="${k}" class="field text-sm" rows="3" maxlength="480">${esc(v)}</textarea>
      <div class="flex flex-wrap items-center justify-between gap-1 mt-1">
        <div class="flex flex-wrap gap-1">${m.vars.map((x) => `<button type="button" class="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 hover:bg-gray-200 font-mono" data-insert="${k}" data-var="${x}">{${x}}</button>`).join('')}</div>
        <span class="text-[11px] text-gray-500" data-tplinfo="${k}">${info.length} chars · ~${info.pages} page(s)</span>
      </div></div>`;
  }).join('');
}

async function saveSmsSettings(e) {
  e.preventDefault();
  const phones = splitNumbers($('adminPhones').value);
  const normalized = phones.map(normalizePhone);
  if (normalized.some((p) => !p)) { showToast('One of the admin phone numbers is not a valid Ghana number', 'error'); return; }
  if (normalized.length > 5) { showToast('At most 5 admin phone numbers', 'error'); return; }
  const notify = {}; document.querySelectorAll('[data-notify]').forEach((i) => { notify[i.dataset.notify] = i.checked; });
  const templates = {};
  for (const ta of document.querySelectorAll('[data-tpl]')) {
    const v = ta.value.replace(/[<>]/g, '').trim();
    if (!v) { showToast(`Template "${TEMPLATE_META[ta.dataset.tpl].label}" cannot be empty`, 'error'); ta.focus(); return; }
    templates[ta.dataset.tpl] = v.slice(0, 480);
  }
  const data = { senderId: $('settingsSender').value, adminAlertPhones: [...new Set(normalized)], notify, templates, updatedAt: serverTimestamp(), updatedBy: auth.currentUser.uid };
  const btn = $('saveSmsSettings'); btn.disabled = true;
  try {
    await setDoc(doc(db, 'config', 'sms'), data, { merge: true });
    smsSettings = { ...smsSettings, ...data };
    showToast('Notification settings saved');
    renderAutoList(); loadSenderIds();
  } catch (err) { showToast('Could not save: ' + err.message, 'error'); }
  finally { btn.disabled = false; }
}

async function sendTest() {
  const phone = normalizePhone($('testPhone').value);
  if (!phone) { showToast('Enter a valid Ghana number', 'error'); return; }
  const btn = $('testBtn'); btn.disabled = true;
  try {
    await api('sms/test', { method: 'POST', body: { phone, senderId: $('settingsSender').value } });
    showToast('Test SMS sent to ' + phoneDisplay(phone));
    loadBalance();
  } catch (e) { handleError(e, 'Test failed'); }
  finally { btn.disabled = false; }
}

// ---------------------------------------------------------------- wiring
function wire() {
  $('smsTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) switchTab(b.dataset.tab); });
  document.addEventListener('click', (e) => { const g = e.target.closest('[data-goto]'); if (g) switchTab(g.dataset.goto); });
  $('headerBalance').addEventListener('click', () => switchTab('buy'));
  $('refreshBalance').addEventListener('click', loadBalance);

  $('audienceBtns').addEventListener('click', (e) => {
    const b = e.target.closest('[data-aud]'); if (!b) return;
    audience = b.dataset.aud;
    document.querySelectorAll('.aud-btn').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelector('[data-aud-panel=manual]').hidden = audience !== 'manual';
    document.querySelector('[data-aud-panel=csv]').hidden = audience !== 'csv';
    document.querySelector('[data-aud-panel=customers]').hidden = !['all', 'optin'].includes(audience);
    refreshRecipients();
  });
  $('manualNumbers').addEventListener('input', refreshRecipients);
  $('csvFile').addEventListener('change', async () => {
    const f = $('csvFile').files[0]; if (!f) return;
    if (f.size > 2 * 1024 * 1024) { showToast('CSV must be under 2 MB', 'error'); return; }
    const rows = parseCsv(await f.text());
    const header = (rows.shift() || []).map((h) => h.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_'));
    const pi = header.findIndex((h) => ['phone', 'number', 'mobile', 'phone_number', 'msisdn'].includes(h));
    if (pi < 0) { showToast('CSV needs a "phone" column', 'error'); csvRows = []; refreshRecipients(); return; }
    const seen = new Set(); let bad = 0;
    csvRows = [];
    rows.forEach((r) => {
      const p = normalizePhone(r[pi]); if (!p) { bad++; return; } if (seen.has(p)) return; seen.add(p);
      const fields = {}; header.forEach((h, i) => { if (i !== pi && h && r[i] !== undefined && r[i].trim()) fields[h] = r[i].trim().slice(0, 200); });
      if (fields.name && !fields.first_name) fields.first_name = firstName(fields.name);
      csvRows.push({ phone: p, fields });
    });
    if (csvRows.length > 10000) { showToast('Max 10,000 recipients per send; first 10,000 kept', 'warn'); csvRows = csvRows.slice(0, 10000); }
    showToast(`${csvRows.length} numbers loaded${bad ? `, ${bad} invalid skipped` : ''}`, bad ? 'warn' : 'success');
    refreshRecipients();
  });
  $('tokenBtns').addEventListener('click', (e) => {
    const b = e.target.closest('[data-token]'); if (!b) return;
    const ta = $('smsMessage'); const s = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, s) + b.dataset.token + ta.value.slice(ta.selectionEnd ?? s);
    ta.focus(); updatePreview();
  });
  $('smsMessage').addEventListener('input', () => { $('estimateCard').hidden = true; updatePreview(); });
  $('composeSender').addEventListener('change', updatePreview);
  $('scheduleToggle').addEventListener('change', () => {
    $('scheduleAt').disabled = !$('scheduleToggle').checked;
    if ($('scheduleToggle').checked && !$('scheduleAt').value) {
      const d = new Date(Date.now() + 3600000); d.setMinutes(0, 0, 0);
      $('scheduleAt').value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }
  });
  $('estimateBtn').addEventListener('click', estimate);
  $('composeForm').addEventListener('submit', reviewAndSend);
  $('confirmCancel').addEventListener('click', () => $('confirmModal').classList.remove('show'));
  $('confirmSend').addEventListener('click', doSend);

  $('packages').addEventListener('click', (e) => { const c = e.target.closest('[data-pkg]'); if (c) selectPackage(c); });
  $('packages').addEventListener('keydown', (e) => { const c = e.target.closest('[data-pkg]'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectPackage(c); } });
  $('customPkg').addEventListener('click', () => selectPackage($('customPkg')));
  $('customUnits').addEventListener('input', () => {
    const u = parseInt($('customUnits').value, 10) || 0;
    $('customPrice').textContent = money(u * (pricing?.unitPriceGhs || 0));
    selectPackage($('customPkg'));
  });
  $('checkoutBtn').addEventListener('click', checkout);
  $('reloadPayments').addEventListener('click', loadPayments);

  $('histTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-h]'); if (!b) return;
    document.querySelectorAll('.hist-btn').forEach((x) => { const a = x === b; x.classList.toggle('bg-burgundy', a); x.classList.toggle('text-white', a); x.classList.toggle('text-gray-600', !a); });
    document.querySelectorAll('[data-h-panel]').forEach((p) => { p.hidden = p.dataset.hPanel !== b.dataset.h; });
    if (b.dataset.h === 'campaigns') loadCampaigns();
    if (b.dataset.h === 'wallet') loadWallet(true);
  });
  $('moreBatches').addEventListener('click', () => loadBatches(false));
  $('moreWallet').addEventListener('click', () => loadWallet(false));
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-batch]'); if (b) openBatch(b.dataset.batch);
  });
  $('campaignsList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cancel]'); if (!b) return;
    if (!confirm('Cancel this scheduled message? Nothing will be sent.')) return;
    try { await api(`sms/campaigns/${encodeURIComponent(b.dataset.cancel)}/cancel`, { method: 'POST', body: {} }); showToast('Scheduled message cancelled'); loadCampaigns(); }
    catch (err) { handleError(err, 'Cancel failed'); }
  });
  $('batchClose').addEventListener('click', () => $('batchModal').classList.remove('show'));
  document.querySelectorAll('.modal-wrap').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) m.classList.remove('show'); }));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.modal-wrap.show').forEach((m) => m.classList.remove('show')); });

  $('smsSettingsForm').addEventListener('submit', saveSmsSettings);
  $('testBtn').addEventListener('click', sendTest);
  $('templateEditors').addEventListener('click', (e) => {
    const r = e.target.closest('[data-reset]');
    if (r) { const ta = $('tpl_' + r.dataset.reset); ta.value = TEMPLATE_DEFAULTS[r.dataset.reset]; ta.dispatchEvent(new Event('input')); }
    const ins = e.target.closest('[data-insert]');
    if (ins) { const ta = $('tpl_' + ins.dataset.insert); const s = ta.selectionStart ?? ta.value.length; ta.value = ta.value.slice(0, s) + `{${ins.dataset.var}}` + ta.value.slice(ta.selectionEnd ?? s); ta.focus(); ta.dispatchEvent(new Event('input')); }
  });
  $('templateEditors').addEventListener('input', (e) => {
    const ta = e.target.closest('[data-tpl]'); if (!ta) return;
    const i = smsInfo(ta.value); document.querySelector(`[data-tplinfo="${ta.dataset.tpl}"]`).textContent = `${i.length} chars · ~${i.pages} page(s)`;
  });
}

export function initSmsCenter() {
  wire();
  onAuthStateChanged(auth, async (user) => {
    if (!user) { location.href = 'index.html'; return; }
    try {
      const u = await getDoc(doc(db, 'users', user.uid));
      if (!u.exists() || u.data().role !== 'admin') {
        const legacy = await getDoc(doc(db, 'admins', user.uid)).catch(() => null);
        if (!legacy?.exists()) { location.href = 'dashboard.html'; return; }
      }
    } catch { /* role-nav handles it */ }
    await loadSmsSettings();
    loadSenderIds();
    const startTab = new URLSearchParams(location.search).get('tab') || 'overview';
    if (startTab !== 'overview') loadBalance(); // the overview tab loads it itself; other tabs need it for the header pill
    switchTab(startTab);
    checkReturnedPayment();
  });
}
