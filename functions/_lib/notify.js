// functions/_lib/notify.js — transactional SMS for orders, service requests and sales
import { SmsClient, smsConfigured } from './sms.js';
import { fillTemplate, formatGhs, cleanText } from './util.js';
import { displayPhone, normalizeGhPhone } from './phone.js';
import { loadSmsSettings } from './settings.js';
import { SERVER_TIME } from './firestore.js';

export const FULFILLMENT_LABEL = { delivery: 'Delivery', pickup: 'Pickup', dinein: 'Dine in' };
export const SERVICE_LABEL = { reservation: 'table reservation', catering: 'catering', event: 'event booking', bulk: 'bulk order' };

function firstName(name) {
  return (String(name || '').trim().split(/\s+/)[0] || 'Customer').slice(0, 20);
}

export function orderValues(order, origin) {
  return {
    first_name: firstName(order.customerName),
    name: order.customerName || 'Customer',
    order_code: order.orderCode,
    total: formatGhs(order.totalAmount),
    item_count: (order.items || []).reduce((s, i) => s + (i.quantity || 0), 0),
    fulfillment: FULFILLMENT_LABEL[order.fulfillment] || order.fulfillment,
    customer_phone: displayPhone(order.customerPhone),
    eta: order.estimatedMinutes || 30,
    ready_suffix: order.fulfillment === 'pickup' ? ' for pickup' : order.fulfillment === 'delivery' ? ' and will be dispatched soon' : '',
    reason: order.statusReason ? cleanText(order.statusReason, 120) : '',
    track_url: origin ? `${origin}/customer/track.html?code=${order.orderCode}` : '',
  };
}

const STATUS_TEMPLATE = {
  pending: 'orderPlaced', accepted: 'accepted', preparing: 'preparing', ready: 'ready',
  out_for_delivery: 'out_for_delivery', completed: 'completed', cancelled: 'cancelled', rejected: 'rejected',
};

/**
 * Send one SMS through ProfJero and record it in smsLog. Never throws (returns { ok, error }).
 * `key` makes the send idempotent across retries.
 */
export async function sendSms(env, db, { to, message, key, context, senderId }) {
  message = String(message || '').slice(0, 1600);
  const phones = (Array.isArray(to) ? to : [to]).map(normalizeGhPhone).filter(Boolean);
  if (!phones.length) return { ok: false, error: 'No valid recipient' };
  if (!smsConfigured(env)) return { ok: false, error: 'SMS not configured', skipped: true };
  const settings = await loadSmsSettings(db);
  const sender = senderId || settings.senderId;
  if (!sender) return { ok: false, error: 'No Sender ID set in SMS settings', skipped: true };
  // Same content + recipients → same key (safe retries); changed content → new key (no 409 from the provider).
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sender + '|' + phones.join(',') + '|' + message)));
  key = `${key.slice(0, 100)}-${[...digest.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  const logId = key.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);
  try {
    const client = new SmsClient(env);
    const res = await client.send({ senderId: sender, message, recipients: phones }, key);
    await db.commit([{ path: `smsLog/${logId}`, data: {
      key, context: context || {}, recipients: phones, message, senderId: sender,
      batchId: res?.batch?.id || null, status: res?.batch?.status || 'submitted',
      units: res?.batch?.totalUnitsReserved ?? null, createdAt: SERVER_TIME,
    } }]).catch((e) => console.warn('smsLog write failed', e.message));
    return { ok: true, batchId: res?.batch?.id };
  } catch (e) {
    console.warn('SMS send failed', key, e.message);
    await db.commit([{ path: `smsLog/${logId}`, data: {
      key, context: context || {}, recipients: phones, message, senderId: sender, status: 'error',
      error: String(e.message).slice(0, 300), createdAt: SERVER_TIME,
    } }]).catch(() => {});
    return { ok: false, error: e.message };
  }
}

/** Notify the customer about the order's current status (if enabled). */
export async function notifyOrderStatus(env, db, orderId, order, origin, { force = false } = {}) {
  const settings = await loadSmsSettings(db);
  const tplKey = STATUS_TEMPLATE[order.status];
  if (!tplKey) return { ok: false, error: 'No template for this status' };
  const enabled = order.status === 'pending' ? settings.notify.orderPlaced : settings.notify[order.status];
  if (!enabled && !force) return { ok: false, skipped: true, error: 'Notifications for this status are turned off' };
  const message = fillTemplate(settings.templates[tplKey], orderValues(order, origin));
  const attempt = force ? `-r${Date.now()}` : '';
  const result = await sendSms(env, db, {
    to: order.customerPhone, message, key: `yy-order-${orderId}-${order.status}${attempt}`,
    context: { type: 'order', orderId, status: order.status },
  });
  if (result.ok) {
    await db.update(`onlineOrders/${orderId}`, { [`smsSent`]: { ...(order.smsSent || {}), [order.status]: new Date() } }).catch(() => {});
  }
  return result;
}

export async function notifyAdminsNewOrder(env, db, orderId, order) {
  const settings = await loadSmsSettings(db);
  if (!settings.notify.adminNewOrder || !settings.adminAlertPhones?.length) return { ok: false, skipped: true };
  const message = fillTemplate(settings.templates.adminNewOrder, orderValues(order));
  return sendSms(env, db, { to: settings.adminAlertPhones, message, key: `yy-order-${orderId}-admin`, context: { type: 'adminAlert', orderId } });
}

export function serviceValues(req) {
  return {
    first_name: firstName(req.name),
    name: req.name,
    service: SERVICE_LABEL[req.type] || req.type,
    request_code: req.requestCode,
    date: req.date || '',
    time: req.time || '',
    guests: req.guests || '',
    reason: req.statusReason ? cleanText(req.statusReason, 120) : '',
  };
}

export async function notifyService(env, db, id, req, { admin = false } = {}) {
  const settings = await loadSmsSettings(db);
  const values = serviceValues(req);
  const results = [];
  if (req.status === 'new') {
    if (settings.notify.serviceRequest) {
      results.push(await sendSms(env, db, { to: req.phone, message: fillTemplate(settings.templates.serviceReceived, values), key: `yy-svc-${id}-new`, context: { type: 'service', id } }));
    }
    if (admin && settings.notify.adminNewOrder && settings.adminAlertPhones?.length) {
      const msg = `New ${values.service} request ${req.requestCode} from ${req.name} (${displayPhone(req.phone)}) for ${req.date} ${req.time}${req.guests ? ', ' + req.guests + ' guests' : ''}.`;
      results.push(await sendSms(env, db, { to: settings.adminAlertPhones, message: msg, key: `yy-svc-${id}-admin`, context: { type: 'adminAlert', id } }));
    }
  } else if (settings.notify.serviceStatus) {
    const tpl = req.status === 'confirmed' ? settings.templates.serviceConfirmed : req.status === 'declined' ? settings.templates.serviceDeclined : null;
    if (tpl) results.push(await sendSms(env, db, { to: req.phone, message: fillTemplate(tpl, values), key: `yy-svc-${id}-${req.status}`, context: { type: 'service', id } }));
  }
  return results;
}
