import { NOTIFY_DEFAULTS, TEMPLATE_DEFAULTS } from '../../js/sms-defaults.js';
// functions/_lib/settings.js — defaults + loaders for config/onlineOrdering and config/sms
export const ORDER_STATUSES = ['pending', 'accepted', 'preparing', 'ready', 'out_for_delivery', 'completed', 'cancelled', 'rejected'];
export const SERVICE_STATUSES = ['new', 'confirmed', 'declined', 'completed', 'cancelled'];

export const DEFAULT_ORDERING = {
  enabled: true,
  acceptingOrders: true,
  storeName: 'Yum Yard',
  tagline: 'Local food. Big satisfaction.',
  announcement: '',
  businessPhone: '',
  address: '',
  pickupEnabled: true,
  deliveryEnabled: true,
  deliveryFee: 10,
  freeDeliveryOver: 0,
  minOrder: 0,
  estimatedMinutes: 30,
  openTime: '08:00',
  closeTime: '21:00',
  openDays: [0, 1, 2, 3, 4, 5, 6],
  timezoneOffsetMinutes: 0, // Ghana is GMT+0
  paymentMethods: ['cash', 'momo'],
  momoNumber: '',
  momoName: '',
  maxItemsPerOrder: 50,
  servicesEnabled: true,
};

export const DEFAULT_SMS = {
  senderId: '',
  adminAlertPhones: [],
  notify: { ...NOTIFY_DEFAULTS },
  templates: { ...TEMPLATE_DEFAULTS },
};

function deepMerge(base, over) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v);
    } else if (v !== undefined && v !== null && v !== '') {
      out[k] = v;
    } else if (typeof v === 'boolean') {
      out[k] = v;
    }
  }
  return out;
}

export async function loadOrdering(db) {
  const doc = await db.get('config/onlineOrdering');
  const merged = deepMerge(DEFAULT_ORDERING, doc || {});
  // booleans set to false must survive the merge
  for (const k of ['enabled', 'acceptingOrders', 'pickupEnabled', 'deliveryEnabled', 'servicesEnabled']) {
    if (doc && typeof doc[k] === 'boolean') merged[k] = doc[k];
  }
  return merged;
}

export async function loadSmsSettings(db) {
  const doc = await db.get('config/sms');
  const merged = deepMerge(DEFAULT_SMS, doc || {});
  if (doc?.notify) for (const [k, v] of Object.entries(doc.notify)) if (typeof v === 'boolean') merged.notify[k] = v;
  return merged;
}

/** Is the store open right now according to its hours? */
export function isOpenNow(cfg, now = new Date()) {
  const local = new Date(now.getTime() + (Number(cfg.timezoneOffsetMinutes) || 0) * 60000);
  const day = local.getUTCDay();
  if (Array.isArray(cfg.openDays) && cfg.openDays.length && !cfg.openDays.includes(day)) return false;
  const mins = local.getUTCHours() * 60 + local.getUTCMinutes();
  const toMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const open = toMin(cfg.openTime), close = toMin(cfg.closeTime);
  if (open === close) return true; // 24h
  return open < close ? mins >= open && mins < close : mins >= open || mins < close; // overnight hours
}
