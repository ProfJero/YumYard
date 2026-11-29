// js/reports.js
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
    orderBy
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// ============================================================
// STATE
// ============================================================
let salesData = [];
let expensesData = [];
let menuItems = [];
let stockItems = []; // <-- NEW: stock items with cost
let currentPeriod = 'today';
let salesChartInstance = null;

// ============================================================
// DOM REFERENCES
// ============================================================
const totalSalesEl = document.getElementById('totalSales');
const totalOrdersEl = document.getElementById('totalOrders');
const productCostsEl = document.getElementById('productCosts');
const totalExpensesEl = document.getElementById('totalExpenses');
const estimatedProfitEl = document.getElementById('estimatedProfit');
const salesChangeEl = document.getElementById('salesChange');
const ordersChangeEl = document.getElementById('ordersChange');
const costsChangeEl = document.getElementById('costsChange');
const expensesChangeEl = document.getElementById('expensesChange');
const profitChangeEl = document.getElementById('profitChange');
const chartTotalSales = document.getElementById('chartTotalSales');
const chartAvgSales = document.getElementById('chartAvgSales');
const bestSellingItems = document.getElementById('bestSellingItems');
const totalItemsSold = document.getElementById('totalItemsSold');
const paymentDonut = document.getElementById('paymentDonut');
const paymentLegend = document.getElementById('paymentLegend');
const paymentTotal = document.getElementById('paymentTotal');
const profitRevenue = document.getElementById('profitRevenue');
const profitCosts = document.getElementById('profitCosts');
const profitExpenses = document.getElementById('profitExpenses');
const profitNet = document.getElementById('profitNet');
const profitMargin = document.getElementById('profitMargin');
const profitBar = document.getElementById('profitBar');
const profitMarginLabel = document.getElementById('profitMarginLabel');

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

function getDateRange(period) {
    const now = new Date();
    const start = new Date(now);
    const end = new Date(now);
    switch(period) {
        case 'today':
            start.setHours(0,0,0,0);
            end.setHours(23,59,59,999);
            break;
        case 'week':
            start.setDate(now.getDate() - 7);
            break;
        case 'month':
            start.setMonth(now.getMonth() - 1);
            break;
        case 'custom':
        default:
            start.setDate(now.getDate() - 7);
    }
    return { start: start.toISOString(), end: end.toISOString() };
}

function getPreviousDateRange(range) {
    const start = new Date(range.start);
    const end = new Date(range.end);
    const diff = end - start;
    const prevStart = new Date(start);
    prevStart.setDate(prevStart.getDate() - (diff / (1000*60*60*24)));
    const prevEnd = new Date(end);
    prevEnd.setDate(prevEnd.getDate() - (diff / (1000*60*60*24)));
    return { start: prevStart.toISOString(), end: prevEnd.toISOString() };
}

// ============================================================
// LOAD DATA
// ============================================================
function loadData() {
    // Load sales
    const salesQuery = query(collection(db, 'sales'), orderBy('createdAt', 'desc'));
    onSnapshot(salesQuery, (snapshot) => {
        salesData = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            salesData.push({
                id: doc.id,
                ...data,
                createdAt: data.createdAt?.toDate?.() || new Date(data.createdAt) || new Date(),
                date: data.date || new Date().toISOString().split('T')[0],
                totalAmount: data.totalAmount || 0,
                items: data.items || [],
                paymentMethod: data.paymentMethod || 'cash',
                status: data.status || 'completed'
            });
        });
        updateAll();
    }, (error) => {
        console.error('Error loading sales:', error);
    });

    // Load expenses
    const expensesQuery = query(collection(db, 'expenses'), orderBy('date', 'desc'));
    onSnapshot(expensesQuery, (snapshot) => {
        expensesData = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            expensesData.push({
                id: doc.id,
                ...data,
                amount: data.amount || 0,
                category: data.category || 'other',
                date: data.date || new Date().toISOString().split('T')[0]
            });
        });
        updateAll();
    }, (error) => {
        console.error('Error loading expenses:', error);
    });

    // Load menu items (for best sellers and item names)
    const menuQuery = query(collection(db, 'menu'));
    onSnapshot(menuQuery, (snapshot) => {
        menuItems = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            menuItems.push({
                id: doc.id,
                ...data,
                price: data.price || 0,
                name: data.name || 'Unnamed'
            });
        });
        updateAll();
    }, (error) => {
        console.error('Error loading menu:', error);
    });

    // NEW: Load stock items (with cost)
    const stockQuery = query(collection(db, 'stock'));
    onSnapshot(stockQuery, (snapshot) => {
        stockItems = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            stockItems.push({
                id: doc.id,
                ...data,
                cost: data.cost || 0,
                name: data.name || 'Unknown Stock'
            });
        });
        updateAll(); // re-calculate product costs with latest stock costs
    }, (error) => {
        console.error('Error loading stock items:', error);
    });
}

// ============================================================
// UPDATE ALL
// ============================================================
function updateAll() {
    const period = currentPeriod;
    const range = getDateRange(period);
    const startDate = new Date(range.start);
    const endDate = new Date(range.end);

    // Filter sales by date range
    const periodSales = salesData.filter(s => {
        const d = s.createdAt || new Date(s.date);
        return d >= startDate && d <= endDate;
    });

    // Filter expenses by date range
    const periodExpenses = expensesData.filter(e => {
        const d = new Date(e.date);
        return d >= startDate && d <= endDate;
    });

    // Compute metrics
    const totalSales = periodSales.reduce((sum, s) => sum + s.totalAmount, 0);
    const totalOrders = periodSales.length;

    // --- Accurate product cost from inventory ---
    let productCost = 0;
    periodSales.forEach(sale => {
        (sale.items || []).forEach(item => {
            const recipe = item.recipe || [];
            let itemUnitCost = 0;
            if (recipe.length > 0) {
                // Compute cost from recipe
                recipe.forEach(recipeItem => {
                    const stock = stockItems.find(s => s.id === recipeItem.stockId);
                    if (stock && stock.cost > 0) {
                        itemUnitCost += stock.cost * (recipeItem.quantity || 0);
                    }
                });
                // If cost is still zero (e.g., no stock found), fallback to 60% of sale price
                if (itemUnitCost === 0) {
                    itemUnitCost = (item.price || 0) * 0.6;
                }
            } else {
                // No recipe, fallback to 60% of sale price
                itemUnitCost = (item.price || 0) * 0.6;
            }
            // Multiply by quantity of this item in the sale
            productCost += itemUnitCost * (item.quantity || 1);
        });
    });

    const totalExpenses = periodExpenses.reduce((sum, e) => sum + e.amount, 0);
    const profit = totalSales - productCost - totalExpenses;

    // Update KPI cards
    totalSalesEl.textContent = formatCurrency(totalSales);
    totalOrdersEl.textContent = totalOrders;
    productCostsEl.textContent = formatCurrency(productCost);
    totalExpensesEl.textContent = formatCurrency(totalExpenses);
    estimatedProfitEl.textContent = formatCurrency(profit);

    // Calculate changes vs previous period (simplified: compare to previous equal-length range)
    const prevRange = getPreviousDateRange(range);
    const prevStart = new Date(prevRange.start);
    const prevEnd = new Date(prevRange.end);
    const prevSales = salesData.filter(s => {
        const d = s.createdAt || new Date(s.date);
        return d >= prevStart && d <= prevEnd;
    });
    const prevTotalSales = prevSales.reduce((sum, s) => sum + s.totalAmount, 0);
    const prevOrders = prevSales.length;
    // prev product cost using same logic (for comparison)
    let prevProductCost = 0;
    prevSales.forEach(sale => {
        (sale.items || []).forEach(item => {
            const recipe = item.recipe || [];
            let itemUnitCost = 0;
            if (recipe.length > 0) {
                recipe.forEach(recipeItem => {
                    const stock = stockItems.find(s => s.id === recipeItem.stockId);
                    if (stock && stock.cost > 0) {
                        itemUnitCost += stock.cost * (recipeItem.quantity || 0);
                    }
                });
                if (itemUnitCost === 0) {
                    itemUnitCost = (item.price || 0) * 0.6;
                }
            } else {
                itemUnitCost = (item.price || 0) * 0.6;
            }
            prevProductCost += itemUnitCost * (item.quantity || 1);
        });
    });
    const prevExpenses = expensesData.filter(e => {
        const d = new Date(e.date);
        return d >= prevStart && d <= prevEnd;
    }).reduce((sum, e) => sum + e.amount, 0);
    const prevProfit = prevTotalSales - prevProductCost - prevExpenses;

    // Update change labels
    const pctChange = (current, previous) => {
        if (previous === 0) return { pct: 0, direction: 'up' };
        const pct = ((current - previous) / Math.abs(previous)) * 100;
        return { pct: Math.abs(pct), direction: pct >= 0 ? 'up' : 'down' };
    };
    const salesChange = pctChange(totalSales, prevTotalSales);
    salesChangeEl.innerHTML = `<i class="fa-solid fa-arrow-${salesChange.direction === 'up' ? 'up' : 'down'} text-[10px]"></i> ${salesChange.pct.toFixed(1)}%`;
    const ordersChange = pctChange(totalOrders, prevOrders);
    ordersChangeEl.innerHTML = `<i class="fa-solid fa-arrow-${ordersChange.direction === 'up' ? 'up' : 'down'} text-[10px]"></i> ${ordersChange.pct.toFixed(1)}%`;
    const costsChange = pctChange(productCost, prevProductCost);
    costsChangeEl.innerHTML = `<i class="fa-solid fa-arrow-${costsChange.direction === 'up' ? 'up' : 'down'} text-[10px]"></i> ${costsChange.pct.toFixed(1)}%`;
    const expensesChange = pctChange(totalExpenses, prevExpenses);
    expensesChangeEl.innerHTML = `<i class="fa-solid fa-arrow-${expensesChange.direction === 'up' ? 'up' : 'down'} text-[10px]"></i> ${expensesChange.pct.toFixed(1)}%`;
    const profitChange = pctChange(profit, prevProfit);
    profitChangeEl.innerHTML = `<i class="fa-solid fa-arrow-${profitChange.direction === 'up' ? 'up' : 'down'} text-[10px]"></i> ${profitChange.pct.toFixed(1)}%`;

    // Update chart
    updateChart(periodSales);

    // Update best-selling items
    updateBestSellers(periodSales);

    // Update payment methods
    updatePaymentMethods(periodSales);

    // Update profit overview
    updateProfitOverview(totalSales, productCost, totalExpenses, profit);
}

// ============================================================
// UPDATE CHART
// ============================================================
function updateChart(periodSales) {
    const ctx = document.getElementById('salesChart').getContext('2d');
    if (salesChartInstance) {
        salesChartInstance.destroy();
    }

    // Group sales by date
    const salesByDate = {};
    periodSales.forEach(sale => {
        const date = sale.date || sale.createdAt?.toISOString().split('T')[0] || new Date().toISOString().split('T')[0];
        if (!salesByDate[date]) salesByDate[date] = 0;
        salesByDate[date] += sale.totalAmount || 0;
    });

    const sortedDates = Object.keys(salesByDate).sort();
    const labels = sortedDates.map(d => {
        const date = new Date(d);
        return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    });
    const data = sortedDates.map(d => salesByDate[d]);

    const total = data.reduce((a, b) => a + b, 0);
    const avg = data.length > 0 ? total / data.length : 0;
    chartTotalSales.textContent = formatCurrency(total);
    chartAvgSales.textContent = formatCurrency(avg);

    salesChartInstance = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels.length ? labels : ['No Data'],
            datasets: [{
                label: 'Sales',
                data: labels.length ? data : [0],
                borderColor: '#FACC15',
                backgroundColor: 'rgba(250, 204, 21, 0.1)',
                fill: true,
                tension: 0.4,
                pointBackgroundColor: '#FACC15',
                pointRadius: 3,
                pointHoverRadius: 6
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: {
                        callback: function(value) {
                            return 'GH₵' + value;
                        }
                    }
                }
            }
        }
    });
}

// ============================================================
// UPDATE BEST SELLERS
// ============================================================
function updateBestSellers(periodSales) {
    const itemCounts = {};
    periodSales.forEach(sale => {
        (sale.items || []).forEach(item => {
            const name = item.name || 'Unknown';
            if (!itemCounts[name]) itemCounts[name] = 0;
            itemCounts[name] += item.quantity || 1;
        });
    });

    const sorted = Object.entries(itemCounts).sort((a, b) => b[1] - a[1]);
    const limit = parseInt(document.getElementById('topItemsLimit').value) || 5;
    const top = sorted.slice(0, limit);
    const total = sorted.reduce((sum, [, qty]) => sum + qty, 0);
    totalItemsSold.textContent = total;

    if (top.length === 0) {
        bestSellingItems.innerHTML = `<div class="text-center text-gray-500 py-4 text-sm">No sales data</div>`;
        return;
    }

    const maxQty = top[0]?.[1] || 1;
    bestSellingItems.innerHTML = top.map(([name, qty]) => {
        const pct = Math.max((qty / maxQty) * 100, 10);
        return `
            <div class="flex items-center gap-3">
                <div class="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-burgundy shrink-0">
                    <i class="fa-solid fa-utensils text-sm"></i>
                </div>
                <div class="flex-1">
                    <div class="flex justify-between mb-1">
                        <span class="text-sm font-medium text-gray-800 truncate">${name}</span>
                        <span class="text-sm font-bold text-gray-900">${qty}</span>
                    </div>
                    <div class="w-full bg-gray-100 rounded-full h-1.5">
                        <div class="bg-yum-yellow h-1.5 rounded-full" style="width: ${pct}%"></div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

// ============================================================
// UPDATE PAYMENT METHODS
// ============================================================
function updatePaymentMethods(periodSales) {
    const methods = {};
    periodSales.forEach(sale => {
        const method = sale.paymentMethod || 'cash';
        if (!methods[method]) methods[method] = 0;
        methods[method] += sale.totalAmount || 0;
    });

    const total = Object.values(methods).reduce((a, b) => a + b, 0);
    paymentTotal.textContent = formatCurrency(total);

    if (Object.keys(methods).length === 0) {
        paymentDonut.style.background = '#e5e7eb';
        paymentLegend.innerHTML = `<div class="text-center text-gray-500 text-sm">No data</div>`;
        return;
    }

    const colors = ['#FACC15', '#A855F7', '#22C55E', '#EF4444', '#3B82F6'];
    let segments = [];
    let cumulative = 0;
    const entries = Object.entries(methods);
    entries.forEach(([method, amount], i) => {
        const pct = (amount / total) * 100;
        const start = cumulative;
        const end = cumulative + pct;
        segments.push(`${colors[i % colors.length]} ${start}deg ${end}deg`);
        cumulative = end;
    });
    const gradient = `conic-gradient(${segments.join(', ')})`;
    paymentDonut.style.background = gradient;

    const legendHtml = entries.map(([method, amount], i) => {
        const pct = ((amount / total) * 100).toFixed(1);
        const label = method.charAt(0).toUpperCase() + method.slice(1);
        return `
            <div class="flex items-center justify-between text-sm">
                <div class="flex items-center gap-2">
                    <div class="w-3 h-3 rounded" style="background-color: ${colors[i % colors.length]}"></div>
                    <span class="text-gray-600">${label}</span>
                </div>
                <div class="flex gap-2">
                    <span class="font-medium text-gray-900">${formatCurrency(amount)}</span>
                    <span class="text-gray-400 w-10 text-right">(${pct}%)</span>
                </div>
            </div>
        `;
    }).join('');
    paymentLegend.innerHTML = legendHtml;
}

// ============================================================
// UPDATE PROFIT OVERVIEW
// ============================================================
function updateProfitOverview(revenue, costs, expenses, profit) {
    profitRevenue.textContent = formatCurrency(revenue);
    profitCosts.textContent = formatCurrency(costs);
    profitExpenses.textContent = formatCurrency(expenses);
    profitNet.textContent = formatCurrency(profit);

    const margin = revenue > 0 ? (profit / revenue) * 100 : 0;
    profitMargin.textContent = margin.toFixed(1) + '%';
    profitBar.style.width = Math.min(margin, 100) + '%';
    profitMarginLabel.textContent = `${margin.toFixed(1)}% vs previous`;
}

// ============================================================
// EXPORT REPORT
// ============================================================
window.exportReport = function() {
    showToast('Export functionality coming soon', 'fa-regular fa-circle-info', 'text-blue-400');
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
                userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=6B0F1A&color=fff`;
            }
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
                    userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=6B0F1A&color=fff`;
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
// INIT REPORTS
// ============================================================
export function initReports() {
    setupDropdowns();

    // Filter buttons
    document.querySelectorAll('.filter-btn').forEach(btn => {
        btn.addEventListener('click', function() {
            document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
            this.classList.add('active');
            currentPeriod = this.dataset.period;
            updateAll();
        });
    });

    // Chart period dropdown
    document.getElementById('chartPeriod').addEventListener('change', function() {
        // For demo, just reload chart with same data
        updateAll();
    });

    // Top items limit dropdown
    document.getElementById('topItemsLimit').addEventListener('change', function() {
        updateAll();
    });

    // Logout buttons
    document.getElementById('logoutBtn')?.addEventListener('click', function() {
        if (confirm('Are you sure you want to logout?')) window.handleLogout();
    });
    document.getElementById('logoutDropdownBtn')?.addEventListener('click', function() {
        if (confirm('Are you sure you want to logout?')) window.handleLogout();
    });

    // Auth listener
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            console.log('✅ Reports: User authenticated:', user.email);
            await loadUserProfile(user.uid);
            loadData();
        } else {
            console.log('⚠️ Reports: Not authenticated, redirecting to login...');
            window.location.href = 'index.html';
        }
    });

    console.log('✅ Reports module loaded');
}