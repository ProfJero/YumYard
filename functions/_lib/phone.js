// functions/_lib/phone.js — Ghana phone normalisation (ProfJero accepts 0XXXXXXXXX or 233XXXXXXXXX)
import { HttpError } from './http.js';

/** Returns 233XXXXXXXXX or null if the number is not a valid Ghana mobile number. */
export function normalizeGhPhone(input) {
  if (input === undefined || input === null) return null;
  let s = String(input).replace(/[\s\-().]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('00233')) s = s.slice(2);
  if (/^0\d{9}$/.test(s)) s = '233' + s.slice(1);
  else if (/^[235]\d{8}$/.test(s)) s = '233' + s; // e.g. 241234567
  if (!/^233[235]\d{8}$/.test(s)) return null;
  return s;
}

export function requirePhone(input, field = 'Phone number') {
  const p = normalizeGhPhone(input);
  if (!p) throw new HttpError(400, `${field} must be a valid Ghana number (e.g. 0241234567)`);
  return p;
}

export function displayPhone(p) {
  const n = normalizeGhPhone(p);
  return n ? '0' + n.slice(3) : String(p || '');
}
