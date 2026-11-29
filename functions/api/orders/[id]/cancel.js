// POST /api/orders/:id/cancel — customer cancels while the order is still pending
import { handler, json, readJson, assertSameOrigin, HttpError, clientIp } from '../../../_lib/http.js';
import { Firestore, SERVER_TIME } from '../../../_lib/firestore.js';
import { optionalUser } from '../../../_lib/auth.js';
import { normalizeGhPhone } from '../../../_lib/phone.js';
import { isValidDocId, rateLimit, cleanText } from '../../../_lib/util.js';
import { publicOrder, phonesMatch } from '../../../_lib/orders.js';

export const onRequestPost = handler(async ({ request, env, params }) => {
  assertSameOrigin(request);
  rateLimit('cancel:' + clientIp(request), 10, 10 * 60 * 1000);
  if (!isValidDocId(params.id)) throw new HttpError(400, 'Invalid order');
  const body = await readJson(request);
  const db = new Firestore(env);
  const order = await db.get(`onlineOrders/${params.id}`);
  const user = await optionalUser(request, env).catch(() => null);
  const owns = order && ((user && order.customerUid === user.uid) ||
    (phonesMatch(order.customerPhone, normalizeGhPhone(body.phone)) && String(body.code || '').toUpperCase() === order.orderCode));
  if (!owns) throw new HttpError(404, 'Order not found');
  if (order.status !== 'pending') throw new HttpError(409, 'This order has already been accepted. Please call us to make changes.');

  const now = new Date();
  const statusHistory = [...(order.statusHistory || []), { status: 'cancelled', at: now, by: 'customer' }];
  const reason = cleanText(body.reason, 120) || 'Cancelled by customer';
  await db.update(`onlineOrders/${params.id}`, { status: 'cancelled', statusReason: reason, statusHistory, updatedAt: SERVER_TIME });
  return json({ order: publicOrder(params.id, { ...order, status: 'cancelled', statusReason: reason, statusHistory }) });
});
