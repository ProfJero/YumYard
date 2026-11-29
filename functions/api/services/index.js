// POST /api/services — reservation / catering / event / bulk-order requests
// GET  /api/services?code=SR-XXXXXX&phone=... — guest status check
import { handler, json, readJson, assertSameOrigin, HttpError, clientIp } from '../../_lib/http.js';
import { Firestore, SERVER_TIME } from '../../_lib/firestore.js';
import { optionalUser } from '../../_lib/auth.js';
import { loadOrdering } from '../../_lib/settings.js';
import { requireText, cleanText, cleanEmail, randomCode, randomId, rateLimit } from '../../_lib/util.js';
import { requirePhone } from '../../_lib/phone.js';
import { notifyService } from '../../_lib/notify.js';
import { assertCode, phonesMatch } from '../../_lib/orders.js';

const TYPES = ['reservation', 'catering', 'event', 'bulk'];

function publicRequest(id, r) {
  return {
    id, requestCode: r.requestCode, type: r.type, status: r.status, statusReason: r.statusReason || '',
    name: r.name, date: r.date, time: r.time, guests: r.guests, details: r.details,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
  };
}

export const onRequestPost = handler(async (context) => {
  const { request, env } = context;
  assertSameOrigin(request);
  rateLimit('svc:' + clientIp(request), 5, 10 * 60 * 1000);
  const body = await readJson(request);
  const db = new Firestore(env);
  const cfg = await loadOrdering(db);
  if (!cfg.servicesEnabled) throw new HttpError(403, 'Service requests are not available right now.');
  const user = await optionalUser(request, env).catch(() => null);

  const type = String(body.type || '');
  if (!TYPES.includes(type)) throw new HttpError(400, 'Choose a service type');
  const name = requireText(body.name, 'Your name', 60);
  const phone = requirePhone(body.phone);
  const email = cleanEmail(body.email);
  const date = String(body.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'Choose a date');
  const today = new Date().toISOString().slice(0, 10);
  const maxDate = new Date(Date.now() + 366 * 86400000).toISOString().slice(0, 10);
  if (date < today || date > maxDate) throw new HttpError(400, 'Choose a date from today up to one year ahead');
  const time = String(body.time || '');
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new HttpError(400, 'Time is not valid');
  const guests = body.guests === undefined || body.guests === '' ? null : Number(body.guests);
  if (guests !== null && (!Number.isInteger(guests) || guests < 1 || guests > 5000)) throw new HttpError(400, 'Number of guests is not valid');
  if ((type === 'reservation' || type === 'event' || type === 'catering') && !guests) throw new HttpError(400, 'Enter the number of guests');
  const details = cleanText(body.details, 1000, { multiline: true });

  const open = await db.query('serviceRequests', [['phone', phone], ['status', 'new']], 10);
  if (open.length >= 3) throw new HttpError(429, 'You already have requests waiting. We will contact you soon.');

  const id = randomId(20);
  const reqDoc = {
    requestCode: 'SR-' + randomCode(6), type, name, phone, email, date, time, guests, details,
    customerUid: user?.uid || null, status: 'new', statusReason: '',
    statusHistory: [{ status: 'new', at: new Date(), by: 'customer' }],
    createdAt: SERVER_TIME, updatedAt: SERVER_TIME,
  };
  await db.create(`serviceRequests/${id}`, reqDoc);
  const p = notifyService(env, db, id, reqDoc, { admin: true }).catch((e) => console.warn(e));
  if (context.waitUntil) context.waitUntil(p); else await p;
  return json({ request: publicRequest(id, { ...reqDoc, createdAt: new Date() }) }, 201);
});

export const onRequestGet = handler(async ({ request, env }) => {
  rateLimit('svctrack:' + clientIp(request), 60, 10 * 60 * 1000);
  const url = new URL(request.url);
  const code = assertCode(url.searchParams.get('code'), 'SR');
  const phone = requirePhone(url.searchParams.get('phone'));
  const db = new Firestore(env);
  const rows = await db.query('serviceRequests', [['requestCode', code]], 2);
  const match = rows.find((r) => phonesMatch(r.phone, phone));
  if (!match) throw new HttpError(404, 'No request found with that code and phone number.');
  return json({ request: publicRequest(match.id, match) });
});
