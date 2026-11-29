// js/sms-receipt.js — optional SMS receipts for in-store sales (new-sale & sale-details pages)
import { auth } from './firebase-config.js';
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { api } from './api.js';
import { normalizePhone, showToast } from './ui-utils.js';

let status = null;

async function loadStatus() {
  try { status = await api('sms/status'); } catch { status = { configured: false }; }
  return status;
}

export async function sendReceipt(saleId, phone, { resend = false } = {}) {
  const p = normalizePhone(phone);
  if (!p) { showToast('Enter a valid customer phone number to send an SMS receipt', 'warn'); return false; }
  try {
    const r = await api(`sales/${encodeURIComponent(saleId)}/receipt`, { method: 'POST', body: { phone: p, resend } });
    if (r.ok) { showToast('SMS receipt sent'); return true; }
    showToast(r.error || 'SMS receipt not sent', 'warn');
  } catch (e) { showToast('SMS receipt failed: ' + e.message, 'warn'); }
  return false;
}

/** new-sale.html: show the "SMS receipt" checkbox when SMS is configured. */
export function initNewSaleReceipt() {
  const row = document.getElementById('smsReceiptRow');
  const box = document.getElementById('smsReceiptToggle');
  onAuthStateChanged(auth, async (user) => {
    if (!user || !row) return;
    const s = await loadStatus();
    if (s.configured && s.senderId) {
      row.hidden = false;
      box.checked = !!s.notify?.saleReceipt;
    }
  });
  // called by js/new-sale.js after a sale is saved
  window.yyAfterSale = (saleId, phone, completed) => {
    if (!completed || !box || row.hidden || !box.checked || !phone) return;
    sendReceipt(saleId, phone);
  };
}

/** sale-details.html: "Send SMS receipt" button. */
export function initSaleDetailsReceipt() {
  const btn = document.getElementById('smsReceiptBtn');
  if (!btn) return;
  onAuthStateChanged(auth, async (user) => {
    if (!user) return;
    const s = await loadStatus();
    btn.hidden = !(s.configured && s.senderId);
  });
  btn.addEventListener('click', async () => {
    const sale = window._yySale;
    if (!sale) return;
    let phone = sale.customerPhone;
    if (!normalizePhone(phone)) {
      phone = window.prompt('Customer phone number for the SMS receipt (e.g. 0241234567):', '');
      if (!phone) return;
    }
    btn.disabled = true;
    await sendReceipt(sale.id, phone, { resend: true });
    btn.disabled = false;
  });
}
