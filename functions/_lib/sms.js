// functions/_lib/sms.js — ProfJero Connect SMS API client (server-side only)
import { HttpError } from './http.js';

const DEFAULT_BASE = 'https://profjero-sms-api-prod.amoakob947.workers.dev';

export function smsConfigured(env) {
  return !!env.PROFJERO_API_KEY;
}

export class SmsClient {
  constructor(env) {
    if (!env.PROFJERO_API_KEY) {
      throw new HttpError(503, 'SMS is not configured yet. Add the PROFJERO_API_KEY secret in Cloudflare.', 'sms_not_configured');
    }
    this.key = env.PROFJERO_API_KEY;
    this.base = (env.SMS_API_BASE || DEFAULT_BASE).replace(/\/+$/, '');
  }

  async call(method, path, { body, idempotencyKey, query } = {}) {
    const url = new URL(this.base + path);
    if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    const headers = { Authorization: `Bearer ${this.key}`, Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

    let res;
    try {
      res = await fetch(url.toString(), { method, headers, body: body ? JSON.stringify(body) : undefined });
    } catch (e) {
      throw new HttpError(502, 'Could not reach the SMS provider. Please try again.', 'sms_unreachable');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || `SMS provider error (${res.status})`;
      // Never leak "invalid API key" style messages verbatim to non-admins; callers decide.
      const status = res.status === 401 ? 502 : res.status >= 500 ? 502 : res.status;
      const err = new HttpError(status, res.status === 401 ? 'SMS provider rejected the API key. Check PROFJERO_API_KEY.' : msg, `sms_${res.status}`);
      err.details = { providerStatus: res.status, requestId: data?.error?.requestId };
      if (res.status === 429) err.retryAfter = res.headers.get('Retry-After') || 30;
      throw err;
    }
    return data;
  }

  balance() { return this.call('GET', '/v1/balance'); }
  wallet() { return this.call('GET', '/v1/wallet'); }
  transactions(limit, before) { return this.call('GET', '/v1/wallet/transactions', { query: { limit, before } }); }
  senderIds() { return this.call('GET', '/v1/sender-ids'); }
  pricing() { return this.call('GET', '/v1/pricing'); }
  estimate(body) { return this.call('POST', '/v1/sms/estimate', { body }); }
  send(body, idempotencyKey) { return this.call('POST', '/v1/sms/send', { body, idempotencyKey }); }
  batches(limit, before) { return this.call('GET', '/v1/sms/batches', { query: { limit, before } }); }
  batch(id) { return this.call('GET', `/v1/sms/batches/${encodeURIComponent(id)}`); }
  campaigns() { return this.call('GET', '/v1/campaigns'); }
  campaign(id) { return this.call('GET', `/v1/campaigns/${encodeURIComponent(id)}`); }
  cancelCampaign(id) { return this.call('POST', `/v1/campaigns/${encodeURIComponent(id)}/cancel`); }
  createPayment(body, idempotencyKey) { return this.call('POST', '/v1/payments', { body, idempotencyKey }); }
  payment(ref) { return this.call('GET', `/v1/payments/${encodeURIComponent(ref)}`); }
  payments(limit) { return this.call('GET', '/v1/payments', { query: { limit } }); }
}

/** Public pricing does not need a key. */
export async function publicPricing(env) {
  const base = (env.SMS_API_BASE || DEFAULT_BASE).replace(/\/+$/, '');
  const res = await fetch(base + '/v1/pricing');
  if (!res.ok) throw new HttpError(502, 'Could not load SMS pricing');
  return res.json();
}

/** GSM-7 vs Unicode page estimate (mirrors the provider's billing rules). */
const GSM7 = /^[A-Za-z0-9 \r\n@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\\[~\]|€]*$/;
export function smsPages(text) {
  const s = String(text || '');
  const unicode = !GSM7.test(s);
  const len = unicode ? [...s].length : s.length + (s.match(/[\^{}\\\[~\]|€]/g) || []).length;
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  return len <= single ? 1 : Math.ceil(len / multi);
}
