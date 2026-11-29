// POST /api/orders — place an online order (guest or signed-in customer)
import { handler, json, readJson, assertSameOrigin, HttpError, clientIp } from '../../_lib/http.js';
import { Firestore, SERVER_TIME } from '../../_lib/firestore.js';
import { optionalUser } from '../../_lib/auth.js';
import { loadOrdering, isOpenNow } from '../../_lib/settings.js';
import { requireText, cleanText, cleanEmail, toMoney, randomCode, rateLimit } from '../../_lib/util.js';
import { requirePhone } from '../../_lib/phone.js';
import { isOrderable, publicOrder, phonesMatch } from '../../_lib/orders.js';
import { notifyOrderStatus, notifyAdminsNewOrder } from '../../_lib/notify.js';

const MAX_LINES = 30;
const MAX_ACTIVE_PER_PHONE = 3;

export const onRequestPost = handler(async (context) => {
  const { request, env } = context;
  assertSameOrigin(request);
  rateLimit('order:' + clientIp(request), 6, 10 * 60 * 1000);

  const body = await readJson(request);
  const db = new Firestore(env);
  const user = await optionalUser(request, env).catch(() => null);

  const reqId = String(body.clientRequestId || '');
  if (!/^[A-Za-z0-9-]{16,64}$/.test(reqId)) throw new HttpError(400, 'clientRequestId is required');
  const orderId = 'o_' + reqId.replace(/-/g, '');

  const cfg = await loadOrdering(db);
  if (!cfg.enabled) throw new HttpError(403, 'Online ordering is currently turned off.');
  if (!cfg.acceptingOrders) throw new HttpError(403, 'We are not accepting online orders right now. Please try again later.');
  if (!isOpenNow(cfg)) throw new HttpError(403, `We are closed now. Opening hours: ${cfg.openTime} – ${cfg.closeTime}.`);

  // ---- customer ----
  const c = body.customer || {};
  const customerName = requireText(c.name, 'Your name', 60);
  const customerPhone = requirePhone(c.phone, 'Phone number');
  const customerEmail = cleanEmail(c.email);

  // ---- fulfilment ----
  const fulfillment = String(body.fulfillment || '');
  if (!['delivery', 'pickup'].includes(fulfillment)) throw new HttpError(400, 'Choose delivery or pickup');
  if (fulfillment === 'delivery' && !cfg.deliveryEnabled) throw new HttpError(400, 'Delivery is not available right now');
  if (fulfillment === 'pickup' && !cfg.pickupEnabled) throw new HttpError(400, 'Pickup is not available right now');
  const deliveryAddress = fulfillment === 'delivery' ? requireText(body.deliveryAddress, 'Delivery address', 200) : '';
  const landmark = fulfillment === 'delivery' ? cleanText(body.landmark, 120) : '';
  const notes = cleanText(body.notes, 300, { multiline: true });

  const paymentMethod = String(body.paymentMethod || '');
  if (!cfg.paymentMethods.includes(paymentMethod)) throw new HttpError(400, 'Choose a valid payment method');

  // ---- items: re-priced from the live menu, never trusted from the client ----
  const lines = Array.isArray(body.items) ? body.items : [];
  if (!lines.length) throw new HttpError(400, 'Your cart is empty');
  if (lines.length > MAX_LINES) throw new HttpError(400, `Too many different items (max ${MAX_LINES})`);

  const menu = new Map((await db.list('menu', 300)).map((m) => [m.id, m]));
  const items = [];
  let totalQty = 0;
  for (const line of lines) {
    const m = menu.get(String(line.menuId || ''));
    if (!isOrderable(m)) throw new HttpError(409, `An item in your cart is no longer available. Please refresh the menu.`);
    const qty = Number(line.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw new HttpError(400, `Invalid quantity for ${m.name}`);
    const options = Array.isArray(m.options) ? m.options : [];
    let option = null;
    if (options.length) {
      option = options.find((o) => String(o.id) === String(line.optionId));
      if (!option) throw new HttpError(400, `Please choose an option for ${m.name}`);
    }
    const price = toMoney(m.price);
    totalQty += qty;
    items.push({
      menuId: m.id,
      optionId: option ? String(option.id) : 'default',
      optionName: option ? String(option.name) : '',
      name: option ? `${m.name} (${option.name})` : String(m.name),
      category: String(m.category || ''),
      price,
      quantity: qty,
      lineTotal: toMoney(price * qty),
      note: cleanText(line.note, 120),
    });
  }
  if (totalQty > (Number(cfg.maxItemsPerOrder) || 50)) throw new HttpError(400, `Maximum ${cfg.maxItemsPerOrder} items per order`);

  const subtotal = toMoney(items.reduce((s, i) => s + i.lineTotal, 0));
  if (cfg.minOrder && subtotal < cfg.minOrder) throw new HttpError(400, `Minimum order is GHS ${toMoney(cfg.minOrder).toFixed(2)}`);
  let deliveryFee = fulfillment === 'delivery' ? toMoney(cfg.deliveryFee) : 0;
  if (fulfillment === 'delivery' && cfg.freeDeliveryOver > 0 && subtotal >= cfg.freeDeliveryOver) deliveryFee = 0;
  const totalAmount = toMoney(subtotal + deliveryFee);

  // ---- anti-abuse: cap active orders per phone ----
  const active = await db.query('onlineOrders', [['customerPhone', customerPhone], ['status', 'pending']], 10);
  const existing = active.find((o) => o.id === orderId);
  if (existing) return json({ order: publicOrder(orderId, existing), duplicate: true }, 200);
  if (active.length >= MAX_ACTIVE_PER_PHONE) {
    throw new HttpError(429, 'You already have several orders waiting for confirmation. Please wait or call us.');
  }

  const now = new Date();
  const order = {
    orderCode: 'YY-' + randomCode(6),
    source: 'online',
    customerUid: user?.uid || null,
    customerName, customerPhone, customerEmail,
    marketingOptIn: body.marketingOptIn === true,
    fulfillment, deliveryAddress, landmark, notes,
    items, subtotal, deliveryFee, totalAmount,
    paymentMethod, paymentStatus: 'pending',
    status: 'pending', statusReason: '',
    statusHistory: [{ status: 'pending', at: now, by: 'customer' }],
    estimatedMinutes: Number(cfg.estimatedMinutes) || 30,
    saleId: null, smsSent: {},
    date: now.toISOString().split('T')[0],
    createdAt: SERVER_TIME, updatedAt: SERVER_TIME,
  };

  try {
    await db.create(`onlineOrders/${orderId}`, order);
  } catch (e) {
    if (e.status === 409) {
      const prev = await db.get(`onlineOrders/${orderId}`);
      if (prev && phonesMatch(prev.customerPhone, customerPhone)) return json({ order: publicOrder(orderId, prev), duplicate: true }, 200);
      throw new HttpError(409, 'Please refresh the page and try again.');
    }
    throw e;
  }

  if (user?.uid) {
    // keep the customer's profile fresh (name/phone/address for next checkout)
    db.commit([{ path: `customers/${user.uid}`, merge: true, data: {
      name: customerName, phone: customerPhone, email: customerEmail || user.email || '',
      lastAddress: deliveryAddress, marketingOptIn: order.marketingOptIn, lastOrderAt: now, updatedAt: SERVER_TIME,
    } }]).catch(() => {});
  }

  const origin = new URL(request.url).origin;
  const notifications = Promise.all([
    notifyOrderStatus(env, db, orderId, order, origin),
    notifyAdminsNewOrder(env, db, orderId, order),
  ]).catch((e) => console.warn('notify failed', e));
  if (context.waitUntil) context.waitUntil(notifications); else await notifications;

  return json({ order: publicOrder(orderId, { ...order, createdAt: now }) }, 201);
});
