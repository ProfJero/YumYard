// GET /api/orders/track?code=YY-XXXXXX&phone=024... — guest order tracking
import { handler, json, HttpError, clientIp } from '../../_lib/http.js';
import { Firestore } from '../../_lib/firestore.js';
import { requirePhone } from '../../_lib/phone.js';
import { publicOrder, phonesMatch, assertCode } from '../../_lib/orders.js';
import { rateLimit } from '../../_lib/util.js';

export const onRequestGet = handler(async ({ request, env }) => {
  rateLimit('track:' + clientIp(request), 60, 10 * 60 * 1000);
  const url = new URL(request.url);
  const code = assertCode(url.searchParams.get('code'), 'YY');
  const phone = requirePhone(url.searchParams.get('phone'));
  const db = new Firestore(env);
  const rows = await db.query('onlineOrders', [['orderCode', code]], 2);
  const match = rows.find((o) => phonesMatch(o.customerPhone, phone));
  // Same message whether the code or the phone is wrong, so codes can't be enumerated.
  if (!match) throw new HttpError(404, 'No order found with that code and phone number.');
  return json({ order: publicOrder(match.id, match) });
});
