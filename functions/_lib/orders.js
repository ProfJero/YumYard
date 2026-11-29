// functions/_lib/orders.js — shared order logic
import { HttpError } from './http.js';

export function publicMenuItem(m) {
  return {
    id: m.id,
    name: String(m.name || 'Item'),
    description: String(m.description || ''),
    category: String(m.category || 'other'),
    price: Number(m.price) || 0,
    image: typeof m.image === 'string' && /^https:\/\//.test(m.image) ? m.image : '',
    options: (Array.isArray(m.options) ? m.options : []).map((o) => ({ id: String(o.id), name: String(o.name || '') })).filter((o) => o.id && o.name),
    popular: !!m.popular,
  };
}

export function isOrderable(m) {
  return m && m.available !== false && m.status !== 'inactive' && Number(m.price) > 0;
}

/** Customer-safe view of an order (no staff ids, recipes, etc.). */
export function publicOrder(id, o) {
  return {
    id,
    orderCode: o.orderCode,
    status: o.status,
    statusReason: o.statusReason || '',
    statusHistory: (o.statusHistory || []).map((h) => ({ status: h.status, at: h.at instanceof Date ? h.at.toISOString() : h.at })),
    customerName: o.customerName,
    fulfillment: o.fulfillment,
    deliveryAddress: o.deliveryAddress || '',
    items: (o.items || []).map((i) => ({ name: i.name, optionName: i.optionName || '', quantity: i.quantity, price: i.price, lineTotal: i.lineTotal, note: i.note || '' })),
    subtotal: o.subtotal,
    deliveryFee: o.deliveryFee,
    totalAmount: o.totalAmount,
    paymentMethod: o.paymentMethod,
    paymentStatus: o.paymentStatus,
    estimatedMinutes: o.estimatedMinutes,
    createdAt: o.createdAt instanceof Date ? o.createdAt.toISOString() : o.createdAt,
  };
}

export function phonesMatch(a, b) {
  return a && b && String(a) === String(b);
}

export function assertCode(code, prefix) {
  const c = String(code || '').trim().toUpperCase();
  if (!new RegExp(`^${prefix}-[A-Z2-9]{6}$`).test(c)) throw new HttpError(400, 'Reference code is not valid');
  return c;
}
