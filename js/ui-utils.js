// js/ui-utils.js — small shared UI helpers (safe HTML, money, dates, toasts)

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
/** Escape any value for safe insertion into HTML (text or attribute). */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"'`]/g, (c) => ESC[c]);
}

export function money(n) {
  return 'GH₵' + (Number(n) || 0).toFixed(2);
}

export function toDate(ts) {
  if (!ts) return null;
  if (typeof ts.toDate === 'function') return ts.toDate();
  if (ts instanceof Date) return ts;
  if (typeof ts === 'object' && typeof ts.seconds === 'number') return new Date(ts.seconds * 1000);
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fmtDateTime(ts) {
  const d = toDate(ts);
  return d ? d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
}

export function timeAgo(ts) {
  const d = toDate(ts);
  if (!d) return '';
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}

/** 233241234567 → 024 123 4567 */
export function phoneDisplay(p) {
  const s = String(p || '').replace(/\D/g, '');
  const local = s.startsWith('233') ? '0' + s.slice(3) : s;
  return local.length === 10 ? `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}` : String(p || '');
}

/** Returns 233XXXXXXXXX or null. Mirrors the server's rules. */
export function normalizePhone(input) {
  let s = String(input || '').replace(/[\s\-().]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('00233')) s = s.slice(2);
  if (/^0\d{9}$/.test(s)) s = '233' + s.slice(1);
  else if (/^[235]\d{8}$/.test(s)) s = '233' + s;
  return /^233[235]\d{8}$/.test(s) ? s : null;
}

export function showToast(message, type = 'success') {
  const toast = document.getElementById('toast');
  const msg = document.getElementById('toastMsg');
  if (!toast || !msg) return;
  const icons = {
    success: 'fa-regular fa-circle-check text-emerald-400',
    error: 'fa-solid fa-circle-exclamation text-red-400',
    info: 'fa-solid fa-circle-info text-sky-300',
    warn: 'fa-solid fa-triangle-exclamation text-amber-300',
  };
  msg.textContent = message;
  const i = toast.querySelector('i');
  if (i) i.className = icons[type] || icons.success;
  toast.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.remove('show'), type === 'error' ? 6000 : 3500);
}

/** SMS page count, same rules as ProfJero billing. */
const GSM7 = /^[A-Za-z0-9 \r\n@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\\[~\]|€]*$/;
export function smsInfo(text) {
  const s = String(text || '');
  const unicode = !GSM7.test(s);
  const len = unicode ? [...s].length : s.length + (s.match(/[\^{}\\\[~\]|€]/g) || []).length;
  const single = unicode ? 70 : 160, multi = unicode ? 67 : 153;
  const pages = len === 0 ? 0 : len <= single ? 1 : Math.ceil(len / multi);
  return { length: len, pages, unicode, perPage: pages > 1 ? multi : single };
}

export const ORDER_STATUS = {
  pending: { label: 'New', cls: 'bg-amber-100 text-amber-800', icon: 'fa-bell' },
  accepted: { label: 'Accepted', cls: 'bg-sky-100 text-sky-800', icon: 'fa-thumbs-up' },
  preparing: { label: 'Preparing', cls: 'bg-indigo-100 text-indigo-800', icon: 'fa-fire-burner' },
  ready: { label: 'Ready', cls: 'bg-emerald-100 text-emerald-800', icon: 'fa-bell-concierge' },
  out_for_delivery: { label: 'On the way', cls: 'bg-purple-100 text-purple-800', icon: 'fa-motorcycle' },
  completed: { label: 'Completed', cls: 'bg-gray-200 text-gray-800', icon: 'fa-circle-check' },
  cancelled: { label: 'Cancelled', cls: 'bg-red-100 text-red-700', icon: 'fa-ban' },
  rejected: { label: 'Rejected', cls: 'bg-red-100 text-red-700', icon: 'fa-circle-xmark' },
};
