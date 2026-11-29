// /api/sms/* — admin-only proxy to ProfJero Connect. The API key never leaves the server.
import { handler, json, readJson, HttpError } from '../../_lib/http.js';
import { Firestore } from '../../_lib/firestore.js';
import { requireAdmin, requireStaff } from '../../_lib/auth.js';
import { SmsClient, smsConfigured, publicPricing } from '../../_lib/sms.js';
import { normalizeGhPhone } from '../../_lib/phone.js';
import { rateLimit, cleanEmail } from '../../_lib/util.js';
import { loadSmsSettings } from '../../_lib/settings.js';
import { isFirestoreConfigured } from '../../_lib/google.js';

const MAX_RECIPIENTS = 10000;
const ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

function idempotencyKey(body) {
  const k = String(body.idempotencyKey || '');
  if (k.length < 8 || k.length > 120 || !/^[A-Za-z0-9_.:-]+$/.test(k)) throw new HttpError(400, 'idempotencyKey (8–120 letters, digits, - _ . :) is required');
  return k;
}

function limitParam(url, def = 20, max = 100) {
  const n = Number(url.searchParams.get('limit') || def);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : def;
}

function cursorParam(url) {
  const b = url.searchParams.get('before');
  if (!b) return undefined;
  if (b.length > 300 || /[\s<>]/.test(b)) throw new HttpError(400, 'Invalid cursor');
  return b;
}

/** Validate & normalise a send/estimate body coming from the dashboard. */
function buildMessageBody(body, { requireSender }) {
  const message = String(body.message || '').trim();
  if (!message) throw new HttpError(400, 'Message is required');
  if (message.length > 1600) throw new HttpError(400, 'Message can be at most 1,600 characters');
  if (!Array.isArray(body.recipients) || !body.recipients.length) throw new HttpError(400, 'Add at least one recipient');
  if (body.recipients.length > MAX_RECIPIENTS) throw new HttpError(400, `At most ${MAX_RECIPIENTS} recipients per send`);

  const seen = new Set();
  const invalid = [];
  const recipients = [];
  for (const r of body.recipients) {
    const raw = typeof r === 'object' && r ? r.phone : r;
    const phone = normalizeGhPhone(raw);
    if (!phone) { if (invalid.length < 20) invalid.push(String(raw).slice(0, 20)); continue; }
    if (seen.has(phone)) continue;
    seen.add(phone);
    if (typeof r === 'object' && r && r.fields && typeof r.fields === 'object') {
      const fields = {};
      for (const [k, v] of Object.entries(r.fields).slice(0, 20)) {
        if (/^[A-Za-z_][A-Za-z0-9_]{0,30}$/.test(k) && v !== null && v !== undefined) fields[k] = String(v).slice(0, 200);
      }
      recipients.push({ phone, fields });
    } else {
      recipients.push(phone);
    }
  }
  if (!recipients.length) throw new HttpError(400, 'None of the phone numbers are valid Ghana numbers', 'invalid_recipients');

  const out = { message, recipients };
  if (requireSender) {
    const senderId = String(body.senderId || '').trim();
    if (!senderId || senderId.length > 11 || !/^[A-Za-z0-9 .&-]+$/.test(senderId)) throw new HttpError(400, 'Choose an approved Sender ID (max 11 characters)');
    out.senderId = senderId;
  }
  if (body.scheduleAt) {
    const d = new Date(body.scheduleAt);
    if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Schedule time is not valid');
    if (d.getTime() < Date.now() + 60_000) throw new HttpError(400, 'Schedule time must be at least 1 minute in the future');
    if (d.getTime() > Date.now() + 365 * 86400000) throw new HttpError(400, 'Schedule time must be within a year');
    out.scheduleAt = d.toISOString();
  }
  return { body: out, invalid, duplicates: body.recipients.length - recipients.length - invalid.length };
}

async function route(method, segs, ctx) {
  const { request, env } = ctx;
  const url = new URL(request.url);
  const db = new Firestore(env);
  const [a, b, c] = segs;

  // Status is visible to any staff member (used to show/hide SMS buttons).
  if (method === 'GET' && a === 'status' && !b) {
    await requireStaff(request, env, db);
    const settings = await loadSmsSettings(db);
    return json({ configured: smsConfigured(env), firestore: isFirestoreConfigured(env), senderId: settings.senderId, notify: settings.notify });
  }

  const admin = await requireAdmin(request, env, db);
  rateLimit('sms:' + admin.uid, 120, 60 * 1000);

  if (method === 'GET' && a === 'pricing' && !b) return json(await publicPricing(env));

  const sms = new SmsClient(env);
  if (method === 'GET') {
    if (a === 'balance' && !b) return json(await sms.balance());
    if (a === 'wallet' && !b) return json(await sms.wallet());
    if (a === 'wallet' && b === 'transactions' && !c) return json(await sms.transactions(limitParam(url, 50), cursorParam(url)));
    if (a === 'sender-ids' && !b) return json(await sms.senderIds());
    if (a === 'batches' && !b) return json(await sms.batches(limitParam(url), cursorParam(url)));
    if (a === 'batches' && b && !c && ID_RE.test(b)) return json(await sms.batch(b));
    if (a === 'campaigns' && !b) return json(await sms.campaigns());
    if (a === 'campaigns' && b && !c && ID_RE.test(b)) return json(await sms.campaign(b));
    if (a === 'payments' && !b) return json(await sms.payments(limitParam(url)));
    if (a === 'payments' && b && !c && ID_RE.test(b)) return json(await sms.payment(b));
  }

  if (method === 'POST') {
    const body = await readJson(request, 2 * 1024 * 1024);
    if (a === 'estimate' && !b) {
      const { body: est, invalid, duplicates } = buildMessageBody(body, { requireSender: false });
      delete est.scheduleAt;
      const res = await sms.estimate(est);
      return json({ ...res, invalid, duplicates });
    }
    if (a === 'send' && !b) {
      rateLimit('smssend:' + admin.uid, 20, 60 * 1000);
      const key = idempotencyKey(body);
      const { body: send, invalid, duplicates } = buildMessageBody(body, { requireSender: true });
      const res = await sms.send(send, key);
      await db.commit([{ path: `smsLog/${key.replace(/[^A-Za-z0-9_-]/g, '_')}`, data: {
        key, context: { type: 'manual', by: admin.uid, byName: admin.name, audience: String(body.audience || 'custom').slice(0, 40) },
        recipientsCount: send.recipients.length, message: send.message, senderId: send.senderId,
        scheduled: !!res.scheduled, scheduleAt: send.scheduleAt || null,
        batchId: res?.batch?.id || null, campaignId: res?.campaign?.id || null,
        status: res?.batch?.status || res?.campaign?.status || 'submitted', createdAt: new Date(),
      } }]).catch(() => {});
      return json({ ...res, invalid, duplicates }, 201);
    }
    if (a === 'campaigns' && b && c === 'cancel' && ID_RE.test(b)) return json(await sms.cancelCampaign(b));
    if (a === 'payments' && !b) {
      const key = idempotencyKey(body);
      const req = {};
      if (body.packageId) {
        if (!ID_RE.test(String(body.packageId))) throw new HttpError(400, 'Invalid package');
        req.packageId = String(body.packageId);
      } else {
        const units = Number(body.units);
        if (!Number.isInteger(units) || units < 1 || units > 10_000_000) throw new HttpError(400, 'Enter a whole number of units');
        req.units = units;
      }
      const email = cleanEmail(body.email);
      if (email) req.email = email;
      if (body.method === 'mobile_money' || body.method === 'card') req.method = body.method;
      req.callbackUrl = `${url.origin}/sms.html?tab=buy&topup=done`;
      return json(await sms.createPayment(req, key), 201);
    }
    if (a === 'test' && !b) {
      rateLimit('smstest:' + admin.uid, 5, 10 * 60 * 1000);
      const phone = normalizeGhPhone(body.phone);
      if (!phone) throw new HttpError(400, 'Enter a valid Ghana phone number');
      const settings = await loadSmsSettings(db);
      const senderId = String(body.senderId || settings.senderId || '');
      if (!senderId) throw new HttpError(400, 'Set a Sender ID first');
      const res = await sms.send({ senderId, message: 'Yum Yard: this is a test message from your SMS settings. It works!', recipients: [phone] }, `yy-test-${admin.uid}-${Date.now()}`);
      return json(res, 201);
    }
  }
  throw new HttpError(404, 'Unknown SMS endpoint');
}

export const onRequest = handler(async (ctx) => {
  const method = ctx.request.method.toUpperCase();
  if (!['GET', 'POST'].includes(method)) throw new HttpError(405, 'Method not allowed');
  const raw = ctx.params.path;
  const segs = (Array.isArray(raw) ? raw : raw ? [raw] : []).map(String);
  return route(method, segs, ctx);
});
