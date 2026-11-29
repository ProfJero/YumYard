// POST /api/services/:id/notify — staff: SMS the customer about a service request status
import { handler, json, HttpError } from '../../../_lib/http.js';
import { Firestore } from '../../../_lib/firestore.js';
import { requireStaff } from '../../../_lib/auth.js';
import { isValidDocId, rateLimit } from '../../../_lib/util.js';
import { notifyService } from '../../../_lib/notify.js';

export const onRequestPost = handler(async ({ request, env, params }) => {
  if (!isValidDocId(params.id)) throw new HttpError(400, 'Invalid request');
  const db = new Firestore(env);
  const staff = await requireStaff(request, env, db);
  rateLimit('svcnotify:' + staff.uid, 60, 10 * 60 * 1000);
  rateLimit('svcnotify:' + staff.uid + ':' + params.id, 8, 10 * 60 * 1000); // max resends to one customer
  const req = await db.get(`serviceRequests/${params.id}`);
  if (!req) throw new HttpError(404, 'Request not found');
  const results = await notifyService(env, db, params.id, req);
  const ok = results.some((r) => r.ok);
  return json({ ok, results, skipped: !results.length || results.every((r) => r.skipped) });
});
