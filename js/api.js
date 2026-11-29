// js/api.js — calls the Yum Yard server API (Cloudflare Pages Functions) with the staff member's Firebase ID token.
import { auth } from './firebase-config.js';

export class ApiError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details || {};
  }
}

export async function api(path, { method = 'GET', body, auth: withAuth = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (withAuth) {
    const user = auth.currentUser;
    if (!user) throw new ApiError(401, 'Please sign in again.');
    headers.Authorization = 'Bearer ' + (await user.getIdToken());
  }
  let res;
  try {
    res = await fetch('/api/' + path.replace(/^\/+/, ''), { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch (e) {
    throw new ApiError(0, 'Network error. Check your internet connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = data.error || {};
    throw new ApiError(res.status, err.message || `Request failed (${res.status})`, err.code, err);
  }
  return data;
}

export function newIdempotencyKey(prefix = 'yy') {
  const rnd = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `${prefix}-${rnd}`;
}
