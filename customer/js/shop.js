// customer/js/shop.js — menu, cart, checkout and service requests
import { optimizedImage } from '/js/cloudinary.js';
import { $, esc, money, api, toast, store, uuid, normalizePhone, localPhone, onUser, initAccountUi, profile as initialProfile } from './common.js';

const CART_KEY = 'yy_cart_v1';
const DETAILS_KEY = 'yy_checkout_v1';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

let S = null;              // store settings from /api/store
let items = [];            // menu items
let category = 'all';
let cart = store.get(CART_KEY, []);   // [{ key, menuId, optionId, optionName, name, price, quantity, note }]
let fulfillment = 'delivery';
let payment = null;
let step = 'cart';
let pendingRequestId = null;  // reused on retry so a double-submit can't create two orders
let modalItem = null, modalQty = 1;
let user = null, prof = initialProfile;

// ------------------------------------------------------------ store & menu
async function loadStore() {
  try {
    const data = await api('store');
    S = data.store; items = data.items || [];
    renderStoreInfo();
    renderCategories(data.categories || []);
    renderMenu();
    reconcileCart();
  } catch (e) {
    $('menuGrid').innerHTML = `<div class="col-span-full text-center py-16"><i class="fa-solid fa-plug-circle-exclamation text-3xl text-gray-300"></i><p class="mt-3 text-gray-600">${esc(e.status === 503 ? 'Online ordering is being set up. Please check back soon.' : e.message)}</p><button class="c-btn c-btn-ghost mt-4" onclick="location.reload()">Try again</button></div>`;
    $('storeBadge').innerHTML = '<span class="w-2 h-2 rounded-full bg-gray-300"></span>Unavailable';
  }
}

const canOrder = () => S && S.enabled && S.acceptingOrders && S.isOpen;

function renderStoreInfo() {
  const open = canOrder();
  $('storeBadge').innerHTML = `<span class="w-2 h-2 rounded-full ${open ? 'bg-emerald-400' : 'bg-red-400'}"></span>${open ? `Open now · until ${esc(S.closeTime)}` : !S.enabled || !S.acceptingOrders ? 'Online orders paused' : `Closed · opens ${esc(S.openTime)}`}`;
  if (S.tagline) $('footTagline').textContent = S.tagline;
  const facts = [];
  if (S.deliveryEnabled) facts.push(`<span><i class="fa-solid fa-motorcycle mr-1"></i>Delivery ${S.deliveryFee ? money(S.deliveryFee) : 'free'}${S.freeDeliveryOver ? ` · free over ${money(S.freeDeliveryOver)}` : ''}</span>`);
  if (S.pickupEnabled) facts.push('<span><i class="fa-solid fa-bag-shopping mr-1"></i>Pickup available</span>');
  facts.push(`<span><i class="fa-regular fa-clock mr-1"></i>~${esc(S.estimatedMinutes)} min</span>`);
  $('heroFacts').innerHTML = facts.join('');
  if (S.announcement) { $('announcement').textContent = S.announcement; $('announcement').hidden = false; }
  if (!open) {
    $('closedBanner').hidden = false;
    $('closedBanner').textContent = !S.enabled || !S.acceptingOrders
      ? 'We are not taking online orders right now. You can still browse the menu or call us.'
      : `We are closed right now. Online orders open at ${S.openTime}. You can still browse the menu.`;
  }
  const days = (S.openDays || []).length === 7 ? 'Every day' : (S.openDays || []).map((d) => DAYS[d]).join(', ');
  $('footHours').textContent = `${days}, ${S.openTime} – ${S.closeTime}`;
  $('footContact').innerHTML = [S.businessPhone && `<a class="hover:underline" href="tel:${esc(S.businessPhone)}"><i class="fa-solid fa-phone mr-1"></i>${esc(S.businessPhone)}</a>`, S.address && `<span><i class="fa-solid fa-location-dot mr-1"></i>${esc(S.address)}</span>`].filter(Boolean).join('<br>') || 'Yum Yard';
  if (!S.servicesEnabled) { $('services').hidden = true; $('navServices').hidden = true; $('heroServices').hidden = true; }
  if (!S.deliveryEnabled) fulfillment = 'pickup';
}

function renderCategories(cats) {
  const all = ['all', ...cats];
  $('categories').innerHTML = all.map((c) => `<button class="chip ${c === category ? 'active' : ''}" data-cat="${esc(c)}">${c === 'all' ? 'All' : esc(c)}</button>`).join('');
}

function renderMenu() {
  const q = $('search').value.trim().toLowerCase();
  const list = items.filter((i) => (category === 'all' || i.category === category) && (!q || i.name.toLowerCase().includes(q) || i.description.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)));
  if (!list.length) {
    $('menuGrid').innerHTML = `<div class="col-span-full text-center py-14 text-gray-500"><i class="fa-solid fa-bowl-rice text-3xl text-gray-300"></i><p class="mt-3">${items.length ? 'No dishes match your search.' : 'The menu is being updated. Please check back soon.'}</p></div>`;
    return;
  }
  $('menuGrid').innerHTML = list.map((i) => `
    <button class="item-card text-left" data-item="${esc(i.id)}">
      <div class="item-img">${i.image ? `<img src="${esc(optimizedImage(i.image, 480))}" alt="${esc(i.name)}" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('i'),{className:'fa-solid fa-utensils text-3xl text-[#e7c9cc]'}))">` : '<i class="fa-solid fa-utensils text-3xl text-[#e7c9cc]"></i>'}</div>
      <div class="p-3 flex flex-col flex-1">
        <p class="font-bold text-sm sm:text-base leading-snug line-clamp-2">${esc(i.name)}</p>
        ${i.description ? `<p class="text-xs text-gray-500 mt-0.5 line-clamp-2">${esc(i.description)}</p>` : ''}
        <div class="flex items-center justify-between mt-auto pt-2">
          <span class="font-extrabold text-burgundy">${money(i.price)}</span>
          <span class="w-8 h-8 rounded-full bg-yum-yellow flex items-center justify-center text-gray-900"><i class="fa-solid fa-plus text-sm"></i></span>
        </div>
      </div>
    </button>`).join('');
}

// ------------------------------------------------------------ item modal
function openItem(id) {
  const i = items.find((x) => x.id === id); if (!i) return;
  modalItem = i; modalQty = 1;
  $('itemTitle').textContent = i.name;
  $('itemDesc').textContent = i.description || '';
  $('itemPrice').textContent = money(i.price);
  $('itemImg').querySelector('img')?.remove();
  if (i.image) { const img = document.createElement('img'); img.src = optimizedImage(i.image, 900); img.alt = i.name; img.onerror = () => img.remove(); $('itemImg').prepend(img); }
  $('itemOptions').innerHTML = i.options.length
    ? `<legend class="c-label">Choose one</legend>` + i.options.map((o, idx) => `<label class="opt"><span class="font-medium">${esc(o.name)}</span><input type="radio" name="opt" value="${esc(o.id)}" class="text-[#7a111a]" ${idx === 0 ? 'checked' : ''}></label>`).join('')
    : '';
  $('itemNote').value = '';
  $('qtyVal').textContent = '1';
  paintAddBtn();
  $('itemModal').classList.add('show');
}
function paintAddBtn() {
  $('addToCart').textContent = `Add ${modalQty} · ${money(modalItem.price * modalQty)}`;
}
function addToCart() {
  const i = modalItem; if (!i) return;
  const optId = i.options.length ? document.querySelector('input[name=opt]:checked')?.value : 'default';
  if (!optId) { toast('Please choose an option', 'error'); return; }
  const opt = i.options.find((o) => o.id === optId);
  const note = $('itemNote').value.replace(/[<>]/g, '').trim().slice(0, 120);
  const key = `${i.id}|${optId}|${note}`;
  const existing = cart.find((c) => c.key === key);
  if (existing) existing.quantity = Math.min(50, existing.quantity + modalQty);
  else cart.push({ key, menuId: i.id, optionId: optId, optionName: opt?.name || '', name: i.name, price: i.price, quantity: modalQty, note });
  saveCart();
  $('itemModal').classList.remove('show');
  toast(`${i.name} added`);
}

// ------------------------------------------------------------ cart
function saveCart() { store.set(CART_KEY, cart); renderCart(); }

/** Drop items that are no longer on the menu and refresh prices from the live menu. */
function reconcileCart() {
  const before = cart.length;
  cart = cart.filter((c) => {
    const m = items.find((i) => i.id === c.menuId);
    if (!m) return false;
    if (m.options.length && !m.options.some((o) => o.id === c.optionId)) return false;
    c.price = m.price; c.name = m.name;
    return true;
  });
  if (cart.length < before) toast('Some items in your cart are no longer available and were removed', 'info');
  saveCart();
}

const subtotal = () => cart.reduce((s, c) => s + c.price * c.quantity, 0);
function deliveryFee() {
  if (fulfillment !== 'delivery' || !S) return 0;
  if (S.freeDeliveryOver && subtotal() >= S.freeDeliveryOver) return 0;
  return S.deliveryFee || 0;
}

function renderCart() {
  const count = cart.reduce((s, c) => s + c.quantity, 0);
  $('cartCount').textContent = count; $('cartCount').hidden = !count;
  $('cartBar').hidden = !count || $('cartSheet').classList.contains('open');
  document.body.classList.toggle('has-cartbar', !!count);
  $('cartBarCount').textContent = count;
  $('cartBarTotal').textContent = money(subtotal());
  $('cartEmpty').hidden = !!cart.length;
  $('cartList').innerHTML = cart.map((c, idx) => `
    <li class="py-3 flex gap-3">
      <div class="flex-1 min-w-0">
        <p class="font-semibold leading-snug">${esc(c.name)}${c.optionName ? ` <span class="text-gray-500 font-normal">· ${esc(c.optionName)}</span>` : ''}</p>
        ${c.note ? `<p class="text-xs text-gray-500">“${esc(c.note)}”</p>` : ''}
        <p class="text-sm text-burgundy font-bold mt-1">${money(c.price * c.quantity)}</p>
      </div>
      <div class="flex flex-col items-end gap-2">
        <div class="qty"><button data-q="${idx}" data-d="-1" aria-label="Remove one"><i class="fa-solid ${c.quantity === 1 ? 'fa-trash-can' : 'fa-minus'} text-xs"></i></button><span>${c.quantity}</span><button data-q="${idx}" data-d="1" aria-label="Add one"><i class="fa-solid fa-plus text-xs"></i></button></div>
      </div>
    </li>`).join('');
  const fee = deliveryFee();
  $('sumSubtotal').textContent = money(subtotal());
  $('sumDeliveryRow').hidden = step === 'cart' || fulfillment !== 'delivery';
  $('sumDelivery').textContent = fee ? money(fee) : 'Free';
  $('sumTotal').textContent = money(subtotal() + (step === 'cart' ? 0 : fee));
  const minNote = $('minOrderNote');
  const belowMin = S?.minOrder && subtotal() < S.minOrder;
  minNote.hidden = !belowMin || !cart.length;
  if (belowMin) minNote.textContent = `Minimum order is ${money(S.minOrder)}. Add ${money(S.minOrder - subtotal())} more.`;
  paintPrimary();
}

function paintPrimary() {
  const b = $('primaryBtn');
  $('sheetFooter').hidden = step === 'done';
  if (step === 'cart') {
    b.disabled = !cart.length || (S?.minOrder && subtotal() < S.minOrder);
    b.innerHTML = !canOrder() && S ? 'Ordering unavailable now' : `Checkout · ${money(subtotal())}`;
    if (S && !canOrder()) b.disabled = true;
  } else if (step === 'checkout') {
    b.disabled = !cart.length;
    b.innerHTML = `<i class="fa-solid fa-lock"></i> Place order · ${money(subtotal() + deliveryFee())}`;
  }
}

function openSheet(to = 'cart') { setStep(to); $('cartSheet').classList.add('open'); $('cartSheet').setAttribute('aria-hidden', 'false'); $('sheetOverlay').classList.add('show'); $('cartBar').hidden = true; document.body.style.overflow = 'hidden'; }
function closeSheet() { $('cartSheet').classList.remove('open'); $('cartSheet').setAttribute('aria-hidden', 'true'); $('sheetOverlay').classList.remove('show'); document.body.style.overflow = ''; if (step === 'done') setStep('cart'); renderCart(); }

function setStep(s) {
  step = s;
  document.querySelectorAll('[data-step]').forEach((el) => { el.hidden = el.dataset.step !== s; });
  $('sheetTitle').textContent = { cart: 'Your order', checkout: 'Checkout', done: 'Thank you!' }[s];
  $('sheetBack').hidden = s !== 'checkout';
  if (s === 'checkout') prefillCheckout();
  renderCart();
}

// ------------------------------------------------------------ checkout
function prefillCheckout() {
  const saved = store.get(DETAILS_KEY, {});
  const p = prof || {};
  const set = (id, v) => { if (!$(id).value && v) $(id).value = v; };
  set('c_name', p.name || saved.name);
  set('c_phone', localPhone(p.phone || saved.phone));
  set('c_email', p.email || user?.email || saved.email);
  set('c_address', p.lastAddress || saved.address);
  set('c_landmark', saved.landmark);
  if (p.marketingOptIn) $('c_optin').checked = true;
  // fulfilment
  document.querySelectorAll('#fulfillSeg button').forEach((b) => {
    const f = b.dataset.f;
    b.disabled = f === 'delivery' ? !S.deliveryEnabled : !S.pickupEnabled;
    b.classList.toggle('active', f === fulfillment);
  });
  paintFulfilment();
  // payment
  const labels = { cash: ['fa-money-bill-wave', fulfillment === 'delivery' ? 'Cash on delivery' : 'Pay at pickup (cash)'], momo: ['fa-mobile-screen', 'Mobile Money'] };
  if (!payment || !S.paymentMethods.includes(payment)) payment = S.paymentMethods[0];
  $('payOptions').innerHTML = S.paymentMethods.map((m) => `<label class="opt"><span class="flex items-center gap-2 font-medium"><i class="fa-solid ${labels[m]?.[0] || 'fa-wallet'} text-burgundy w-5"></i>${esc(labels[m]?.[1] || m)}</span><input type="radio" name="pay" value="${esc(m)}" class="text-[#7a111a]" ${m === payment ? 'checked' : ''}></label>`).join('');
  paintMomo();
}

function paintFulfilment() {
  document.querySelectorAll('[data-delivery]').forEach((el) => { el.hidden = fulfillment !== 'delivery'; });
  $('pickupInfo').hidden = fulfillment !== 'pickup';
  if (fulfillment === 'pickup') $('pickupInfo').innerHTML = `<i class="fa-solid fa-store mr-1 text-burgundy"></i>Pick up at <b>${esc(S.address || 'Yum Yard')}</b>. We will text you when it is ready.`;
  renderCart();
}

function paintMomo() {
  const info = $('momoInfo');
  info.hidden = payment !== 'momo';
  if (payment === 'momo') info.innerHTML = S.momoNumber
    ? `Send the total to <b>${esc(S.momoNumber)}</b>${S.momoName ? ` (${esc(S.momoName)})` : ''} after we confirm your order, using your order code as reference.`
    : 'We will call you with Mobile Money details after confirming your order.';
}

function showCheckoutErr(msg, fieldId) {
  const el = $('checkoutErr'); el.textContent = msg; el.hidden = false;
  document.querySelectorAll('#checkoutForm .invalid').forEach((x) => x.classList.remove('invalid'));
  if (fieldId) { $(fieldId).classList.add('invalid'); $(fieldId).focus(); } else el.scrollIntoView({ block: 'nearest' });
}

async function placeOrder() {
  $('checkoutErr').hidden = true;
  const name = $('c_name').value.trim();
  const phone = $('c_phone').value.trim();
  const email = $('c_email').value.trim();
  const address = $('c_address').value.trim();
  if (!name) return showCheckoutErr('Please enter your name.', 'c_name');
  if (!normalizePhone(phone)) return showCheckoutErr('Enter a valid Ghana phone number, e.g. 0241234567.', 'c_phone');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return showCheckoutErr('That email address does not look right.', 'c_email');
  if (fulfillment === 'delivery' && address.length < 4) return showCheckoutErr('Please enter your delivery address.', 'c_address');
  payment = document.querySelector('input[name=pay]:checked')?.value || payment;

  const body = {
    clientRequestId: pendingRequestId || (pendingRequestId = uuid()),
    customer: { name, phone, email },
    fulfillment, deliveryAddress: address, landmark: $('c_landmark').value.trim(), notes: $('c_notes').value.trim(),
    paymentMethod: payment, marketingOptIn: $('c_optin').checked,
    items: cart.map((c) => ({ menuId: c.menuId, optionId: c.optionId, quantity: c.quantity, note: c.note })),
  };
  const btn = $('primaryBtn'); btn.disabled = true; btn.innerHTML = '<span class="c-spin"></span> Placing order…';
  try {
    const { order } = await api('orders', { method: 'POST', body });
    store.set(DETAILS_KEY, { name, phone, email, address, landmark: body.landmark });
    const recent = store.get('yy_recent_orders', []);
    store.set('yy_recent_orders', [{ code: order.orderCode, phone: normalizePhone(phone), at: Date.now() }, ...recent.filter((r) => r.code !== order.orderCode)].slice(0, 10));
    cart = []; pendingRequestId = null; saveCart();
    $('doneCode').textContent = order.orderCode;
    $('doneText').textContent = `Total ${money(order.totalAmount)} · ${order.fulfillment === 'delivery' ? 'Delivery' : 'Pickup'}. We will confirm shortly${phone ? ' and text you updates' : ''}.`;
    $('doneTrack').href = `/customer/track.html?code=${encodeURIComponent(order.orderCode)}&phone=${encodeURIComponent(normalizePhone(phone))}`;
    $('doneSignup').innerHTML = user ? '' : 'Tip: <button class="text-[#7a111a] font-semibold underline" id="doneSignupBtn">create an account</button> to see all your orders in one place.';
    $('doneSignupBtn')?.addEventListener('click', () => window.yyOpenAccount?.('signup'));
    setStep('done');
  } catch (e) {
    if (e.status === 409 && /no longer available/.test(e.message)) { await loadStore(); }
    showCheckoutErr(e.message);
    paintPrimary();
  }
}

// ------------------------------------------------------------ services
const SVC = {
  reservation: { title: 'Reserve a table', guests: true },
  catering: { title: 'Catering request', guests: true },
  event: { title: 'Host an event', guests: true },
  bulk: { title: 'Bulk / office order', guests: false },
};
let svcType = 'reservation';

function openSvc(type) {
  svcType = type;
  $('svcTitle').textContent = SVC[type].title;
  $('s_guestsWrap').hidden = !SVC[type].guests;
  $('svcForm').hidden = false; $('svcDone').hidden = true; $('svcErr').hidden = true;
  const saved = store.get(DETAILS_KEY, {});
  if (!$('s_name').value) $('s_name').value = prof?.name || saved.name || '';
  if (!$('s_phone').value) $('s_phone').value = localPhone(prof?.phone || saved.phone || '');
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  $('s_date').min = today;
  if (!$('s_date').value) $('s_date').value = today;
  $('svcModal').classList.add('show');
}

async function submitSvc(e) {
  e.preventDefault();
  const err = (m) => { $('svcErr').textContent = m; $('svcErr').hidden = false; };
  const body = {
    type: svcType, name: $('s_name').value.trim(), phone: $('s_phone').value.trim(), email: $('s_email').value.trim(),
    date: $('s_date').value, time: $('s_time').value, details: $('s_details').value.trim(),
    guests: SVC[svcType].guests ? $('s_guests').value : '',
  };
  if (!body.name) return err('Please enter your name.');
  if (!normalizePhone(body.phone)) return err('Enter a valid Ghana phone number.');
  if (!body.date) return err('Choose a date.');
  if (SVC[svcType].guests && !(parseInt(body.guests, 10) > 0)) return err('Enter the number of guests.');
  const btn = $('svcSubmit'); btn.disabled = true; btn.innerHTML = '<span class="c-spin"></span>';
  try {
    const { request } = await api('services', { method: 'POST', body });
    $('svcCode').textContent = request.requestCode;
    $('svcForm').hidden = true; $('svcDone').hidden = false;
    const recent = store.get('yy_recent_requests', []);
    store.set('yy_recent_requests', [{ code: request.requestCode, phone: normalizePhone(body.phone), at: Date.now() }, ...recent].slice(0, 10));
    $('s_details').value = ''; $('s_guests').value = '';
  } catch (ex) { err(ex.message); }
  finally { btn.disabled = false; btn.textContent = 'Send request'; }
}

// ------------------------------------------------------------ wiring
function wire() {
  $('categories').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    category = b.dataset.cat;
    document.querySelectorAll('#categories .chip').forEach((c) => c.classList.toggle('active', c === b));
    renderMenu();
  });
  $('search').addEventListener('input', renderMenu);
  $('menuGrid').addEventListener('click', (e) => { const c = e.target.closest('[data-item]'); if (c) openItem(c.dataset.item); });
  $('qtyMinus').addEventListener('click', () => { modalQty = Math.max(1, modalQty - 1); $('qtyVal').textContent = modalQty; paintAddBtn(); });
  $('qtyPlus').addEventListener('click', () => { modalQty = Math.min(50, modalQty + 1); $('qtyVal').textContent = modalQty; paintAddBtn(); });
  $('addToCart').addEventListener('click', addToCart);
  document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) m.classList.remove('show'); }));

  $('cartBtn').addEventListener('click', () => openSheet('cart'));
  $('cartBarBtn').addEventListener('click', () => openSheet('cart'));
  $('sheetClose').addEventListener('click', closeSheet);
  $('sheetOverlay').addEventListener('click', closeSheet);
  $('sheetBack').addEventListener('click', () => setStep('cart'));
  document.querySelectorAll('[data-close-sheet]').forEach((b) => b.addEventListener('click', closeSheet));
  $('cartList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-q]'); if (!b) return;
    const c = cart[Number(b.dataset.q)]; if (!c) return;
    c.quantity += Number(b.dataset.d);
    if (c.quantity <= 0) cart.splice(Number(b.dataset.q), 1);
    c.quantity = Math.min(50, c.quantity);
    saveCart();
  });
  $('primaryBtn').addEventListener('click', () => { if (step === 'cart') setStep('checkout'); else if (step === 'checkout') placeOrder(); });
  $('checkoutForm').addEventListener('submit', (e) => { e.preventDefault(); placeOrder(); });
  $('fulfillSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]'); if (!b || b.disabled) return;
    fulfillment = b.dataset.f;
    document.querySelectorAll('#fulfillSeg button').forEach((x) => x.classList.toggle('active', x === b));
    paintFulfilment(); prefillCheckout();
  });
  $('payOptions').addEventListener('change', (e) => { if (e.target.name === 'pay') { payment = e.target.value; paintMomo(); } });
  $('checkoutForm').addEventListener('input', (e) => e.target.classList?.remove('invalid'));

  $('serviceCards').addEventListener('click', (e) => { const c = e.target.closest('[data-svc]'); if (c) openSvc(c.dataset.svc); });
  $('heroServices').addEventListener('click', (e) => { e.preventDefault(); openSvc('reservation'); });
  $('svcForm').addEventListener('submit', submitSvc);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    document.querySelectorAll('.modal.show').forEach((m) => m.classList.remove('show'));
    if ($('cartSheet').classList.contains('open')) closeSheet();
  });
  window.addEventListener('storage', (e) => { if (e.key === CART_KEY) { cart = store.get(CART_KEY, []); renderCart(); } });
}

wire();
initAccountUi();
renderCart();
onUser((u, p) => { user = u; prof = p; });
loadStore();
