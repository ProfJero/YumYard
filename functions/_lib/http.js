// functions/_lib/http.js — shared HTTP helpers for Pages Functions

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || `http_${status}`;
  }
}

const SECURITY_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...SECURITY_HEADERS, ...extraHeaders },
  });
}

export function errorResponse(err) {
  if (err instanceof HttpError) {
    const headers = {};
    if (err.retryAfter) headers['Retry-After'] = String(err.retryAfter);
    return json({ error: { code: err.code, message: err.message, ...(err.details || {}) } }, err.status, headers);
  }
  console.error('Unhandled error:', err && err.stack ? err.stack : err);
  return json({ error: { code: 'http_500', message: 'Something went wrong. Please try again.' } }, 500);
}

/** Wrap a handler so thrown HttpErrors become JSON responses. */
export function handler(fn) {
  return async (context) => {
    try {
      return await fn(context);
    } catch (err) {
      return errorResponse(err);
    }
  };
}

const MAX_BODY_BYTES = 64 * 1024;

export async function readJson(request, maxBytes = MAX_BODY_BYTES) {
  const ct = request.headers.get('Content-Type') || '';
  if (!ct.toLowerCase().includes('application/json')) {
    throw new HttpError(415, 'Content-Type must be application/json');
  }
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > maxBytes) throw new HttpError(413, 'Request body too large');
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Request body too large');
  try {
    const data = JSON.parse(text || '{}');
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
    return data;
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }
}

/**
 * Reject browser requests coming from another site. Bearer-token APIs are not
 * CSRF-able, but the public order endpoints are, so we enforce same-origin.
 */
export function assertSameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return; // non-browser clients / same-origin GET
  const url = new URL(request.url);
  if (origin !== url.origin) throw new HttpError(403, 'Cross-origin requests are not allowed');
}

export function methodNotAllowed(allowed) {
  return json({ error: { code: 'http_405', message: 'Method not allowed' } }, 405, { Allow: allowed.join(', ') });
}

export function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';
}
