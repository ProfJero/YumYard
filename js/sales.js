// js/sales.js
import { auth, db } from './firebase-config.js';
import {
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {
    collection,
    query,
    onSnapshot,
    doc,
    getDoc,
    getDocs,
    orderBy,
    where
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { performLogout } from './auto-logout.js'; // 🔥 ADD THIS

// ============================================================
// STATE
// ============================================================
let allSales = [];
let filteredSales = [];
let currentPage = 1;
let itemsPerPage = 10;
let currentFilter = 'today';
let currentUser = null;
let userRole = 'staff';
let staffMap = {};
let staffList = [];
let usersLoaded = false;

// ============================================================
// DOM REFERENCES
// ============================================================
const salesTableBody = document.getElementById('salesTableBody');
const paginationInfo = document.getElementById('paginationInfo');
const pageNumbers = document.getElementById('pageNumbers');
const prevPageBtn = document.getElementById('prevPage');
const nextPageBtn = document.getElementById('nextPage');
const searchSales = document.getElementById('searchSales');
const dateFilter = document.getElementById('dateFilter');
const todaySalesEl = document.getElementById('todaySales');
const totalSalesEl = document.getElementById('totalSales');
const avgSaleEl = document.getElementById('avgSale');
const totalRevenueEl = document.getElementById('totalRevenue');
const staffFilter = document.getElementById('staffFilter');
const rowsPerPage = document.getElementById('rowsPerPage');
const exportBtn = document.getElementById('exportBtn');
const staffPerformance = document.getElementById('staffPerformance');
const staffPerformanceList = document.getElementById('staffPerformanceList');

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
// FORMAT HELPERS
// ============================================================
function formatCurrency(amount) {
    return `GH₵${parseFloat(amount || 0).toFixed(2)}`;
}

function formatDate(dateString) {
    if (!dateString) return 'N/A';
    try {
        const date = new Date(dateString);
        return date.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch {
        return dateString;
    }
}

function formatTime(dateString) {
    if (!dateString) return 'N/A';
    try {
        const date = new Date(dateString);
        return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    } catch {
        return dateString;
    }
}

function formatDateTime(timestamp) {
    if (!timestamp) return 'N/A';
    try {
        const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
        return `${formatDate(date.toISOString())}, ${formatTime(date.toISOString())}`;
    } catch {
        return 'N/A';
    }
}

function getStatusBadge(status) {
    const statusMap = {
        'completed': 'badge-completed',
        'cancelled': 'badge-cancelled',
        'pending': 'badge-pending'
    };
    const colorMap = {
        'completed': 'bg-green-500',
        'cancelled': 'bg-red-600',
        'pending': 'bg-yellow-500'
    };
    return { 
        class: statusMap[status] || 'badge-completed',
        dot: colorMap[status] || 'bg-green-500',
        label: status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Completed'
    };
}

function getPaymentBadge(method) {
    const methodMap = {
        'cash': 'badge-cash',
        'mobile': 'badge-momo',
        'momo': 'badge-momo',
        'mobile money': 'badge-momo',
        'card': 'badge-card',
        'other': 'badge-card'
    };
    const iconMap = {
        'cash': 'fa-solid fa-money-bill-wave',
        'mobile': 'fa-solid fa-mobile-screen-button',
        'momo': 'fa-solid fa-mobile-screen-button',
        'mobile money': 'fa-solid fa-mobile-screen-button',
        'card': 'fa-regular fa-credit-card',
        'other': 'fa-regular fa-credit-card'
    };
    const label = method ? method.charAt(0).toUpperCase() + method.slice(1) : 'Cash';
    return {
        class: methodMap[method?.toLowerCase()] || 'badge-cash',
        icon: iconMap[method?.toLowerCase()] || 'fa-solid fa-money-bill-wave',
        label: label
    };
}

// ============================================================
// LOAD USERS (only for admin, from users collection)
// ============================================================
async function loadUsers() {
    if (userRole !== 'admin') {
        console.log('ℹ️ Skipping user load – not admin');
        return;
    }
    try {
        const usersSnap = await getDocs(collection(db, 'users'));
        usersSnap.forEach(doc => {
            const data = doc.data();
            const displayName = data.displayName || data.username || data.email || 'Unknown';
            staffMap[doc.id] = displayName;
        });
        staffList = Object.keys(staffMap).map(uid => ({ uid, name: staffMap[uid] }));
        staffList.sort((a, b) => a.name.localeCompare(b.name));
        populateStaffFilter();
        usersLoaded = true;
        renderTable();
        updateStaffPerformance();
    } catch (error) {
        console.warn('Could not load users (permission denied). Staff names will not be available.', error.message);
        staffMap = {};
        staffList = [];
        renderTable();
    }
}

function populateStaffFilter() {
    if (!staffFilter) return;
    staffFilter.innerHTML = '<option value="">All Staff</option>';
    staffList.forEach(staff => {
        const opt = document.createElement('option');
        opt.value = staff.uid;
        opt.textContent = staff.name;
        staffFilter.appendChild(opt);
    });
}

// ============================================================
// LOAD SALES (with role-based filtering)
// ============================================================
function loadSales() {
    const q = query(collection(db, 'sales'), orderBy('createdAt', 'desc'));
    
    onSnapshot(q, (snapshot) => {
        allSales = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            // Only add if user is admin OR the sale belongs to current user
            if (userRole === 'admin' || data.userId === currentUser?.uid) {
                allSales.push({
                    id: doc.id,
                    ...data,
                    saleId: data.saleId || `SALE-${String(doc.id).slice(0, 8).toUpperCase()}`
                });
            }
        });
        applyFilters();
        updateMetrics();
    }, (error) => {
        console.error('Error loading sales:', error);
        salesTableBody.innerHTML = `
            <tr>
                <td colspan="8" class="text-center text-red-500 py-8">
                    <i class="fa-regular fa-circle-exclamation text-2xl mb-2 block"></i>
                    Error loading sales. Please refresh.
                </td>
            </tr>
        `;
    });
}

// ============================================================
// APPLY FILTERS
// ============================================================
function applyFilters() {
    let filtered = [...allSales];
    const searchTerm = searchSales.value.toLowerCase().trim();
    const dateValue = dateFilter.value;
    const selectedStaff = staffFilter?.value || '';

    if (searchTerm) {
        filtered = filtered.filter(sale => 
            (sale.saleId || '').toLowerCase().includes(searchTerm) ||
            (sale.userEmail || '').toLowerCase().includes(searchTerm) ||
            (sale.items || []).some(item => 
                (item.name || '').toLowerCase().includes(searchTerm)
            )
        );
    }

    if (dateValue) {
        filtered = filtered.filter(sale => sale.date === dateValue);
    }

    if (selectedStaff && staffFilter && userRole === 'admin') {
        filtered = filtered.filter(sale => sale.userId === selectedStaff);
    }

    const today = new Date().toISOString().split('T')[0];
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    const weekAgoStr = weekAgo.toISOString().split('T')[0];
    const monthAgo = new Date();
    monthAgo.setMonth(monthAgo.getMonth() - 1);
    const monthAgoStr = monthAgo.toISOString().split('T')[0];

    switch(currentFilter) {
        case 'today':
            filtered = filtered.filter(sale => sale.date === today);
            break;
        case 'week':
            filtered = filtered.filter(sale => sale.date >= weekAgoStr);
            break;
        case 'month':
            filtered = filtered.filter(sale => sale.date >= monthAgoStr);
            break;
    }

    filteredSales = filtered;
    currentPage = 1;
    renderTable();
    updateStaffPerformance();
}

// ============================================================
// RENDER TABLE
// ============================================================
function renderTable() {
    const totalPages = Math.ceil(filteredSales.length / itemsPerPage);
    if (currentPage > totalPages) currentPage = totalPages || 1;

    const start = (currentPage - 1) * itemsPerPage;
    const end = itemsPerPage === 0 ? filteredSales.length : Math.min(start + itemsPerPage, filteredSales.length);
    const pageItems = filteredSales.slice(start, end);

    if (pageItems.length === 0) {
        salesTableBody.innerHTML = `
            <tr>
                <td colspan="8" class="text-center text-gray-500 py-8">
                    <i class="fa-regular fa-inbox text-3xl mb-2 block text-gray-300"></i>
                    No sales found
                </td>
            </tr>
        `;
        updatePagination();
        return;
    }

    const staffColVisible = userRole === 'admin';

    salesTableBody.innerHTML = pageItems.map(sale => {
        const status = getStatusBadge(sale.status);
        const payment = getPaymentBadge(sale.paymentMethod);
        const items = sale.items || [];
        const itemNames = items.map(item => item.name || 'Item').join(', ');
        let staffName = staffMap[sale.userId] || sale.userEmail || 'Unknown';
        if (!staffName || staffName === 'Unknown') {
            if (sale.userEmail) staffName = sale.userEmail;
        }
        
        return `
            <tr class="hover:bg-gray-50 transition-colors">
                <td class="px-3 sm:px-6 py-2 sm:py-4 font-medium text-gray-900 text-xs sm:text-sm">${sale.saleId || 'N/A'}</td>
                <td class="px-3 sm:px-6 py-2 sm:py-4 whitespace-nowrap text-[10px] sm:text-xs">${formatDateTime(sale.createdAt)}</td>
                <td class="px-3 sm:px-6 py-2 sm:py-4 text-gray-500 text-[10px] sm:text-xs hidden sm:table-cell max-w-[150px] truncate">${itemNames || 'N/A'}</td>
                <td class="px-3 sm:px-6 py-2 sm:py-4">
                    <span class="inline-flex items-center px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-md text-[10px] sm:text-xs font-medium ${payment.class}">
                        <i class="${payment.icon} mr-1 text-[8px] sm:text-xs"></i> ${payment.label}
                    </span>
                </td>
                <td class="px-3 sm:px-6 py-2 sm:py-4 font-medium text-gray-900 text-xs sm:text-sm">${formatCurrency(sale.totalAmount)}</td>
                <td class="px-3 sm:px-6 py-2 sm:py-4">
                    <div class="flex items-center">
                        <div class="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full ${status.dot} mr-1.5 sm:mr-2"></div>
                        <span class="text-[10px] sm:text-xs font-medium ${status.class}">${status.label}</span>
                    </div>
                </td>
                ${staffColVisible ? `<td class="px-3 sm:px-6 py-2 sm:py-4 text-xs sm:text-sm text-gray-600">${staffName}</td>` : ''}
                <td class="px-3 sm:px-6 py-2 sm:py-4 text-center">
                    <button onclick="window.viewSale('${sale.id}')" class="text-gray-400 hover:text-gray-600 transition">
                        <i class="fa-solid fa-ellipsis-vertical text-xs sm:text-sm"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join('');

    document.querySelectorAll('.staff-col').forEach(el => {
        el.style.display = staffColVisible ? '' : 'none';
    });

    updatePagination();
}

// ============================================================
// UPDATE PAGINATION
// ============================================================
function updatePagination() {
    const totalPages = itemsPerPage === 0 ? 1 : Math.ceil(filteredSales.length / itemsPerPage);
    const start = (currentPage - 1) * itemsPerPage + 1;
    const end = itemsPerPage === 0 ? filteredSales.length : Math.min(currentPage * itemsPerPage, filteredSales.length);

    paginationInfo.textContent = `Showing ${filteredSales.length ? start : 0} to ${end} of ${filteredSales.length} sales`;

    let pagesHtml = '';
    const maxPages = 5;
    let startPage = Math.max(1, currentPage - Math.floor(maxPages / 2));
    let endPage = Math.min(totalPages, startPage + maxPages - 1);
    
    if (endPage - startPage < maxPages - 1) {
        startPage = Math.max(1, endPage - maxPages + 1);
    }

    for (let i = startPage; i <= endPage; i++) {
        pagesHtml += `
            <button onclick="window.goToPage(${i})" 
                    class="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded ${i === currentPage ? 'bg-yum-yellow text-gray-900 font-medium' : 'border border-gray-200 text-gray-700 hover:bg-gray-50'} text-xs sm:text-sm">
                ${i}
            </button>
        `;
    }

    pageNumbers.innerHTML = pagesHtml;
    prevPageBtn.disabled = currentPage === 1;
    nextPageBtn.disabled = currentPage === totalPages || totalPages === 0;
}

// ============================================================
// PAGINATION CONTROLS
// ============================================================
window.goToPage = function(page) {
    currentPage = page;
    renderTable();
    document.getElementById('salesTableBody').scrollIntoView({ behavior: 'smooth', block: 'start' });
};

prevPageBtn.addEventListener('click', () => {
    if (currentPage > 1) {
        currentPage--;
        renderTable();
    }
});

nextPageBtn.addEventListener('click', () => {
    const totalPages = itemsPerPage === 0 ? 1 : Math.ceil(filteredSales.length / itemsPerPage);
    if (currentPage < totalPages) {
        currentPage++;
        renderTable();
    }
});

// ============================================================
// VIEW SALE DETAIL
// ============================================================
window.viewSale = function(saleId) {
    const sale = allSales.find(s => s.id === saleId);
    if (sale) {
        window.location.href = `sale-details.html?id=${saleId}`;
    } else {
        showToast('Sale not found', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
};

// ============================================================
// UPDATE METRICS (based on filtered sales)
// ============================================================
function updateMetrics() {
    const today = new Date().toISOString().split('T')[0];
    const todaySales = allSales.filter(s => s.date === today);
    const totalSales = allSales.length;
    const totalRevenue = allSales.reduce((sum, s) => sum + (s.totalAmount || 0), 0);
    const avgSale = totalSales > 0 ? totalRevenue / totalSales : 0;

    todaySalesEl.textContent = formatCurrency(todaySales.reduce((sum, s) => sum + (s.totalAmount || 0), 0));
    totalSalesEl.textContent = totalSales;
    avgSaleEl.textContent = formatCurrency(avgSale);
    totalRevenueEl.textContent = formatCurrency(totalRevenue);
}

// ============================================================
// STAFF PERFORMANCE SUMMARY (Admin Only)
// ============================================================
function updateStaffPerformance() {
    if (userRole !== 'admin') {
        if (staffPerformance) staffPerformance.style.display = 'none';
        return;
    }
    if (!staffPerformance) return;
    const stats = {};
    filteredSales.forEach(sale => {
        const uid = sale.userId || 'unknown';
        if (!stats[uid]) {
            stats[uid] = { totalSales: 0, totalAmount: 0, count: 0 };
        }
        stats[uid].count++;
        stats[uid].totalAmount += sale.totalAmount || 0;
    });
    const allStaff = Object.keys(stats);
    if (allStaff.length === 0) {
        staffPerformance.style.display = 'none';
        return;
    }
    staffPerformance.style.display = 'block';

    const sorted = allStaff
        .map(uid => ({
            uid,
            name: staffMap[uid] || uid,
            ...stats[uid],
            avg: stats[uid].count > 0 ? stats[uid].totalAmount / stats[uid].count : 0
        }))
        .sort((a, b) => b.totalAmount - a.totalAmount);

    const top = sorted.slice(0, 4);
    staffPerformanceList.innerHTML = top.map((staff, i) => `
        <div class="bg-gray-50 rounded-lg p-3 border border-gray-100">
            <div class="flex items-center justify-between">
                <span class="font-medium text-sm text-gray-700">${staff.name}</span>
                <span class="text-xs text-gray-500">#${i+1}</span>
            </div>
            <div class="mt-1 flex justify-between text-xs">
                <span class="text-gray-600">Sales: ${staff.count}</span>
                <span class="font-semibold text-burgundy">${formatCurrency(staff.totalAmount)}</span>
            </div>
            <div class="text-[10px] text-gray-400">Avg: ${formatCurrency(staff.avg)}</div>
        </div>
    `).join('');
}

// ============================================================
// EXPORT SALES
// ============================================================
function exportSales() {
    if (filteredSales.length === 0) {
        showToast('No sales to export', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }

    let csv = 'Sale ID,Date,Time,Items,Payment Method,Amount,Status,Staff\n';
    filteredSales.forEach(sale => {
        const items = (sale.items || []).map(item => item.name || 'Item').join('; ');
        const staffName = staffMap[sale.userId] || sale.userEmail || 'Unknown';
        const dateTime = formatDateTime(sale.createdAt);
        const [date, time] = dateTime.split(', ');
        csv += `${sale.saleId || 'N/A'},${date || 'N/A'},${time || 'N/A'},"${items}",${sale.paymentMethod || 'cash'},${sale.totalAmount || 0},${sale.status || 'completed'},${staffName}\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sales_export_${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Sales exported successfully!');
}

// ============================================================
// FILTER EVENT LISTENERS
// ============================================================
function setupFilters() {
    document.querySelectorAll('.filter-btn').forEach(btn => {
        btn.addEventListener('click', function() {
            document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
            this.classList.add('active');
            currentFilter = this.dataset.filter;
            applyFilters();
        });
    });

    searchSales.addEventListener('input', applyFilters);
    dateFilter.addEventListener('change', applyFilters);
    if (staffFilter) staffFilter.addEventListener('change', applyFilters);
    if (rowsPerPage) {
        rowsPerPage.addEventListener('change', function() {
            const val = parseInt(this.value);
            itemsPerPage = val === 0 ? Infinity : val;
            currentPage = 1;
            renderTable();
        });
    }
    if (exportBtn) exportBtn.addEventListener('click', exportSales);
}

// ============================================================
// LOAD USER PROFILE (and role)
// ============================================================
async function loadUserProfile(uid) {
    try {
        const userDoc = await getDoc(doc(db, 'users', uid));
        let data = null;
        if (userDoc.exists()) {
            data = userDoc.data();
        } else {
            const adminDoc = await getDoc(doc(db, 'admins', uid));
            if (adminDoc.exists()) data = adminDoc.data();
        }
        if (data) {
            const displayName = data.displayName || data.username || 'User';
            userRole = data.role || 'staff';
            document.body.setAttribute('data-role', userRole);
            const adminOnly = document.querySelectorAll('.admin-only');
            adminOnly.forEach(el => {
                el.style.display = userRole === 'admin' ? '' : 'none';
            });
            const userName = document.getElementById('userName');
            const userRoleEl = document.getElementById('userRole');
            const userAvatar = document.getElementById('userAvatar');
            if (userName) userName.textContent = displayName;
            if (userRoleEl) userRoleEl.textContent = userRole === 'admin' ? 'Admin' : 'Staff';
            if (userAvatar) {
                userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=7a111a&color=fff`;
            }
            const dropdownUserName = document.getElementById('dropdownUserName');
            const dropdownUserEmail = document.getElementById('dropdownUserEmail');
            if (dropdownUserName) dropdownUserName.textContent = displayName;
            if (dropdownUserEmail) dropdownUserEmail.textContent = data.email || '';
            return userRole;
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
// Use performLogout from auto-logout.js
// 🔥 No local handleLogout – we'll use the imported one.

// ============================================================
// INIT SALES
// ============================================================
export function initSales() {
    setupDropdowns();

    // 🔥 Set global logout handler
    window.handleLogout = performLogout;

    document.getElementById('logoutBtn')?.addEventListener('click', function() {
        if (confirm('Are you sure you want to logout?')) {
            performLogout();
        }
    });
    document.getElementById('logoutDropdownBtn')?.addEventListener('click', function() {
        if (confirm('Are you sure you want to logout?')) {
            performLogout();
        }
    });

    onAuthStateChanged(auth, async (user) => {
        if (user) {
            currentUser = user;
            console.log('✅ Sales: User authenticated:', user.email);
            const role = await loadUserProfile(user.uid);
            await loadUsers();
            loadSales();
            setupFilters();
        } else {
            console.log('⚠️ Sales: Not authenticated, redirecting to login...');
            window.location.href = 'index.html';
        }
    });

    console.log('✅ Sales module loaded');
}