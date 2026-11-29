// POST /api/sales/:id/receipt — staff: SMS a receipt for an in-store sale
import { handler, json, readJson, HttpError } from '../../../_lib/http.js';
import { Firestore } from '../../../_lib/firestore.js';
import { requireStaff } from '../../../_lib/auth.js';
import { isValidDocId, fillTemplate, formatGhs, rateLimit } from '../../../_lib/util.js';
import { normalizeGhPhone } from '../../../_lib/phone.js';
import { loadSmsSettings } from '../../../_lib/settings.js';
import { sendSms } from '../../../_lib/notify.js';

const METHOD = { cash: 'Cash', momo: 'Mobile Money', card: 'Card', mobile_money: 'Mobile Money', bank: 'Bank transfer' };

export const onRequestPost = handler(async ({ request, env, params }) => {
  if (!isValidDocId(params.id)) throw new HttpError(400, 'Invalid sale');
  const db = new Firestore(env);
  const staff = await requireStaff(request, env, db);
  rateLimit('receipt:' + staff.uid, 30, 10 * 60 * 1000);
  const body = await readJson(request).catch(() => ({}));
  const sale = await db.get(`sales/${params.id}`);
  if (!sale) throw new HttpError(404, 'Sale not found');
  const phone = normalizeGhPhone(body.phone || sale.customerPhone);
  if (!phone) throw new HttpError(400, 'This sale has no valid customer phone number');
  const settings = await loadSmsSettings(db);
  const created = sale.createdAt instanceof Date ? sale.createdAt : new Date();
  const message = fillTemplate(settings.templates.saleReceipt, {
    receipt_no: sale.saleId || params.id.slice(0, 8).toUpperCase(),
    total: formatGhs(sale.totalAmount),
    payment_method: METHOD[sale.paymentMethod] || sale.paymentMethod || 'Cash',
    date: created.toISOString().slice(0, 16).replace('T', ' '),
    first_name: (sale.customerName || 'Customer').split(' ')[0],
    item_count: (sale.items || []).reduce((s, i) => s + (i.quantity || 0), 0),
  });
  const resend = body.resend === true ? `-r${Date.now()}` : '';
  const result = await sendSms(env, db, { to: phone, message, key: `yy-sale-${params.id}-receipt${resend}`, context: { type: 'receipt', saleId: params.id } });
  return json(result, result.ok || result.skipped ? 200 : 502);
});
