// POST /api/orders/:id/notify — staff: SMS the customer about the order's current status
import { handler, json, readJson, HttpError } from '../../../_lib/http.js';
import { Firestore } from '../../../_lib/firestore.js';
import { requireStaff } from '../../../_lib/auth.js';
import { isValidDocId, rateLimit } from '../../../_lib/util.js';
import { notifyOrderStatus } from '../../../_lib/notify.js';

export const onRequestPost = handler(async ({ request, env, params }) => {
  if (!isValidDocId(params.id)) throw new HttpError(400, 'Invalid order');
  const db = new Firestore(env);
  const staff = await requireStaff(request, env, db);
  rateLimit('notify:' + staff.uid, 60, 10 * 60 * 1000);
  rateLimit('notify:' + staff.uid + ':' + params.id, 8, 10 * 60 * 1000); // max resends to one customer
  const body = await readJson(request).catch(() => ({}));
  const order = await db.get(`onlineOrders/${params.id}`);
  if (!order) throw new HttpError(404, 'Order not found');
  const result = await notifyOrderStatus(env, db, params.id, order, new URL(request.url).origin, { force: body.force === true });
  return json(result, result.ok || result.skipped ? 200 : 502);
});
