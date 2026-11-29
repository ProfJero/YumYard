// functions/_lib/firestore.js — minimal Firestore REST client (admin, via service account)
import { getAccessToken, projectId } from './google.js';
import { HttpError } from './http.js';

export const SERVER_TIME = Symbol('serverTimestamp');

// ---------- value encoding ----------
export function encodeValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return { nullValue: null };
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeValue) } };
  if (typeof v === 'object') return { mapValue: { fields: encodeFields(v) } };
  return { stringValue: String(v) };
}

export function encodeFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === SERVER_TIME || v === undefined) continue;
    fields[k] = encodeValue(v);
  }
  return fields;
}

export function decodeValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return new Date(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeValue);
  if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
  if ('referenceValue' in v) return v.referenceValue;
  if ('geoPointValue' in v) return v.geoPointValue;
  return null;
}

export function decodeFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[k] = decodeValue(v);
  return out;
}

function quoteFieldPath(path) {
  return path.split('.').map((p) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(p) ? p : '`' + p.replace(/`/g, '\\`') + '`')).join('.');
}

/** Collect top-level keys whose value is SERVER_TIME (also nested via dot paths). */
function collectServerTimes(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v === SERVER_TIME) out.push(path);
    else if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) collectServerTimes(v, path, out);
  }
  return out;
}

function stripServerTimes(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === SERVER_TIME) continue;
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) ? stripServerTimes(v) : v;
  }
  return out;
}

export class Firestore {
  constructor(env) {
    this.env = env;
    this.pid = projectId(env);
    const base = env.FIRESTORE_API_BASE || 'https://firestore.googleapis.com/v1';
    this.root = `projects/${this.pid}/databases/(default)/documents`;
    this.base = `${base}/${this.root}`;
  }

  async request(method, url, body) {
    const token = await getAccessToken(this.env);
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404 && method === 'GET') return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || res.statusText;
      if (res.status === 409 || /ALREADY_EXISTS|FAILED_PRECONDITION/.test(data?.error?.status || '')) {
        throw new HttpError(409, 'Conflict: ' + msg);
      }
      console.error('Firestore error', method, url, res.status, msg);
      throw new HttpError(502, 'Database request failed. Please try again.');
    }
    return data;
  }

  docName(path) {
    return `${this.root}/${path}`;
  }

  /** Get a document → { id, ...data } or null. */
  async get(path) {
    const data = await this.request('GET', `${this.base}/${path}`);
    if (!data || !data.fields && !data.name) return null;
    return { id: data.name.split('/').pop(), ...decodeFields(data.fields) };
  }

  /**
   * Commit writes atomically. Each write: { path, data, merge?: boolean, mustExist?: boolean, mustNotExist?: boolean, delete?: true }
   * With merge, only the given (top-level / dotted) fields are updated.
   */
  async commit(writes) {
    const body = {
      writes: writes.map((w) => {
        if (w.delete) return { delete: this.docName(w.path) };
        const serverTimes = collectServerTimes(w.data);
        const clean = stripServerTimes(w.data);
        const out = { update: { name: this.docName(w.path), fields: encodeFields(clean) } };
        if (w.merge) out.updateMask = { fieldPaths: Object.keys(clean).map(quoteFieldPath) };
        if (serverTimes.length) out.updateTransforms = serverTimes.map((p) => ({ fieldPath: quoteFieldPath(p), setToServerValue: 'REQUEST_TIME' }));
        if (w.mustNotExist) out.currentDocument = { exists: false };
        else if (w.mustExist) out.currentDocument = { exists: true };
        return out;
      }),
    };
    return this.request('POST', `${this.base}:commit`, body);
  }

  create(path, data) {
    return this.commit([{ path, data, mustNotExist: true }]);
  }

  update(path, data) {
    return this.commit([{ path, data, merge: true, mustExist: true }]);
  }

  /**
   * Simple query: equality filters only (avoids needing composite indexes).
   * filters: [[field, value], ...]
   */
  async query(collection, filters = [], limit = 50) {
    const fieldFilters = filters.map(([field, value]) => ({
      fieldFilter: { field: { fieldPath: quoteFieldPath(field) }, op: 'EQUAL', value: encodeValue(value) },
    }));
    const structuredQuery = { from: [{ collectionId: collection }], limit };
    if (fieldFilters.length === 1) structuredQuery.where = fieldFilters[0];
    else if (fieldFilters.length > 1) structuredQuery.where = { compositeFilter: { op: 'AND', filters: fieldFilters } };
    const rows = await this.request('POST', `${this.base}:runQuery`, { structuredQuery });
    return (rows || []).filter((r) => r.document).map((r) => ({ id: r.document.name.split('/').pop(), ...decodeFields(r.document.fields) }));
  }

  async list(collection, pageSize = 300) {
    const data = await this.request('GET', `${this.base}/${collection}?pageSize=${pageSize}`);
    return (data?.documents || []).map((d) => ({ id: d.name.split('/').pop(), ...decodeFields(d.fields) }));
  }
}
