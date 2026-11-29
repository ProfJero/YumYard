// js/sale-details.js
import { auth, db } from './firebase-config.js';
import {
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {
    doc,
    getDoc,
    collection,
    query,
    where,
    getDocs
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// 🔥 Import auto-logout (since this page is used by both admin and staff)
import { initAutoLogout } from './auto-logout.js';

// ============================================================
// STATE
// ============================================================
let saleData = null;

// ============================================================
// DOM REFERENCES
// ============================================================
const loadingState = document.getElementById('loadingState');
const saleContent = document.getElementById('saleContent');
const saleId = document.getElementById('saleId');
const saleTitle = document.getElementById('saleTitle');
const saleDateTime = document.getElementById('saleDateTime');
const statusBadge = document.getElementById('statusBadge');
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const paymentBadge = document.getElementById('paymentBadge');
const paymentMethod = document.getElementById('paymentMethod');
const cashierName = document.getElementById('cashierName');
const customerEmail = document.getElementById('customerEmail');
const orderItems = document.getElementById('orderItems');
const subtotalAmount = document.getElementById('subtotalAmount');
const discountAmount = document.getElementById('discountAmount');
const totalAmount = document.getElementById('totalAmount');
const receivedAmount = document.getElementById('receivedAmount');
const changeAmount = document.getElementById('changeAmount');
const receiptContent = document.getElementById('receiptContent');

// ============================================================
// TOAST
// ============================================================
function showToast(message, icon = 'fa-regular fa-circle-check', color = 'text-emerald-400') {
    const toast = document.getElementById('toast');
    const toastMsg = document.getElementById('toastMsg');
    if (!toast) return;
    toastMsg.textContent = message;
    toast.querySelector('i').className = icon + ' ' + color;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 3000);
}

// ============================================================
// DROPDOWN TOGGLES (Profile & Notifications)
// ============================================================
function toggleDropdown(dropdown, event) {
    if (!event) return;
    event.stopPropagation();
    document.querySelectorAll('.dropdown-menu.show').forEach(d => {
        if (d !== dropdown) d.classList.remove('show');
    });
    dropdown.classList.toggle('show');
}

function setupDropdowns() {
    const profileToggle = document.getElementById('profileToggle');
    const profileDropdown = document.getElementById('profileDropdown');
    const notificationToggle = document.getElementById('notificationToggle');
    const notificationDropdown = document.getElementById('notificationDropdown');

    if (profileToggle && profileDropdown) {
        profileToggle.addEventListener('click', (e) => toggleDropdown(profileDropdown, e));
    }
    if (notificationToggle && notificationDropdown) {
        notificationToggle.addEventListener('click', (e) => toggleDropdown(notificationDropdown, e));
    }

    document.addEventListener('click', function(e) {
        if (profileDropdown && !e.target.closest('#profileWrapper')) {
            profileDropdown.classList.remove('show');
        }
        if (notificationDropdown && !e.target.closest('#notificationWrapper')) {
            notificationDropdown.classList.remove('show');
        }
    });
}

// ============================================================
// HELPERS
// ============================================================
function formatCurrency(amount) {
    return `GH₵${parseFloat(amount || 0).toFixed(2)}`;
}

function formatDateTime(timestamp) {
    if (!timestamp) return 'N/A';
    try {
        const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
        return date.toLocaleDateString('en-US', {
            day: '2-digit',
            month: 'short',
            year: 'numeric'
        }) + ', ' + date.toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit'
        });
    } catch {
        return 'N/A';
    }
}

function getStatusData(status) {
    const map = {
        'completed': { class: 'badge-completed', dot: 'bg-green-500', label: 'Completed' },
        'cancelled': { class: 'badge-cancelled', dot: 'bg-red-600', label: 'Cancelled' },
        'pending': { class: 'badge-pending', dot: 'bg-yellow-500', label: 'Pending' }
    };
    return map[status?.toLowerCase()] || map['completed'];
}

function getPaymentData(method) {
    const map = {
        'cash': { class: 'badge-cash', icon: 'fa-solid fa-money-bill-wave', label: 'Cash' },
        'mobile': { class: 'badge-momo', icon: 'fa-solid fa-mobile-screen-button', label: 'Mobile Money' },
        'momo': { class: 'badge-momo', icon: 'fa-solid fa-mobile-screen-button', label: 'Mobile Money' },
        'card': { class: 'badge-card', icon: 'fa-regular fa-credit-card', label: 'Card' },
        'other': { class: 'badge-card', icon: 'fa-regular fa-credit-card', label: 'Other' }
    };
    const key = method?.toLowerCase() || 'cash';
    return map[key] || map['cash'];
}

// ============================================================
// LOAD SALE DETAILS
// ============================================================
async function loadSaleDetails(saleIdParam) {
    try {
        const urlParams = new URLSearchParams(window.location.search);
        const saleIdFromUrl = saleIdParam || urlParams.get('id');

        if (!saleIdFromUrl) {
            showToast('No sale ID provided', 'fa-regular fa-circle-exclamation', 'text-red-400');
            loadingState.innerHTML = `
                <div class="text-center text-red-500 py-8">
                    <i class="fa-regular fa-circle-exclamation text-3xl mb-3 block"></i>
                    No sale ID provided. Please go back to sales.
                </div>
            `;
            return;
        }

        let saleDoc = await getDoc(doc(db, 'sales', saleIdFromUrl));

        if (!saleDoc.exists()) {
            const q = query(collection(db, 'sales'), where('saleId', '==', saleIdFromUrl));
            const querySnapshot = await getDocs(q);
            if (!querySnapshot.empty) {
                saleDoc = querySnapshot.docs[0];
            }
        }

        if (!saleDoc || !saleDoc.exists()) {
            loadingState.innerHTML = `
                <div class="text-center text-red-500 py-8">
                    <i class="fa-regular fa-circle-exclamation text-3xl mb-3 block"></i>
                    Sale not found. Please go back to sales.
                </div>
            `;
            return;
        }

        saleData = { id: saleDoc.id, ...saleDoc.data() };
        window._yySale = saleData;
        renderSaleDetails();

    } catch (error) {
        console.error('Error loading sale:', error);
        loadingState.innerHTML = `
            <div class="text-center text-red-500 py-8">
                <i class="fa-regular fa-circle-exclamation text-3xl mb-3 block"></i>
                Error loading sale details. Please refresh.
            </div>
        `;
    }
}

// ============================================================
// RENDER SALE DETAILS
// ============================================================
function renderSaleDetails() {
    if (!saleData) return;

    loadingState.classList.add('hidden');
    saleContent.classList.remove('hidden');

    const displayId = saleData.saleId || 'SALE-' + saleData.id.slice(0, 8).toUpperCase();
    saleId.textContent = 'Sale #' + displayId;
    saleTitle.textContent = 'View sale #' + displayId;
    saleDateTime.textContent = formatDateTime(saleData.createdAt);

    const status = getStatusData(saleData.status);
    statusBadge.className = 'px-2 md:px-3 py-1 rounded-full text-xs md:text-sm font-semibold flex items-center gap-1.5 md:gap-2 ' + status.class;
    statusDot.className = 'w-1.5 h-1.5 md:w-2 md:h-2 rounded-full ' + status.dot;
    statusText.textContent = status.label;

    const payment = getPaymentData(saleData.paymentMethod);
    paymentBadge.className = 'inline-flex items-center gap-1.5 md:gap-2 px-2 md:px-3 py-0.5 md:py-1 rounded-md text-xs md:text-sm font-medium ' + payment.class;
    const paymentIcon = paymentBadge.querySelector('i');
    if (paymentIcon) {
        paymentIcon.className = payment.icon;
    }
    paymentMethod.textContent = payment.label;

    cashierName.textContent = saleData.userEmail || 'Unknown';
    customerEmail.textContent = saleData.userEmail || 'Walk-in Customer';

    const items = saleData.items || [];
    if (items.length > 0) {
        orderItems.innerHTML = items.map(function(item) {
            return `<div class="grid grid-cols-12 gap-2 md:gap-4 items-center border-b border-gray-100 pb-2 md:pb-3">
                <div class="col-span-5 md:col-span-6 flex items-center gap-2 md:gap-3 min-w-0">
                    <div class="w-6 h-6 md:w-8 md:h-8 rounded-full bg-gray-100 flex items-center justify-center text-burgundy shrink-0">
                        <i class="fa-solid fa-utensils text-[8px] md:text-xs"></i>
                    </div>
                    <span class="font-medium text-gray-900 text-[10px] md:text-sm truncate">${item.name || 'Item'}</span>
                </div>
                <div class="col-span-2 text-center text-gray-900 font-medium text-[10px] md:text-sm">${item.quantity || 1}</div>
                <div class="col-span-2 text-right text-gray-900 text-[10px] md:text-sm">${formatCurrency(item.price)}</div>
                <div class="col-span-3 text-right text-gray-900 font-medium text-[10px] md:text-sm">${formatCurrency((item.price || 0) * (item.quantity || 1))}</div>
            </div>`;
        }).join('');
    } else {
        orderItems.innerHTML = '<div class="text-center text-gray-500 py-4 text-sm">No items in this sale</div>';
    }

    const subtotal = saleData.subtotal || 0;
    const discount = saleData.discount || 0;
    const total = saleData.totalAmount || 0;
    const received = saleData.amountReceived || 0;
    const change = saleData.change || 0;

    subtotalAmount.textContent = formatCurrency(subtotal);
    discountAmount.textContent = formatCurrency(discount);
    totalAmount.textContent = formatCurrency(total);
    receivedAmount.textContent = formatCurrency(received);
    changeAmount.textContent = formatCurrency(change);

    renderReceipt();
}

// ============================================================
// RENDER RECEIPT
// ============================================================
function renderReceipt() {
    if (!saleData) return;

    const items = saleData.items || [];
    const displayId = saleData.saleId || 'SALE-' + saleData.id.slice(0, 8).toUpperCase();
    const status = getStatusData(saleData.status);
    const payment = getPaymentData(saleData.paymentMethod);
    const dateTime = formatDateTime(saleData.createdAt);
    const subtotal = saleData.subtotal || 0;
    const discount = saleData.discount || 0;
    const total = saleData.totalAmount || 0;
    const received = saleData.amountReceived || 0;
    const change = saleData.change || 0;

    receiptContent.innerHTML = `
        <div class="text-center mb-4 md:mb-6">
            <div class="text-lg md:text-xl font-bold text-burgundy mb-0.5 md:mb-1">YUM YARD</div>
            <p class="text-[8px] md:text-xs text-gray-600">Abura, Science Taxi Rank Exit</p>
            <p class="text-[8px] md:text-xs text-gray-600 mt-0.5 md:mt-1"><i class="fa-solid fa-phone"></i> 0544603124</p>
            <div class="flex justify-center gap-2 md:gap-3 mt-1 md:mt-2 text-gray-500 text-[8px] md:text-xs">
                <i class="fa-brands fa-facebook"></i>
                <i class="fa-brands fa-instagram"></i>
                <i class="fa-brands fa-twitter"></i>
                <span>@yumyardeats</span>
            </div>
        </div>
        <hr class="border-dashed border-gray-300 mb-3 md:mb-4"/>
        <div class="grid grid-cols-2 gap-1 md:gap-2 text-[8px] md:text-xs mb-3 md:mb-4">
            <div>
                <p><span class="text-gray-500">Receipt #:</span> ${displayId}</p>
                <p><span class="text-gray-500">Cashier:</span> ${saleData.userEmail || 'Unknown'}</p>
            </div>
            <div class="text-right">
                <p>${dateTime.split(',')[0]}</p>
                <p>${dateTime.split(',')[1] || ''}</p>
            </div>
        </div>
        <hr class="border-dashed border-gray-300 mb-3 md:mb-4"/>
        <div class="mb-3 md:mb-4">
            <div class="grid grid-cols-12 gap-1 md:gap-2 text-[8px] md:text-xs font-bold border-b border-gray-200 pb-1 md:pb-2 mb-1 md:mb-2">
                <div class="col-span-6">Item</div>
                <div class="col-span-2 text-center">Qty</div>
                <div class="col-span-2 text-right">Price</div>
                <div class="col-span-2 text-right">Total</div>
            </div>
            <div class="space-y-1 md:space-y-2 text-[8px] md:text-xs">
                ${items.map(function(item) {
                    return `<div class="grid grid-cols-12 gap-1 md:gap-2">
                        <div class="col-span-6 truncate">${item.name || 'Item'}</div>
                        <div class="col-span-2 text-center">${item.quantity || 1}</div>
                        <div class="col-span-2 text-right">${(item.price || 0).toFixed(2)}</div>
                        <div class="col-span-2 text-right">${((item.price || 0) * (item.quantity || 1)).toFixed(2)}</div>
                    </div>`;
                }).join('')}
            </div>
        </div>
        <hr class="border-dashed border-gray-300 mb-3 md:mb-4"/>
        <div class="space-y-0.5 md:space-y-1 text-[8px] md:text-xs mb-4 md:mb-6">
            <div class="flex justify-between">
                <span class="text-gray-600">Subtotal</span>
                <span>${formatCurrency(subtotal)}</span>
            </div>
            <div class="flex justify-between">
                <span class="text-gray-600">Discount</span>
                <span>${formatCurrency(discount)}</span>
            </div>
            <div class="flex justify-between font-bold text-[10px] md:text-sm text-burgundy py-1 md:py-2">
                <span>Total</span>
                <span>${formatCurrency(total)}</span>
            </div>
            <div class="flex justify-between">
                <span class="text-gray-600">Amount Received</span>
                <span>${formatCurrency(received)}</span>
            </div>
            <div class="flex justify-between font-bold text-green-700 bg-green-50 p-1 md:p-2 rounded mt-1 md:mt-2 border border-green-100 text-[8px] md:text-xs">
                <span>Change</span>
                <span>${formatCurrency(change)}</span>
            </div>
        </div>
        <div class="text-center text-burgundy font-serif italic text-[10px] md:text-sm mb-0.5 md:mb-1">
            "Thank you for choosing Yum Yard!"
        </div>
        <div class="text-center text-[8px] md:text-xs text-gray-500 pb-2 md:pb-4">
            We appreciate your support.
        </div>
        <div class="text-center text-[8px] md:text-xs text-gray-400 border-t border-dashed border-gray-200 pt-2 mt-2">
            ${status.label} • ${payment.label}
        </div>
    `;
}

// ============================================================
// PRINT RECEIPT
// ============================================================
window.printReceipt = function() {
    const receipt = document.getElementById('receiptContent');
    const printWindow = window.open('', '_blank', 'width=400,height=600');
    if (printWindow) {
        const styleContent = document.querySelector('style').innerHTML;
        const title = 'Receipt - ' + (saleData?.saleId || 'Sale');
        const html = `<html><head><title>${title}</title>
            <style>body { font-family: monospace; padding: 20px; max-width: 400px; margin: 0 auto; }
            ${styleContent}</style></head><body>
            ${receipt.outerHTML}
            <script>window.onload = function() { window.print(); setTimeout(function() { window.close(); }, 1000); }</script>
            </body></html>`;
        printWindow.document.write(html);
        printWindow.document.close();
    } else {
        showToast('Please allow popups to print', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
};

// ============================================================
// DOWNLOAD RECEIPT
// ============================================================
window.downloadReceipt = function() {
    const receipt = document.getElementById('receiptContent');
    const displayId = saleData?.saleId || 'sale';
    const style = document.querySelector('style').innerHTML;
    const html = `<html>
        <head><title>Receipt - ${displayId}</title><style>${style}</style></head>
        <body>${receipt.outerHTML}</body>
    </html>`;

    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'receipt-' + displayId + '.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Receipt downloaded successfully!');
};

// ============================================================
// EXPAND RECEIPT
// ============================================================
window.expandReceipt = function() {
    const receiptSection = document.querySelector('.receipt-section');
    const receiptContentEl = document.getElementById('receiptContent');

    if (receiptSection) {
        receiptSection.classList.toggle('xl:col-span-1');
        receiptSection.classList.toggle('xl:col-span-3');
        if (receiptSection.classList.contains('xl:col-span-3')) {
            receiptContentEl.style.maxWidth = '100%';
            showToast('Receipt expanded', 'fa-regular fa-expand', 'text-blue-400');
        } else {
            receiptContentEl.style.maxWidth = 'sm';
            showToast('Receipt collapsed', 'fa-regular fa-compress', 'text-blue-400');
        }
    }
};

// ============================================================
// LOAD USER PROFILE
// ============================================================
async function loadUserProfile(uid) {
    try {
        const userDoc = await getDoc(doc(db, 'users', uid));
        if (userDoc.exists()) {
            const data = userDoc.data();
            const displayName = data.displayName || data.username || 'User';
            const userName = document.getElementById('userName');
            const userRole = document.getElementById('userRole');
            const userAvatar = document.getElementById('userAvatar');
            if (userName) userName.textContent = displayName;
            if (userRole) userRole.textContent = data.role || 'Staff';
            if (userAvatar) {
                userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=7a111a&color=fff`;
            }
            // Update dropdown
            const dropdownUserName = document.getElementById('dropdownUserName');
            const dropdownUserEmail = document.getElementById('dropdownUserEmail');
            if (dropdownUserName) dropdownUserName.textContent = displayName;
            if (dropdownUserEmail) dropdownUserEmail.textContent = data.email || '';
            return data.role;
        } else {
            // Fallback to admins
            const adminDoc = await getDoc(doc(db, 'admins', uid));
            if (adminDoc.exists()) {
                const data = adminDoc.data();
                const displayName = data.displayName || data.username || 'User';
                const userName = document.getElementById('userName');
                const userRole = document.getElementById('userRole');
                const userAvatar = document.getElementById('userAvatar');
                if (userName) userName.textContent = displayName;
                if (userRole) userRole.textContent = data.role || 'Staff';
                if (userAvatar) {
                    userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=7a111a&color=fff`;
                }
                const dropdownUserName = document.getElementById('dropdownUserName');
                const dropdownUserEmail = document.getElementById('dropdownUserEmail');
                if (dropdownUserName) dropdownUserName.textContent = displayName;
                if (dropdownUserEmail) dropdownUserEmail.textContent = data.email || '';
                return 'admin';
            }
        }
        return 'staff';
    } catch (error) {
        console.error('Error loading user profile:', error);
        return 'staff';
    }
}

// ============================================================
// EXPOSE LOGOUT
// ============================================================
window.handleLogout = async function() {
    try {
        await signOut(auth);
        window.location.href = 'index.html';
    } catch (error) {
        console.error('Logout error:', error);
        showToast('Error logging out', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
};

// ============================================================
// INIT SALE DETAILS
// ============================================================
export function initSaleDetails() {
    setupDropdowns();

    // Logout buttons
    document.getElementById('logoutBtn')?.addEventListener('click', function() {
        if (confirm('Are you sure you want to logout?')) window.handleLogout();
    });
    document.getElementById('logoutDropdownBtn')?.addEventListener('click', function() {
        if (confirm('Are you sure you want to logout?')) window.handleLogout();
    });

    // 🔥 Initialize auto-logout (staff and admin both use this page)
    initAutoLogout();

    // Auth listener
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            console.log('✅ Sale Details: User authenticated:', user.email);
            await loadUserProfile(user.uid);

            const urlParams = new URLSearchParams(window.location.search);
            const saleId = urlParams.get('id');

            if (saleId) {
                loadSaleDetails(saleId);
            } else {
                loadingState.innerHTML = `
                    <div class="text-center text-red-500 py-8">
                        <i class="fa-regular fa-circle-exclamation text-3xl mb-3 block"></i>
                        No sale ID provided. Please go back to sales.
                    </div>
                `;
            }
        } else {
            console.log('⚠️ Sale Details: Not authenticated, redirecting to login...');
            window.location.href = 'index.html';
        }
    });

    console.log('✅ Sale Details module loaded');
}