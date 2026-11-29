// functions/_lib/util.js — validation & formatting helpers
import { HttpError } from './http.js';

/** Strip control chars & angle brackets, collapse whitespace, cap length. */
export function cleanText(value, maxLen = 200, { multiline = false } = {}) {
  if (value === undefined || value === null) return '';
  let s = String(value);
  s = s.replace(/[<>]/g, '');
  s = multiline
    ? s.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n')
    : s.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ');
  s = s.trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export function requireText(value, field, maxLen = 200, opts) {
  const s = cleanText(value, maxLen, opts);
  if (!s) throw new HttpError(400, `${field} is required`);
  return s;
}

export function cleanEmail(value) {
  const s = cleanText(value, 120).toLowerCase();
  if (!s) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw new HttpError(400, 'Email address is not valid');
  return s;
}

export function toMoney(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function formatGhs(n) {
  return 'GHS ' + toMoney(n).toFixed(2);
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

export function randomCode(len = 6) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

export function randomId(len = 20) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

/** Fill {placeholders} in a template from a values map (unknown keys are left blank). */
export function fillTemplate(template, values) {
  return String(template || '').replace(/\{(\w+)(?:\|([^}]*))?\}/g, (_, key, fallback) => {
    const v = values[key];
    return v === undefined || v === null || v === '' ? (fallback ?? '') : String(v);
  }).replace(/[ \t]{2,}/g, ' ').trim();
}

export function isValidDocId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

/** Very small per-isolate sliding-window limiter (best effort, complements Firestore checks). */
const buckets = new Map();
export function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) {
    const retry = Math.ceil((windowMs - (now - arr[0])) / 1000);
    const err = new HttpError(429, 'Too many requests. Please wait a moment and try again.');
    err.retryAfter = retry;
    throw err;
  }
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (!v.length || now - v[v.length - 1] > windowMs) buckets.delete(k);
  }
}
