// js/online-orders.js — staff console for online orders & service requests
import { auth, db } from './firebase-config.js';
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {
  collection, query, orderBy, limit, onSnapshot, doc, getDoc, getDocs, setDoc, updateDoc, addDoc,
  serverTimestamp, runTransaction, arrayUnion
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { api } from './api.js';
import { esc, money, toDate, fmtDateTime, timeAgo, phoneDisplay, showToast, ORDER_STATUS } from './ui-utils.js';

// ------------------------------------------------------------------ state
let me = null;            // { uid, email, role, name }
let orders = [];
let services = [];
let ordering = {};
let smsStatus = { configured: false };
let filter = 'pending';
let sFilter = 'new';
let openOrderId = null;
let soundOn = false;
let knownPending = null;
let audioCtx = null;
const busy = new Set();

const FULFILLMENT = { delivery: { label: 'Delivery', icon: 'fa-motorcycle' }, pickup: { label: 'Pickup', icon: 'fa-bag-shopping' } };
const PAYMENT = { cash: 'Cash', momo: 'Mobile Money' };
const SERVICE_TYPES = { reservation: 'Table reservation', catering: 'Catering', event: 'Event booking', bulk: 'Bulk / office order' };
const ACTIVE = ['accepted', 'preparing', 'out_for_delivery'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ helpers
function isToday(d) { const t = new Date(); return d && d.toDateString() === t.toDateString(); }

function inDateRange(o) {
  const v = $('dateFilter').value;
  if (v === 'all') return true;
  const d = toDate(o.createdAt) || new Date();
  if (v === 'today') return isToday(d) || o.status === 'pending' || ACTIVE.includes(o.status) || o.status === 'ready';
  return Date.now() - d.getTime() <= Number(v) * 86400000;
}

function matchesFilter(o) {
  switch (filter) {
    case 'pending': return o.status === 'pending';
    case 'active': return ACTIVE.includes(o.status);
    case 'ready': return o.status === 'ready';
    case 'completed': return o.status === 'completed';
    case 'closed': return o.status === 'cancelled' || o.status === 'rejected';
    default: return true;
  }
}

function matchesSearch(o) {
  const q = $('orderSearch').value.trim().toLowerCase();
  if (!q) return true;
  const digits = q.replace(/\D/g, '');
  return (o.orderCode || '').toLowerCase().includes(q) || (o.customerName || '').toLowerCase().includes(q) ||
    (digits.length >= 3 && (String(o.customerPhone || '').includes(digits) || ('0' + String(o.customerPhone || '').slice(3)).includes(digits)));
}

function statusBadge(status) {
  const s = ORDER_STATUS[status] || { label: status, cls: 'bg-gray-100 text-gray-700', icon: 'fa-circle' };
  return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${s.cls}"><i class="fa-solid ${s.icon}"></i>${esc(s.label)}</span>`;
}

/** Next step(s) a staff member can take from the current status. */
function nextActions(o) {
  switch (o.status) {
    case 'pending': return [{ to: 'accepted', label: 'Accept', cls: 'btn-success', icon: 'fa-check' }, { to: 'rejected', label: 'Reject', cls: 'btn-danger', icon: 'fa-xmark' }];
    case 'accepted': return [{ to: 'preparing', label: 'Start preparing', cls: 'btn-dark', icon: 'fa-fire-burner' }];
    case 'preparing': return [{ to: 'ready', label: 'Mark ready', cls: 'btn-success', icon: 'fa-bell-concierge' }];
    case 'ready': return o.fulfillment === 'delivery'
      ? [{ to: 'out_for_delivery', label: 'Send out', cls: 'btn-dark', icon: 'fa-motorcycle' }, { to: 'completed', label: 'Complete', cls: 'btn-ghost', icon: 'fa-circle-check' }]
      : [{ to: 'completed', label: 'Picked up – complete', cls: 'btn-success', icon: 'fa-circle-check' }];
    case 'out_for_delivery': return [{ to: 'completed', label: 'Delivered – complete', cls: 'btn-success', icon: 'fa-circle-check' }];
    default: return [];
  }
}

function canCancel(o) { return ['accepted', 'preparing', 'ready', 'out_for_delivery'].includes(o.status); }

function beep() {
  if (!soundOn) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    [0, 0.22].forEach((offset, i) => {
      const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
      osc.frequency.value = i ? 1046 : 784; osc.type = 'sine';
      g.gain.setValueAtTime(0.0001, t + offset); g.gain.exponentialRampToValueAtTime(0.3, t + offset + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + offset + 0.2);
      osc.connect(g).connect(audioCtx.destination); osc.start(t + offset); osc.stop(t + offset + 0.21);
    });
  } catch (e) { /* ignore */ }
}

// ------------------------------------------------------------------ rendering: orders
function renderCounts() {
  const scope = orders.filter(inDateRange);
  const c = {
    pending: orders.filter((o) => o.status === 'pending').length,
    active: orders.filter((o) => ACTIVE.includes(o.status)).length,
    ready: orders.filter((o) => o.status === 'ready').length,
    completed: scope.filter((o) => o.status === 'completed').length,
    closed: scope.filter((o) => o.status === 'cancelled' || o.status === 'rejected').length,
    all: scope.length,
  };
  document.querySelectorAll('[data-count]').forEach((el) => { el.textContent = c[el.dataset.count] ?? 0; });
  $('secOrdersCount').textContent = c.pending + c.active + c.ready;
  $('kpiNew').textContent = c.pending;
  $('kpiActive').textContent = c.active + c.ready;
  const today = orders.filter((o) => o.status === 'completed' && isToday(toDate(o.completedAt) || toDate(o.updatedAt) || toDate(o.createdAt)));
  $('kpiDone').textContent = today.length;
  $('kpiRevenue').textContent = money(today.reduce((s, o) => s + (Number(o.totalAmount) || 0), 0));
}

function orderCard(o) {
  const f = FULFILLMENT[o.fulfillment] || { label: o.fulfillment, icon: 'fa-box' };
  const qty = (o.items || []).reduce((s, i) => s + (i.quantity || 0), 0);
  const itemsText = (o.items || []).slice(0, 3).map((i) => `${i.quantity}× ${i.name}`).join(', ') + ((o.items || []).length > 3 ? ` +${o.items.length - 3} more` : '');
  const actions = nextActions(o);
  const isBusy = busy.has(o.id);
  return `
  <article class="order-card card p-4 flex flex-col gap-3 ${o.status === 'pending' ? 'is-new' : ''}" data-id="${esc(o.id)}">
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="font-bold text-gray-900 tracking-wide">${esc(o.orderCode)}</h3>${statusBadge(o.status)}
        </div>
        <p class="text-xs text-gray-500 mt-0.5">${esc(fmtDateTime(o.createdAt))} · ${esc(timeAgo(o.createdAt))}</p>
      </div>
      <div class="text-right shrink-0">
        <p class="font-bold text-burgundy">${money(o.totalAmount)}</p>
        <p class="text-[11px] text-gray-500">${esc(PAYMENT[o.paymentMethod] || o.paymentMethod || '')}${o.paymentStatus === 'paid' ? ' · <span class="text-emerald-600 font-semibold">Paid</span>' : ''}</p>
      </div>
    </div>
    <div class="flex items-center gap-3 text-sm">
      <div class="w-9 h-9 rounded-full bg-burgundy/10 text-burgundy flex items-center justify-center shrink-0"><i class="fa-solid ${f.icon}"></i></div>
      <div class="min-w-0 flex-1">
        <p class="font-semibold truncate">${esc(o.customerName)}</p>
        <p class="text-xs text-gray-500 truncate"><a class="hover:underline" href="tel:+${esc(o.customerPhone)}">${esc(phoneDisplay(o.customerPhone))}</a> · ${esc(f.label)}${o.fulfillment === 'delivery' && o.deliveryAddress ? ' · ' + esc(o.deliveryAddress) : ''}</p>
      </div>
    </div>
    <p class="text-sm text-gray-700 line-clamp-2"><span class="font-medium">${qty} item${qty === 1 ? '' : 's'}:</span> ${esc(itemsText)}</p>
    ${o.notes ? `<p class="text-xs bg-amber-50 text-amber-900 rounded-lg px-2 py-1.5"><i class="fa-regular fa-note-sticky mr-1"></i>${esc(o.notes)}</p>` : ''}
    <div class="flex flex-wrap gap-2 mt-auto pt-1">
      ${actions.map((a) => `<button class="btn ${a.cls} flex-1 min-w-[8rem]" data-act="status" data-to="${a.to}" ${isBusy ? 'disabled' : ''}><i class="fa-solid ${a.icon}"></i>${esc(a.label)}</button>`).join('')}
      <button class="btn btn-ghost" data-act="open" aria-label="Open order details"><i class="fa-solid fa-up-right-and-down-left-from-center"></i><span class="sm:inline">Details</span></button>
    </div>
  </article>`;
}

function renderOrders() {
  renderCounts();
  const list = orders.filter(inDateRange).filter(matchesFilter).filter(matchesSearch);
  const grid = $('ordersGrid');
  if (!list.length) {
    const msg = { pending: 'No new orders right now. New orders appear here instantly.', active: 'Nothing in progress.', ready: 'No orders waiting for pickup/dispatch.' }[filter] || 'No orders match this view.';
    grid.innerHTML = `<div class="col-span-full card text-center text-gray-500 py-14 px-4"><i class="fa-solid fa-inbox text-3xl text-gray-300 mb-3"></i><p class="text-sm">${esc(msg)}</p></div>`;
  } else {
    grid.innerHTML = list.map(orderCard).join('');
  }
  if (openOrderId) renderDrawer();
}

// ------------------------------------------------------------------ drawer
function renderDrawer() {
  const o = orders.find((x) => x.id === openOrderId);
  if (!o) { closeDrawer(); return; }
  const f = FULFILLMENT[o.fulfillment] || { label: o.fulfillment, icon: 'fa-box' };
  $('drawerTitle').innerHTML = `${esc(o.orderCode)} ${statusBadge(o.status)}`;
  $('drawerSub').textContent = `Placed ${fmtDateTime(o.createdAt)} · ${timeAgo(o.createdAt)}`;
  const hist = [...(o.statusHistory || [])].sort((a, b) => (toDate(a.at)?.getTime() || 0) - (toDate(b.at)?.getTime() || 0));
  const sms = o.smsSent || {};
  $('drawerBody').innerHTML = `
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
      <div class="rounded-xl bg-gray-50 p-3">
        <p class="text-[11px] uppercase tracking-wide text-gray-500 font-semibold mb-1">Customer</p>
        <p class="font-semibold">${esc(o.customerName)}</p>
        <p class="text-sm"><a class="text-burgundy hover:underline" href="tel:+${esc(o.customerPhone)}"><i class="fa-solid fa-phone mr-1"></i>${esc(phoneDisplay(o.customerPhone))}</a></p>
        ${o.customerEmail ? `<p class="text-xs text-gray-500 truncate">${esc(o.customerEmail)}</p>` : ''}
        ${o.customerUid ? '<p class="text-[11px] text-emerald-700 mt-1"><i class="fa-solid fa-user-check mr-1"></i>Registered customer</p>' : '<p class="text-[11px] text-gray-500 mt-1">Guest checkout</p>'}
      </div>
      <div class="rounded-xl bg-gray-50 p-3">
        <p class="text-[11px] uppercase tracking-wide text-gray-500 font-semibold mb-1">${esc(f.label)}</p>
        ${o.fulfillment === 'delivery'
          ? `<p class="text-sm font-medium">${esc(o.deliveryAddress)}</p>${o.landmark ? `<p class="text-xs text-gray-500">Landmark: ${esc(o.landmark)}</p>` : ''}
             <a class="text-xs text-burgundy hover:underline" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.deliveryAddress + ' ' + (o.landmark || ''))}"><i class="fa-solid fa-map-location-dot mr-1"></i>Open in Maps</a>`
          : '<p class="text-sm">Customer will pick up at the store.</p>'}
        <p class="text-xs text-gray-500 mt-1">ETA given: ${esc(o.estimatedMinutes || '—')} min</p>
      </div>
    </div>
    ${o.notes ? `<div class="rounded-xl bg-amber-50 text-amber-900 text-sm p-3 mb-4"><i class="fa-regular fa-note-sticky mr-1"></i>${esc(o.notes)}</div>` : ''}
    ${o.statusReason ? `<div class="rounded-xl bg-red-50 text-red-800 text-sm p-3 mb-4"><i class="fa-solid fa-circle-info mr-1"></i>${esc(o.statusReason)}</div>` : ''}
    <div class="rounded-xl border border-gray-100 mb-4 overflow-hidden">
      <table class="w-full text-sm">
        <thead class="bg-gray-50 text-gray-500 text-xs"><tr><th class="text-left font-semibold p-2.5">Item</th><th class="p-2.5 font-semibold">Qty</th><th class="text-right p-2.5 font-semibold">Total</th></tr></thead>
        <tbody>
          ${(o.items || []).map((i) => `<tr class="border-t border-gray-100"><td class="p-2.5"><p class="font-medium">${esc(i.name)}</p>${i.note ? `<p class="text-xs text-gray-500">“${esc(i.note)}”</p>` : ''}<p class="text-xs text-gray-400">${money(i.price)} each</p></td><td class="p-2.5 text-center">${esc(i.quantity)}</td><td class="p-2.5 text-right font-medium">${money(i.lineTotal ?? i.price * i.quantity)}</td></tr>`).join('')}
        </tbody>
        <tfoot class="text-sm">
          <tr class="border-t border-gray-100"><td class="p-2.5 text-gray-500" colspan="2">Subtotal</td><td class="p-2.5 text-right">${money(o.subtotal)}</td></tr>
          <tr><td class="px-2.5 pb-2 text-gray-500" colspan="2">Delivery</td><td class="px-2.5 pb-2 text-right">${money(o.deliveryFee)}</td></tr>
          <tr class="border-t border-gray-200 font-bold"><td class="p-2.5" colspan="2">Total</td><td class="p-2.5 text-right text-burgundy">${money(o.totalAmount)}</td></tr>
        </tfoot>
      </table>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-gray-50 p-3 mb-4">
      <div><p class="text-sm font-semibold">Payment: ${esc(PAYMENT[o.paymentMethod] || o.paymentMethod)}</p><p class="text-xs text-gray-500">${o.paymentStatus === 'paid' ? 'Marked as paid' : 'Not yet paid'}</p></div>
      ${o.status !== 'cancelled' && o.status !== 'rejected' ? `<button class="btn ${o.paymentStatus === 'paid' ? 'btn-ghost' : 'btn-primary'}" data-dact="togglePaid"><i class="fa-solid fa-money-bill-wave"></i>${o.paymentStatus === 'paid' ? 'Mark unpaid' : 'Mark paid'}</button>` : ''}
    </div>
    <div class="mb-4">
      <p class="text-[11px] uppercase tracking-wide text-gray-500 font-semibold mb-2">Timeline</p>
      <ul class="timeline text-sm">
        ${hist.map((h) => `<li><span class="font-medium">${esc(ORDER_STATUS[h.status]?.label || h.status)}</span> <span class="text-xs text-gray-500">· ${esc(fmtDateTime(h.at))}${h.byName ? ' · ' + esc(h.byName) : h.by === 'customer' ? ' · customer' : ''}</span>${sms[h.status] ? ' <i class="fa-solid fa-comment-sms text-emerald-600" title="SMS sent"></i>' : ''}</li>`).join('')}
      </ul>
    </div>
    ${o.saleId ? `<a class="text-sm text-burgundy hover:underline" href="sale-details.html?id=${encodeURIComponent(o.saleId)}"><i class="fa-solid fa-receipt mr-1"></i>View recorded sale</a>` : ''}
  `;
  const acts = nextActions(o);
  const isBusy = busy.has(o.id);
  $('drawerActions').innerHTML = `
    <div class="flex flex-wrap gap-2">
      ${acts.map((a) => `<button class="btn ${a.cls} flex-1 min-w-[9rem]" data-dact="status" data-to="${a.to}" ${isBusy ? 'disabled' : ''}><i class="fa-solid ${a.icon}"></i>${esc(a.label)}</button>`).join('')}
      ${canCancel(o) ? `<button class="btn btn-danger" data-dact="status" data-to="cancelled" ${isBusy ? 'disabled' : ''}><i class="fa-solid fa-ban"></i>Cancel order</button>` : ''}
      ${smsStatus.configured ? `<button class="btn btn-ghost" data-dact="resendSms" ${isBusy ? 'disabled' : ''}><i class="fa-solid fa-comment-sms"></i>Resend SMS</button>` : ''}
      <a class="btn btn-ghost" href="tel:+${esc(o.customerPhone)}"><i class="fa-solid fa-phone"></i>Call</a>
    </div>`;
}

function openDrawer(id) {
  openOrderId = id;
  renderDrawer();
  $('orderDrawer').classList.add('open');
  $('orderDrawer').setAttribute('aria-hidden', 'false');
  $('drawerOverlay').classList.add('show');
}

function closeDrawer() {
  openOrderId = null;
  $('orderDrawer').classList.remove('open');
  $('orderDrawer').setAttribute('aria-hidden', 'true');
  $('drawerOverlay').classList.remove('show');
}

// ------------------------------------------------------------------ prompt modal
function prompt({ title, text, fields = [], okLabel = 'Confirm', okClass = 'btn-dark' }) {
  return new Promise((resolve) => {
    $('promptTitle').textContent = title;
    $('promptText').textContent = text || '';
    $('promptFields').innerHTML = fields.map((f) => `
      <div><label class="field-label" for="pf_${f.name}">${esc(f.label)}</label>
      ${f.type === 'textarea' ? `<textarea id="pf_${f.name}" class="field" rows="3" maxlength="${f.max || 160}" placeholder="${esc(f.placeholder || '')}">${esc(f.value || '')}</textarea>`
        : `<input id="pf_${f.name}" class="field" type="${f.type || 'text'}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.maxNum !== undefined ? `max="${f.maxNum}"` : ''} maxlength="${f.max || 160}" value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder || '')}">`}
      ${f.hint ? `<p class="text-xs text-gray-500 mt-1">${esc(f.hint)}</p>` : ''}</div>`).join('');
    const ok = $('promptOk');
    ok.textContent = okLabel;
    ok.className = 'btn ' + okClass;
    const modal = $('promptModal');
    modal.classList.add('show');
    const first = modal.querySelector('input,textarea');
    if (first) setTimeout(() => first.focus(), 50);
    const done = (val) => { modal.classList.remove('show'); ok.onclick = null; $('promptCancel').onclick = null; resolve(val); };
    ok.onclick = () => {
      const out = {};
      fields.forEach((f) => { out[f.name] = $('pf_' + f.name).value.trim(); });
      done(out);
    };
    $('promptCancel').onclick = () => done(null);
  });
}

// ------------------------------------------------------------------ actions
async function notifyCustomer(orderId, force = false) {
  if (!smsStatus.configured) return;
  try {
    const r = await api(`orders/${orderId}/notify`, { method: 'POST', body: { force } });
    if (r.ok) showToast('Customer notified by SMS');
    else if (force && r.skipped) showToast(r.error || 'SMS not sent', 'warn');
  } catch (e) {
    showToast('Status saved, but SMS failed: ' + e.message, 'warn');
  }
}

/** Build sale items (with recipes for stock deduction) from the current menu. */
async function buildSaleItems(o) {
  const [menuSnap, stockSnap] = await Promise.all([getDocs(collection(db, 'menu')), getDocs(collection(db, 'stock'))]);
  const menu = new Map(); menuSnap.forEach((d) => menu.set(d.id, { id: d.id, ...d.data() }));
  const packaging = [];
  stockSnap.forEach((d) => { const s = d.data(); if (s.type === 'packaging' && (s.quantity || 0) > 0) packaging.push({ id: d.id, ...s }); });
  packaging.sort((a, b) => (a.minPrice || 0) - (b.minPrice || 0));
  const pickPackaging = (price) => packaging.find((p) => price >= (p.minPrice || 0) && price < (p.maxPrice ?? Infinity)) || packaging[packaging.length - 1] || null;

  return (o.items || []).map((i) => {
    const m = menu.get(i.menuId) || {};
    const recipe = [...(m.recipe || [])];
    const pack = pickPackaging(i.price);
    if (pack && !recipe.some((r) => r.stockId === pack.id)) recipe.push({ stockId: pack.id, quantity: 1 });
    return {
      menuId: i.menuId, optionId: i.optionId || 'default', name: i.name, price: i.price, basePrice: i.price,
      quantity: i.quantity, serviceType: 'takeaway', recipe, packagingItem: pack ? { id: pack.id, name: pack.name } : null,
    };
  });
}

async function deductInventory(saleItems) {
  const totals = {};
  saleItems.forEach((it) => (it.recipe || []).forEach((r) => { if (r.stockId) totals[r.stockId] = (totals[r.stockId] || 0) + (Number(r.quantity) || 0) * it.quantity; }));
  const entries = Object.entries(totals).filter(([, q]) => q > 0);
  // One transaction for all items: either all stock is deducted or none.
  await runTransaction(db, async (tx) => {
    const refs = entries.map(([id]) => doc(db, 'stock', id));
    const snaps = [];
    for (const ref of refs) snaps.push(await tx.get(ref));
    snaps.forEach((snap, idx) => {
      if (!snap.exists()) return; // stock item deleted – skip
      const cur = snap.data().quantity || 0;
      if (cur < entries[idx][1]) throw new Error(`Insufficient stock for ${snap.data().name || 'an item'}`);
    });
    snaps.forEach((snap, idx) => {
      if (!snap.exists()) return;
      tx.update(refs[idx], { quantity: (snap.data().quantity || 0) - entries[idx][1], updatedAt: serverTimestamp() });
    });
  });
}

async function recordSale(o) {
  const saleItems = await buildSaleItems(o);
  let deducted = true;
  try {
    await deductInventory(saleItems);
  } catch (e) {
    if (!confirm(`${e.message}.\n\nComplete the order anyway WITHOUT deducting stock?`)) throw new Error('Completion cancelled');
    deducted = false;
  }
  const ref = await addDoc(collection(db, 'sales'), {
    items: saleItems,
    subtotal: o.subtotal, discount: 0, discountPercent: 0, deliveryFee: o.deliveryFee || 0,
    totalAmount: o.totalAmount, amountReceived: o.totalAmount, change: 0,
    paymentMethod: o.paymentMethod === 'momo' ? 'momo' : 'cash',
    userId: me.uid, userEmail: me.email,
    date: new Date().toISOString().split('T')[0], createdAt: serverTimestamp(),
    status: 'completed', paymentStatus: 'paid', deliveryStatus: 'delivered',
    customerName: o.customerName, customerPhone: o.customerPhone,
    source: 'online', onlineOrderId: o.id, orderCode: o.orderCode, inventoryDeducted: deducted,
  });
  return ref.id;
}

async function changeStatus(orderId, to) {
  const o = orders.find((x) => x.id === orderId);
  if (!o || busy.has(orderId)) return;
  const update = { status: to, updatedAt: serverTimestamp() };

  if (to === 'accepted') {
    const r = await prompt({ title: `Accept ${o.orderCode}?`, text: 'Tell the customer roughly when it will be ready.', okLabel: 'Accept order', okClass: 'btn-success',
      fields: [{ name: 'eta', label: 'Ready in (minutes)', type: 'number', min: 5, maxNum: 240, value: o.estimatedMinutes || ordering.estimatedMinutes || 30 }] });
    if (!r) return;
    const eta = Math.max(5, Math.min(240, parseInt(r.eta, 10) || 30));
    update.estimatedMinutes = eta;
  }
  if (to === 'rejected' || to === 'cancelled') {
    const r = await prompt({ title: to === 'rejected' ? `Reject ${o.orderCode}?` : `Cancel ${o.orderCode}?`, text: 'The customer will see this reason (and get it by SMS if enabled).',
      okLabel: to === 'rejected' ? 'Reject order' : 'Cancel order', okClass: 'btn-danger',
      fields: [{ name: 'reason', label: 'Reason', type: 'textarea', max: 120, placeholder: 'e.g. Sorry, we are out of this item today.' }] });
    if (!r) return;
    update.statusReason = r.reason.replace(/[<>]/g, '').slice(0, 120);
  }

  busy.add(orderId); renderOrders();
  try {
    if (to === 'completed' && !o.saleId) {
      update.saleId = await recordSale(o);
      update.paymentStatus = 'paid';
      update.completedAt = serverTimestamp();
    } else if (to === 'completed') {
      update.completedAt = serverTimestamp();
    }
    update.statusHistory = arrayUnion({ status: to, at: new Date(), by: me.uid, byName: me.name });
    await updateDoc(doc(db, 'onlineOrders', orderId), update);
    showToast(`${o.orderCode}: ${ORDER_STATUS[to]?.label || to}`);
    notifyCustomer(orderId);
  } catch (e) {
    console.error(e);
    if (e.message !== 'Completion cancelled') showToast('Could not update order: ' + e.message, 'error');
  } finally {
    busy.delete(orderId); renderOrders();
  }
}

async function togglePaid(orderId) {
  const o = orders.find((x) => x.id === orderId);
  if (!o) return;
  try {
    await updateDoc(doc(db, 'onlineOrders', orderId), { paymentStatus: o.paymentStatus === 'paid' ? 'pending' : 'paid', updatedAt: serverTimestamp() });
  } catch (e) { showToast('Could not update payment: ' + e.message, 'error'); }
}

function printTicket(o) {
  const w = window.open('', '_blank', 'width=380,height=640');
  if (!w) { showToast('Allow pop-ups to print tickets', 'warn'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(o.orderCode)}</title>
  <style>body{font-family:ui-monospace,Menlo,monospace;font-size:13px;margin:12px;color:#000}h1{font-size:20px;margin:0 0 4px}hr{border:0;border-top:1px dashed #000;margin:8px 0}table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}.r{text-align:right}</style></head><body>
  <h1>${esc(o.orderCode)}</h1><div>${esc(fmtDateTime(o.createdAt))}</div><div><b>${esc((FULFILLMENT[o.fulfillment] || {}).label || o.fulfillment)}</b></div><hr>
  <div>${esc(o.customerName)} · ${esc(phoneDisplay(o.customerPhone))}</div>${o.fulfillment === 'delivery' ? `<div>${esc(o.deliveryAddress)}${o.landmark ? ' (' + esc(o.landmark) + ')' : ''}</div>` : ''}<hr>
  <table>${(o.items || []).map((i) => `<tr><td>${esc(i.quantity)}×</td><td>${esc(i.name)}${i.note ? `<br><i>${esc(i.note)}</i>` : ''}</td><td class="r">${money(i.lineTotal ?? i.price * i.quantity)}</td></tr>`).join('')}</table><hr>
  <table><tr><td>Delivery</td><td class="r">${money(o.deliveryFee)}</td></tr><tr><td><b>TOTAL</b></td><td class="r"><b>${money(o.totalAmount)}</b></td></tr><tr><td>Payment</td><td class="r">${esc(PAYMENT[o.paymentMethod] || '')} ${o.paymentStatus === 'paid' ? '(PAID)' : ''}</td></tr></table>
  ${o.notes ? `<hr><div>Note: ${esc(o.notes)}</div>` : ''}<script>window.onload=()=>{window.print();}<\/script></body></html>`);
  w.document.close();
}

// ------------------------------------------------------------------ services
function serviceMatches(r) {
  if (sFilter === 'new') return r.status === 'new';
  if (sFilter === 'confirmed') return r.status === 'confirmed';
  if (sFilter === 'done') return ['declined', 'completed', 'cancelled'].includes(r.status);
  return true;
}

function renderServices() {
  const counts = { new: 0, confirmed: 0, done: 0, all: services.length };
  services.forEach((r) => { if (r.status === 'new') counts.new++; else if (r.status === 'confirmed') counts.confirmed++; else counts.done++; });
  document.querySelectorAll('[data-scount]').forEach((el) => { el.textContent = counts[el.dataset.scount]; });
  $('secServicesCount').textContent = counts.new;
  const list = services.filter(serviceMatches);
  const el = $('servicesList');
  if (!list.length) {
    el.innerHTML = '<div class="col-span-full card text-center text-gray-500 py-14"><i class="fa-regular fa-calendar text-3xl text-gray-300 mb-3"></i><p class="text-sm">No booking or catering requests here.</p></div>';
    return;
  }
  const badge = { new: 'bg-amber-100 text-amber-800', confirmed: 'bg-emerald-100 text-emerald-800', declined: 'bg-red-100 text-red-700', completed: 'bg-gray-200 text-gray-800', cancelled: 'bg-red-100 text-red-700' };
  el.innerHTML = list.map((r) => `
    <article class="card p-4 flex flex-col gap-2" data-sid="${esc(r.id)}">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0"><p class="font-bold">${esc(SERVICE_TYPES[r.type] || r.type)}</p><p class="text-xs text-gray-500">${esc(r.requestCode)} · received ${esc(timeAgo(r.createdAt))}</p></div>
        <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold capitalize ${badge[r.status] || 'bg-gray-100'}">${esc(r.status)}</span>
      </div>
      <div class="grid grid-cols-2 gap-2 text-sm">
        <p><i class="fa-regular fa-calendar text-gray-400 mr-1"></i>${esc(r.date)} ${esc(r.time || '')}</p>
        <p><i class="fa-solid fa-user-group text-gray-400 mr-1"></i>${r.guests ? esc(r.guests) + ' guests' : '—'}</p>
        <p class="col-span-2 truncate"><i class="fa-regular fa-user text-gray-400 mr-1"></i>${esc(r.name)} · <a class="text-burgundy hover:underline" href="tel:+${esc(r.phone)}">${esc(phoneDisplay(r.phone))}</a></p>
      </div>
      ${r.details ? `<p class="text-sm text-gray-700 bg-gray-50 rounded-lg p-2 whitespace-pre-line">${esc(r.details)}</p>` : ''}
      ${r.statusReason ? `<p class="text-xs text-red-700">${esc(r.statusReason)}</p>` : ''}
      <div class="flex flex-wrap gap-2 mt-auto pt-1">
        ${r.status === 'new' ? `<button class="btn btn-success flex-1" data-sact="confirmed"><i class="fa-solid fa-check"></i>Confirm</button><button class="btn btn-danger" data-sact="declined"><i class="fa-solid fa-xmark"></i>Decline</button>` : ''}
        ${r.status === 'confirmed' ? `<button class="btn btn-dark flex-1" data-sact="completed"><i class="fa-solid fa-flag-checkered"></i>Mark done</button><button class="btn btn-danger" data-sact="cancelled">Cancel</button>` : ''}
        <a class="btn btn-ghost" href="tel:+${esc(r.phone)}"><i class="fa-solid fa-phone"></i>Call</a>
      </div>
    </article>`).join('');
}

async function changeServiceStatus(id, to) {
  const r = services.find((x) => x.id === id);
  if (!r) return;
  const update = { status: to, updatedAt: serverTimestamp(), statusHistory: arrayUnion({ status: to, at: new Date(), by: me.uid, byName: me.name }) };
  if (to === 'declined' || to === 'cancelled') {
    const res = await prompt({ title: to === 'declined' ? 'Decline request?' : 'Cancel booking?', fields: [{ name: 'reason', label: 'Reason for the customer', type: 'textarea', max: 120 }], okClass: 'btn-danger', okLabel: 'Confirm' });
    if (!res) return;
    update.statusReason = res.reason.replace(/[<>]/g, '').slice(0, 120);
  }
  try {
    await updateDoc(doc(db, 'serviceRequests', id), update);
    showToast('Request updated');
    if (smsStatus.configured && (to === 'confirmed' || to === 'declined')) {
      api(`services/${id}/notify`, { method: 'POST', body: {} })
        .then((x) => x.ok && showToast('Customer notified by SMS'))
        .catch((e) => showToast('Saved, but SMS failed: ' + e.message, 'warn'));
    }
  } catch (e) { showToast('Could not update: ' + e.message, 'error'); }
}

// ------------------------------------------------------------------ settings
function fillSettingsForm() {
  const f = $('orderingForm');
  const cfg = ordering;
  ['enabled', 'acceptingOrders', 'servicesEnabled', 'pickupEnabled', 'deliveryEnabled'].forEach((k) => { f.elements[k].checked = cfg[k] !== false; });
  ['storeName', 'businessPhone', 'tagline', 'address', 'announcement', 'openTime', 'closeTime', 'deliveryFee', 'freeDeliveryOver', 'minOrder', 'estimatedMinutes', 'momoNumber', 'momoName']
    .forEach((k) => { if (f.elements[k]) f.elements[k].value = cfg[k] ?? ''; });
  const pms = cfg.paymentMethods || ['cash', 'momo'];
  f.elements.pm_cash.checked = pms.includes('cash');
  f.elements.pm_momo.checked = pms.includes('momo');
  const days = cfg.openDays || [0, 1, 2, 3, 4, 5, 6];
  $('openDays').innerHTML = DAYS.map((d, i) => `<label class="cursor-pointer"><input type="checkbox" class="peer sr-only" name="day" value="${i}" ${days.includes(i) ? 'checked' : ''}><span class="inline-block px-3 py-1.5 rounded-lg border border-gray-200 text-sm peer-checked:bg-burgundy peer-checked:text-white peer-checked:border-burgundy peer-focus-visible:ring-2 peer-focus-visible:ring-yum-yellow">${d}</span></label>`).join('');
  syncAcceptToggles();
}

function syncAcceptToggles() {
  const on = ordering.enabled !== false && ordering.acceptingOrders !== false;
  [$('acceptingToggle'), $('acceptingToggleMobile')].forEach((t) => { if (t) { t.checked = on; t.disabled = me?.role !== 'admin'; } });
  $('acceptingLabel').textContent = on ? 'Accepting orders' : 'Orders paused';
}

async function saveSettings(e) {
  e.preventDefault();
  const f = $('orderingForm');
  const num = (k, d = 0) => { const n = parseFloat(f.elements[k].value); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : d; };
  const txt = (k, max) => f.elements[k].value.replace(/[<>]/g, '').trim().slice(0, max);
  const paymentMethods = [f.elements.pm_cash.checked && 'cash', f.elements.pm_momo.checked && 'momo'].filter(Boolean);
  if (!paymentMethods.length) { showToast('Choose at least one payment method', 'error'); return; }
  if (!f.elements.pickupEnabled.checked && !f.elements.deliveryEnabled.checked) { showToast('Enable pickup or delivery', 'error'); return; }
  const openDays = [...f.querySelectorAll('input[name=day]:checked')].map((x) => Number(x.value));
  if (!openDays.length) { showToast('Choose at least one open day', 'error'); return; }
  const data = {
    enabled: f.elements.enabled.checked, acceptingOrders: f.elements.acceptingOrders.checked, servicesEnabled: f.elements.servicesEnabled.checked,
    pickupEnabled: f.elements.pickupEnabled.checked, deliveryEnabled: f.elements.deliveryEnabled.checked,
    storeName: txt('storeName', 40) || 'Yum Yard', businessPhone: txt('businessPhone', 15), tagline: txt('tagline', 80), address: txt('address', 150), announcement: txt('announcement', 160),
    openTime: f.elements.openTime.value || '08:00', closeTime: f.elements.closeTime.value || '21:00', openDays,
    deliveryFee: num('deliveryFee', 0), freeDeliveryOver: num('freeDeliveryOver', 0), minOrder: num('minOrder', 0),
    estimatedMinutes: Math.max(5, Math.min(240, Math.round(num('estimatedMinutes', 30)))),
    paymentMethods, momoNumber: txt('momoNumber', 15), momoName: txt('momoName', 40),
    updatedAt: serverTimestamp(), updatedBy: me.uid,
  };
  const btn = $('saveOrderingBtn');
  btn.disabled = true;
  try {
    await setDoc(doc(db, 'config', 'onlineOrdering'), data, { merge: true });
    ordering = { ...ordering, ...data };
    syncAcceptToggles();
    showToast('Ordering settings saved');
  } catch (err) { showToast('Could not save: ' + err.message, 'error'); }
  finally { btn.disabled = false; }
}

async function setAccepting(on) {
  if (me?.role !== 'admin') { showToast('Only admins can pause ordering', 'warn'); syncAcceptToggles(); return; }
  try {
    await setDoc(doc(db, 'config', 'onlineOrdering'), on ? { acceptingOrders: true, enabled: true, updatedAt: serverTimestamp() } : { acceptingOrders: false, updatedAt: serverTimestamp() }, { merge: true });
    ordering.acceptingOrders = on; if (on) ordering.enabled = true;
    syncAcceptToggles();
    if ($('orderingForm').elements.acceptingOrders) { $('orderingForm').elements.acceptingOrders.checked = on; if (on) $('orderingForm').elements.enabled.checked = true; }
    showToast(on ? 'Now accepting online orders' : 'Online orders paused', on ? 'success' : 'warn');
  } catch (e) { showToast('Could not change: ' + e.message, 'error'); syncAcceptToggles(); }
}

// ------------------------------------------------------------------ wiring
function switchSection(name) {
  document.querySelectorAll('.section-btn').forEach((b) => {
    const active = b.dataset.section === name;
    b.classList.toggle('bg-burgundy', active); b.classList.toggle('text-white', active); b.classList.toggle('text-gray-600', !active);
  });
  ['orders', 'services', 'settings'].forEach((s) => { $('section-' + s).hidden = s !== name; });
  $('kpis').hidden = name === 'settings';
  const url = new URL(location.href); url.searchParams.set('tab', name); history.replaceState(null, '', url);
}

function wire() {
  document.querySelectorAll('.section-btn').forEach((b) => b.addEventListener('click', () => switchSection(b.dataset.section)));
  $('statusTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]'); if (!b) return;
    filter = b.dataset.filter;
    document.querySelectorAll('#statusTabs .tab-btn').forEach((x) => x.classList.toggle('active', x === b));
    renderOrders();
  });
  $('serviceTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sfilter]'); if (!b) return;
    sFilter = b.dataset.sfilter;
    document.querySelectorAll('#serviceTabs .tab-btn').forEach((x) => x.classList.toggle('active', x === b));
    renderServices();
  });
  $('orderSearch').addEventListener('input', renderOrders);
  $('dateFilter').addEventListener('change', renderOrders);
  $('ordersGrid').addEventListener('click', (e) => {
    const card = e.target.closest('[data-id]'); if (!card) return;
    const btn = e.target.closest('[data-act]');
    if (btn?.dataset.act === 'status') changeStatus(card.dataset.id, btn.dataset.to);
    else if (btn?.dataset.act === 'open' || (!btn && !e.target.closest('a'))) openDrawer(card.dataset.id);
  });
  $('drawerActions').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dact]'); if (!b || !openOrderId) return;
    if (b.dataset.dact === 'status') changeStatus(openOrderId, b.dataset.to);
    if (b.dataset.dact === 'resendSms') notifyCustomer(openOrderId, true);
  });
  $('drawerBody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dact]'); if (!b || !openOrderId) return;
    if (b.dataset.dact === 'togglePaid') togglePaid(openOrderId);
  });
  $('servicesList').addEventListener('click', (e) => {
    const card = e.target.closest('[data-sid]'); const b = e.target.closest('[data-sact]');
    if (card && b) changeServiceStatus(card.dataset.sid, b.dataset.sact);
  });
  $('closeDrawer').addEventListener('click', closeDrawer);
  $('drawerOverlay').addEventListener('click', closeDrawer);
  $('printBtn').addEventListener('click', () => { const o = orders.find((x) => x.id === openOrderId); if (o) printTicket(o); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if ($('promptModal').classList.contains('show')) $('promptCancel').click();
    else if (openOrderId) closeDrawer();
  });
  $('orderingForm').addEventListener('submit', saveSettings);
  [$('acceptingToggle'), $('acceptingToggleMobile')].forEach((t) => t?.addEventListener('change', () => setAccepting(t.checked)));
  try { soundOn = localStorage.getItem('yy_order_sound') === '1'; } catch { /* storage blocked */ }
  const paintSound = () => { $('soundBtn').innerHTML = `<i class="fa-solid ${soundOn ? 'fa-volume-high text-emerald-600' : 'fa-volume-xmark'}"></i>`; };
  paintSound();
  $('soundBtn').addEventListener('click', () => {
    soundOn = !soundOn; paintSound(); if (soundOn) beep();
    try { localStorage.setItem('yy_order_sound', soundOn ? '1' : '0'); } catch { /* ignore */ }
    if (soundOn && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    showToast(soundOn ? 'New-order alerts on' : 'New-order alerts off', 'info');
  });
  setInterval(renderOrders, 60000); // refresh "x min ago"
}

function setLive(ok, text) {
  $('liveStatus').innerHTML = `<span class="inline-block w-2 h-2 rounded-full ${ok ? 'bg-emerald-500' : 'bg-red-500'} mr-1"></span>${esc(text)}`;
}

function startListeners() {
  onSnapshot(query(collection(db, 'onlineOrders'), orderBy('createdAt', 'desc'), limit(300)), (snap) => {
    orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const pendingIds = new Set(orders.filter((o) => o.status === 'pending').map((o) => o.id));
    if (knownPending) {
      const fresh = [...pendingIds].filter((id) => !knownPending.has(id));
      if (fresh.length) {
        beep();
        const o = orders.find((x) => x.id === fresh[0]);
        showToast(`New order ${o?.orderCode || ''} – ${money(o?.totalAmount)}`, 'info');
        if (soundOn && 'Notification' in window && Notification.permission === 'granted' && document.hidden) {
          try { new Notification('New Yum Yard order', { body: `${o?.orderCode} · ${o?.customerName} · ${money(o?.totalAmount)}`, icon: 'images/yumyard-logo-bg.png' }); } catch { /* ignore */ }
        }
      }
    }
    knownPending = pendingIds;
    setLive(true, `Live · updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    renderOrders();
  }, (err) => {
    console.error(err);
    setLive(false, 'Connection problem – retrying');
    $('ordersGrid').innerHTML = `<div class="col-span-full card text-center text-red-600 py-12 text-sm">Could not load orders: ${esc(err.message)}</div>`;
  });

  onSnapshot(query(collection(db, 'serviceRequests'), orderBy('createdAt', 'desc'), limit(200)), (snap) => {
    services = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderServices();
  }, (err) => console.warn('service requests', err));

  onSnapshot(doc(db, 'config', 'onlineOrdering'), (snap) => {
    ordering = snap.exists() ? snap.data() : {};
    if (!$('section-settings').hidden && document.activeElement?.closest('#orderingForm')) { syncAcceptToggles(); return; } // don't clobber edits
    fillSettingsForm();
  }, () => {});
}

async function loadSmsStatus() {
  try {
    smsStatus = await api('sms/status');
  } catch (e) {
    smsStatus = { configured: false, error: e.message };
  }
  const w = $('setupWarning');
  const msgs = [];
  if (smsStatus.error && smsStatus.error.includes('not configured')) msgs.push('The server is missing <b>FIREBASE_SERVICE_ACCOUNT</b>, so customers cannot place orders yet. See SETUP.md.');
  else if (smsStatus.firestore === false) msgs.push('The server is missing <b>FIREBASE_SERVICE_ACCOUNT</b>, so customers cannot place orders yet. See SETUP.md.');
  if (smsStatus.configured === false && !smsStatus.error) msgs.push('SMS is not configured (<b>PROFJERO_API_KEY</b>), so customers will not get SMS updates.');
  if (smsStatus.configured && !smsStatus.senderId) msgs.push(`No SMS Sender ID selected. <a class="underline font-semibold" href="sms.html?tab=settings">Choose one in SMS Center</a>.`);
  if (msgs.length && me?.role === 'admin') { w.innerHTML = msgs.map((m) => `<p><i class="fa-solid fa-triangle-exclamation mr-1"></i>${m}</p>`).join(''); w.classList.remove('hidden'); }
  if (openOrderId) renderDrawer();
}

export function initOnlineOrders() {
  wire();
  const tab = new URLSearchParams(location.search).get('tab');
  onAuthStateChanged(auth, async (user) => {
    if (!user) { location.href = 'index.html'; return; }
    let role = 'staff', name = user.email;
    try {
      const u = await getDoc(doc(db, 'users', user.uid));
      if (u.exists()) { role = u.data().role || 'staff'; name = u.data().displayName || u.data().username || user.email; }
    } catch { /* role-nav handles non-staff */ }
    me = { uid: user.uid, email: user.email, role, name };
    document.querySelectorAll('[data-admin-only]').forEach((el) => { el.hidden = role !== 'admin'; });
    switchSection(tab === 'services' ? 'services' : tab === 'settings' && role === 'admin' ? 'settings' : 'orders');
    startListeners();
    loadSmsStatus();
  });
}
