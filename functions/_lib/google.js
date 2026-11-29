// functions/_lib/google.js — Firebase ID-token verification + service-account access tokens.
// Uses only WebCrypto, so it runs on Cloudflare Workers / Pages Functions without dependencies.
import { HttpError } from './http.js';

const DEFAULT_PROJECT_ID = 'smart-stock-6bb5c';
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export function projectId(env) {
  return env.FIREBASE_PROJECT_ID || serviceAccount(env, false)?.project_id || DEFAULT_PROJECT_ID;
}

// ---------- base64url ----------
function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64url(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------- ID token verification ----------
let jwksCache = { keys: null, expires: 0, url: '' };

async function getJwks(env) {
  const url = env.FIREBASE_JWKS_URL || JWKS_URL;
  if (jwksCache.keys && jwksCache.expires > Date.now() && jwksCache.url === url) return jwksCache.keys;
  const res = await fetch(url);
  if (!res.ok) throw new HttpError(503, 'Could not verify sign-in right now. Try again.');
  const body = await res.json();
  const maxAge = Number((res.headers.get('Cache-Control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
  jwksCache = { keys: body.keys || [], expires: Date.now() + Math.min(maxAge, 6 * 3600) * 1000, url };
  return jwksCache.keys;
}

/** Verify a Firebase Auth ID token. Returns its claims (uid in `sub`). Throws 401 on failure. */
export async function verifyIdToken(token, env, request) {
  if (!token || typeof token !== 'string') throw new HttpError(401, 'Sign in required');
  const parts = token.split('.');
  if (parts.length !== 3) throw new HttpError(401, 'Invalid sign-in token');
  let header, payload;
  try {
    header = JSON.parse(dec.decode(b64urlToBytes(parts[0])));
    payload = JSON.parse(dec.decode(b64urlToBytes(parts[1])));
  } catch {
    throw new HttpError(401, 'Invalid sign-in token');
  }
  // Local testing only: the Firebase Auth emulator issues unsigned tokens. Like the Admin SDK, trust them
  // only when FIREBASE_AUTH_EMULATOR_HOST is configured AND the request is to localhost (never in production).
  const host = request ? new URL(request.url).hostname : '';
  if (env.FIREBASE_AUTH_EMULATOR_HOST && header.alg === 'none' && (host === 'localhost' || host === '127.0.0.1')) {
    const pid = projectId(env);
    if (payload.aud !== pid || !payload.sub) throw new HttpError(401, 'Invalid sign-in token');
    return { uid: payload.sub, email: payload.email || '', claims: payload };
  }
  if (header.alg !== 'RS256' || !header.kid) throw new HttpError(401, 'Invalid sign-in token');

  let keys = await getJwks(env);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    jwksCache.expires = 0; // keys may have rotated
    keys = await getJwks(env);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new HttpError(401, 'Sign-in token expired. Please sign in again.');

  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new HttpError(401, 'Invalid sign-in token');

  const pid = projectId(env);
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== pid || payload.iss !== `https://securetoken.google.com/${pid}`) throw new HttpError(401, 'Invalid sign-in token');
  if (typeof payload.exp !== 'number' || payload.exp < now - 30) throw new HttpError(401, 'Sign-in expired. Please sign in again.');
  if (typeof payload.iat !== 'number' || payload.iat > now + 300) throw new HttpError(401, 'Invalid sign-in token');
  if (!payload.sub || typeof payload.sub !== 'string') throw new HttpError(401, 'Invalid sign-in token');
  return { uid: payload.sub, email: payload.email || '', claims: payload };
}

export function bearerToken(request) {
  const h = request.headers.get('Authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

// ---------- Service account access token ----------
function serviceAccount(env, required = true) {
  const raw = env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    if (required) throw new HttpError(503, 'Online ordering is not configured yet (missing FIREBASE_SERVICE_ACCOUNT).', 'not_configured');
    return null;
  }
  try {
    const sa = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!sa.client_email || !sa.private_key) throw new Error('missing fields');
    return sa;
  } catch {
    if (required) throw new HttpError(503, 'FIREBASE_SERVICE_ACCOUNT is not valid JSON.', 'not_configured');
    return null;
  }
}

let tokenCache = { token: null, expires: 0, email: '' };

function pemToPkcs8(pem) {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\\n/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export async function getAccessToken(env) {
  const sa = serviceAccount(env);
  if (tokenCache.token && tokenCache.expires > Date.now() + 60_000 && tokenCache.email === sa.client_email) return tokenCache.token;

  const now = Math.floor(Date.now() / 1000);
  const tokenUrl = env.GOOGLE_OAUTH_TOKEN_URL || TOKEN_URL;
  const header = bytesToB64url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = bytesToB64url(enc.encode(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  })));
  const key = await crypto.subtle.importKey('pkcs8', pemToPkcs8(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(header + '.' + claims));
  const assertion = `${header}.${claims}.${bytesToB64url(sig)}`;

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  });
  if (!res.ok) {
    console.error('Service account token error', res.status, await res.text().catch(() => ''));
    throw new HttpError(503, 'Server could not authenticate with Firebase. Check FIREBASE_SERVICE_ACCOUNT.', 'not_configured');
  }
  const body = await res.json();
  tokenCache = { token: body.access_token, expires: Date.now() + (body.expires_in || 3600) * 1000, email: sa.client_email };
  return tokenCache.token;
}

export function isFirestoreConfigured(env) {
  return !!serviceAccount(env, false);
}
