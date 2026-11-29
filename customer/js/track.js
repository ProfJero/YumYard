// customer/js/track.js — live order tracking, order history, profile
import { collection, query, where, onSnapshot } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { $, esc, money, api, toast, store, db, normalizePhone, localPhone, fmtTime, toDate, onUser, initAccountUi, saveProfile, STATUS_STEPS, STATUS_TEXT } from './common.js';

let view = 'track';
let pollTimer = null;
let tracked = null; // { kind: 'order'|'service', code, phone }
let unsubOrders = null, unsubBookings = null;
let user = null, prof = null;
let myOrders = [];

const SERVICE_NAMES = { reservation: 'Table reservation', catering: 'Catering', event: 'Event booking', bulk: 'Bulk / office order' };
const SERVICE_STATUS = { new: ['Request received', 'bg-amber-100 text-amber-800'], confirmed: ['Confirmed', 'bg-emerald-100 text-emerald-800'], declined: ['Declined', 'bg-red-100 text-red-700'], completed: ['Completed', 'bg-gray-200 text-gray-800'], cancelled: ['Cancelled', 'bg-red-100 text-red-700'] };

function setView(v) {
  view = v;
  document.querySelectorAll('.vt').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  document.querySelectorAll('[data-view-panel]').forEach((p) => { p.hidden = p.dataset.viewPanel !== v; });
  if (location.hash.slice(1) !== v) history.replaceState(null, '', v === 'track' ? location.pathname + location.search : '#' + v);
}

// ------------------------------------------------------------ order rendering
function stepper(o) {
  if (o.status === 'cancelled' || o.status === 'rejected') {
    const t = STATUS_TEXT[o.status];
    return `<div class="rounded-xl bg-red-50 text-red-800 p-4 flex gap-3"><i class="fa-solid ${t.icon} text-xl mt-0.5"></i><div><p class="font-bold">${esc(t.label)}</p><p class="text-sm">${esc(o.statusReason || t.desc)}</p></div></div>`;
  }
  const steps = STATUS_STEPS[o.fulfillment] || STATUS_STEPS.pickup;
  const idx = Math.max(0, steps.indexOf(o.status));
  const when = {}; (o.statusHistory || []).forEach((h) => { when[h.status] = h.at; });
  return `<ol class="mt-1">${steps.map((s, i) => {
    const t = STATUS_TEXT[s];
    const cls = i < idx || o.status === 'completed' ? 'done' : i === idx ? 'current' : '';
    return `<li class="step ${cls}"><span class="dot"><i class="fa-solid ${t.icon}"></i></span><div class="pt-1"><p class="font-semibold ${cls ? '' : 'text-gray-400'}">${esc(t.label)}</p>
      ${i === idx && o.status !== 'completed' ? `<p class="text-sm text-gray-600">${esc(s === 'ready' && o.fulfillment === 'pickup' ? 'Come and pick it up!' : s === 'accepted' ? `Ready in about ${o.estimatedMinutes || 30} min.` : t.desc)}</p>` : ''}
      ${when[s] ? `<p class="text-xs text-gray-400">${esc(fmtTime(when[s]))}</p>` : ''}</div></li>`;
  }).join('')}</ol>`;
}

function orderDetail(o, { canCancel }) {
  return `
  <div class="bg-white rounded-2xl border border-[#f0ebe3] p-4 sm:p-5">
    <div class="flex flex-wrap items-start justify-between gap-2 mb-4">
      <div><p class="text-xs text-gray-500">Order</p><p class="text-2xl font-extrabold tracking-widest text-burgundy">${esc(o.orderCode)}</p><p class="text-xs text-gray-500">${esc(fmtTime(o.createdAt))} · ${o.fulfillment === 'delivery' ? 'Delivery' : 'Pickup'}</p></div>
      <div class="text-right"><p class="text-xs text-gray-500">Total</p><p class="text-xl font-extrabold">${money(o.totalAmount)}</p><p class="text-xs ${o.paymentStatus === 'paid' ? 'text-emerald-700 font-semibold' : 'text-gray-500'}">${o.paymentStatus === 'paid' ? 'Paid' : o.paymentMethod === 'momo' ? 'Mobile Money' : 'Cash'}</p></div>
    </div>
    ${stepper(o)}
    <details class="mt-2 group">
      <summary class="cursor-pointer text-sm font-semibold text-burgundy list-none flex items-center gap-1"><i class="fa-solid fa-chevron-right text-xs transition group-open:rotate-90"></i>Order details</summary>
      <ul class="mt-2 divide-y divide-gray-100 text-sm">
        ${(o.items || []).map((i) => `<li class="py-2 flex justify-between gap-3"><span>${esc(i.quantity)}× ${esc(i.name)}${i.note ? `<span class="block text-xs text-gray-500">“${esc(i.note)}”</span>` : ''}</span><span class="font-medium whitespace-nowrap">${money(i.lineTotal ?? i.price * i.quantity)}</span></li>`).join('')}
        <li class="py-2 flex justify-between text-gray-500"><span>Delivery</span><span>${money(o.deliveryFee)}</span></li>
      </ul>
      ${o.deliveryAddress ? `<p class="text-xs text-gray-500 mt-1"><i class="fa-solid fa-location-dot mr-1"></i>${esc(o.deliveryAddress)}</p>` : ''}
    </details>
    <div class="flex flex-wrap gap-2 mt-4">
      ${canCancel && o.status === 'pending' ? `<button class="c-btn c-btn-ghost text-red-600" data-cancel="${esc(o.id)}"><i class="fa-solid fa-ban"></i>Cancel order</button>` : ''}
      ${['completed', 'cancelled', 'rejected'].includes(o.status) ? `<button class="c-btn c-btn-primary" data-reorder="${esc(o.id)}"><i class="fa-solid fa-rotate-right"></i>Order again</button>` : ''}
    </div>
  </div>`;
}

function serviceDetail(r) {
  const [label, cls] = SERVICE_STATUS[r.status] || [r.status, 'bg-gray-100'];
  return `<div class="bg-white rounded-2xl border border-[#f0ebe3] p-4 sm:p-5">
    <div class="flex items-start justify-between gap-2"><div><p class="text-xs text-gray-500">${esc(SERVICE_NAMES[r.type] || r.type)}</p><p class="text-xl font-extrabold tracking-widest text-burgundy">${esc(r.requestCode)}</p></div>
    <span class="px-2.5 py-1 rounded-full text-xs font-semibold ${cls}">${esc(label)}</span></div>
    <p class="text-sm mt-3"><i class="fa-regular fa-calendar mr-1 text-gray-400"></i>${esc(r.date)} ${esc(r.time || '')}${r.guests ? ` · ${esc(r.guests)} guests` : ''}</p>
    ${r.statusReason ? `<p class="text-sm text-red-700 mt-2">${esc(r.statusReason)}</p>` : ''}
    ${r.status === 'new' ? '<p class="text-sm text-gray-500 mt-2">We will contact you soon to confirm.</p>' : ''}
  </div>`;
}

// ------------------------------------------------------------ guest tracking
async function track(code, phone, { silent = false } = {}) {
  const err = $('trackErr'); err.hidden = true;
  const c = String(code || '').trim().toUpperCase().replace(/\s/g, '');
  const p = normalizePhone(phone);
  if (!/^(YY|SR)-[A-Z2-9]{6}$/.test(c)) { err.textContent = 'Enter the code from your confirmation, e.g. YY-ABC234.'; err.hidden = false; return; }
  if (!p) { err.textContent = 'Enter the phone number you used.'; err.hidden = false; return; }
  const btn = $('trackBtn'); if (!silent) { btn.disabled = true; btn.innerHTML = '<span class="c-spin"></span>'; }
  try {
    if (c.startsWith('YY')) {
      const { order } = await api(`orders/track?code=${encodeURIComponent(c)}&phone=${encodeURIComponent(p)}`);
      $('trackResult').innerHTML = orderDetail(order, { canCancel: true });
      tracked = { kind: 'order', code: c, phone: p, id: order.id, order };
      schedulePoll(['completed', 'cancelled', 'rejected'].includes(order.status) ? 0 : 15000);
    } else {
      const { request } = await api(`services?code=${encodeURIComponent(c)}&phone=${encodeURIComponent(p)}`);
      $('trackResult').innerHTML = serviceDetail(request);
      tracked = { kind: 'service', code: c, phone: p };
      schedulePoll(request.status === 'new' ? 30000 : 0);
    }
    addRecent(c, p);
    if (!silent && window.innerWidth < 768) $('trackResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    if (!silent) { err.textContent = e.message; err.hidden = false; }
  } finally { btn.disabled = false; btn.textContent = 'Track'; }
}

function schedulePoll(ms) {
  clearTimeout(pollTimer);
  if (ms && tracked) pollTimer = setTimeout(() => { if (!document.hidden) track(tracked.code, tracked.phone, { silent: true }); else schedulePoll(ms); }, ms);
}

function addRecent(code, phone) {
  const key = code.startsWith('YY') ? 'yy_recent_orders' : 'yy_recent_requests';
  const list = store.get(key, []);
  store.set(key, [{ code, phone, at: Date.now() }, ...list.filter((x) => x.code !== code)].slice(0, 10));
  renderRecent();
}

function renderRecent() {
  const list = [...store.get('yy_recent_orders', []), ...store.get('yy_recent_requests', [])].sort((a, b) => b.at - a.at).slice(0, 8);
  $('recentBox').hidden = !list.length;
  $('recentList').innerHTML = list.map((r) => `<button class="chip !normal-case" data-recent="${esc(r.code)}" data-phone="${esc(r.phone)}">${esc(r.code)}</button>`).join('');
}

async function cancelOrder(id) {
  if (!confirm('Cancel this order?')) return;
  try {
    const body = tracked?.id === id ? { code: tracked.code, phone: tracked.phone } : {};
    await api(`orders/${encodeURIComponent(id)}/cancel`, { method: 'POST', body });
    toast('Order cancelled', 'info');
    if (tracked?.id === id) track(tracked.code, tracked.phone, { silent: true });
  } catch (e) { toast(e.message, 'error'); }
}

function reorder(o) {
  const cart = store.get('yy_cart_v1', []);
  (o.items || []).forEach((i) => {
    if (!i.menuId) return;
    const key = `${i.menuId}|${i.optionId || 'default'}|${i.note || ''}`;
    const ex = cart.find((c) => c.key === key);
    if (ex) ex.quantity = Math.min(50, ex.quantity + i.quantity);
    else cart.push({ key, menuId: i.menuId, optionId: i.optionId || 'default', optionName: i.optionName || '', name: String(i.name).replace(/\s*\(.*\)$/, ''), price: i.price, quantity: i.quantity, note: i.note || '' });
  });
  store.set('yy_cart_v1', cart);
  location.href = '/customer/#menu';
}

// ------------------------------------------------------------ signed-in history (live)
function watchMine(uid) {
  unsubOrders?.(); unsubBookings?.();
  unsubOrders = onSnapshot(query(collection(db, 'onlineOrders'), where('customerUid', '==', uid)), (snap) => {
    myOrders = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDate(b.createdAt)?.getTime() || 0) - (toDate(a.createdAt)?.getTime() || 0));
    $('ordersList').innerHTML = myOrders.length ? myOrders.map((o) => orderDetail(o, { canCancel: true })).join('')
      : '<div class="sm:col-span-2 bg-white rounded-2xl border border-[#f0ebe3] p-8 text-center text-gray-500">No orders yet. <a class="text-burgundy font-semibold underline" href="/customer/#menu">Order now</a></div>';
  }, (e) => { console.warn(e); $('ordersList').innerHTML = `<p class="text-red-600 text-sm">${esc(e.message)}</p>`; });
  unsubBookings = onSnapshot(query(collection(db, 'serviceRequests'), where('customerUid', '==', uid)), (snap) => {
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    $('bookingsHeading').hidden = !rows.length;
    $('bookingsList').innerHTML = rows.map(serviceDetail).join('');
  }, () => {});
}

function paintProfile() {
  const signedIn = !!user;
  $('profileForm').hidden = !signedIn; $('profileSignedOut').hidden = signedIn;
  $('ordersSignedOut').hidden = signedIn;
  if (!signedIn) { $('ordersList').innerHTML = ''; $('bookingsList').innerHTML = ''; $('bookingsHeading').hidden = true; return; }
  $('profileEmail').textContent = user.email || '';
  $('p_name').value = prof?.name || user.displayName || '';
  $('p_phone').value = localPhone(prof?.phone || '');
  $('p_address').value = prof?.lastAddress || '';
  $('p_optin').checked = !!prof?.marketingOptIn;
}

// ------------------------------------------------------------ wiring
function wire() {
  $('viewTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });
  $('trackForm').addEventListener('submit', (e) => { e.preventDefault(); track($('t_code').value, $('t_phone').value); });
  $('recentList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-recent]'); if (!b) return;
    $('t_code').value = b.dataset.recent; $('t_phone').value = localPhone(b.dataset.phone);
    track(b.dataset.recent, b.dataset.phone);
  });
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-cancel]'); if (c) cancelOrder(c.dataset.cancel);
    const r = e.target.closest('[data-reorder]');
    if (r) { const o = myOrders.find((x) => x.id === r.dataset.reorder) || (tracked?.order?.id === r.dataset.reorder ? tracked.order : null); if (o) reorder(o); }
  });
  $('profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('profileErr'); err.hidden = true;
    const phone = $('p_phone').value.trim();
    if (phone && !normalizePhone(phone)) { err.textContent = 'Enter a valid Ghana phone number.'; err.hidden = false; return; }
    const btn = $('profileSave'); btn.disabled = true;
    try {
      prof = await saveProfile({ name: $('p_name').value, phone, lastAddress: $('p_address').value, marketingOptIn: $('p_optin').checked });
      toast('Details saved');
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    finally { btn.disabled = false; }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && tracked) track(tracked.code, tracked.phone, { silent: true }); });
}

wire();
initAccountUi();
renderRecent();
const params = new URLSearchParams(location.search);
setView(['orders', 'profile'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'track');
if (params.get('code')) {
  $('t_code').value = params.get('code');
  $('t_phone').value = localPhone(params.get('phone') || '');
  if (params.get('phone')) track(params.get('code'), params.get('phone'));
}
onUser((u, p) => {
  if (u === undefined) return;
  user = u; prof = p;
  paintProfile();
  if (u) watchMine(u.uid); else { unsubOrders?.(); unsubBookings?.(); }
});
