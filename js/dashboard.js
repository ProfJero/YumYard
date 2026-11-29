// js/dashboard.js
import { auth, db } from './firebase-config.js';
import { 
  onAuthStateChanged, 
  signOut 
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { 
  collection, 
  query, 
  where, 
  getDocs, 
  orderBy, 
  limit, 
  onSnapshot, 
  doc, 
  getDoc 
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { performLogout } from './auto-logout.js';

// ============================================================
// STATE
// ============================================================
let stockItems = [];
let salesChart = null;
let currentPeriod = 'week';
let currentUserRole = 'staff';
let currentUserUid = null;
let currentUserDisplayName = 'User';

// ============================================================
// DOM REFERENCES
// ============================================================
const todaySalesEl = document.getElementById('todaySales');
const todayOrdersEl = document.getElementById('todayOrders');
const todayRevenueEl = document.getElementById('todayRevenue');
const todayExpensesEl = document.getElementById('todayExpenses');
const recentSalesList = document.getElementById('recentSalesList');
const lowStockList = document.getElementById('lowStockList');
const currentDateEl = document.getElementById('currentDate');
const totalSalesPeriodEl = document.getElementById('totalSalesPeriod');
const avgSalesPeriodEl = document.getElementById('avgSalesPeriod');
const bestDayPeriodEl = document.getElementById('bestDayPeriod');
const notificationList = document.getElementById('notificationList');
const userNameEl = document.getElementById('userName');
const userDisplayNameEl = document.getElementById('userDisplayName');
const userRoleEl = document.getElementById('userRole');
const userAvatarEl = document.getElementById('userAvatar');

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
// HELPERS
// ============================================================
function getToday() {
  return new Date().toISOString().split('T')[0];
}

function getDateRange(period) {
  const now = new Date();
  const start = new Date(now);
  const end = new Date(now);
  switch(period) {
    case 'week':  start.setDate(now.getDate() - 7); break;
    case 'month': start.setMonth(now.getMonth() - 1); break;
    case 'year':  start.setFullYear(now.getFullYear() - 1); break;
    default:      start.setDate(now.getDate() - 7);
  }
  return { start: start.toISOString().split('T')[0], end: end.toISOString().split('T')[0] };
}

function formatCurrency(amount) {
  return `GH₵${parseFloat(amount || 0).toFixed(2)}`;
}

function formatDate(dateString) {
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatTime(value) {
  // Firestore Timestamps (from serverTimestamp()) need .toDate(); strings/numbers go through Date.
  const date = value && typeof value.toDate === 'function' ? value.toDate()
    : value && typeof value.seconds === 'number' ? new Date(value.seconds * 1000)
    : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const time = date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${time}`;
}

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

// ============================================================
// LOAD STOCK ITEMS
// ============================================================
function loadStockItems() {
  const stockQuery = query(collection(db, 'stock'));
  onSnapshot(stockQuery, (snapshot) => {
    stockItems = [];
    snapshot.forEach(doc => {
      const data = doc.data();
      stockItems.push({
        id: doc.id,
        cost: data.cost || 0,
        name: data.name || 'Unknown'
      });
    });
    loadTodayStats();
  }, (error) => {
    console.error('Error loading stock items:', error);
  });
}

// ============================================================
// TODAY'S STATS (Role-Based)
// ============================================================
async function loadTodayStats() {
  const today = getToday();
  const isAdmin = currentUserRole === 'admin';

  try {
    // --- BUILD SALES QUERY BASED ON ROLE ---
    let salesQuery;
    if (isAdmin) {
      salesQuery = query(collection(db, 'sales'), where('date', '==', today));
    } else {
      salesQuery = query(
        collection(db, 'sales'), 
        where('date', '==', today),
        where('userId', '==', currentUserUid)
      );
    }

    const salesSnapshot = await getDocs(salesQuery);
    let totalSales = 0;
    let totalOrders = 0;
    let totalProductCost = 0;

    for (const doc of salesSnapshot.docs) {
      const data = doc.data();
      totalSales += data.totalAmount || 0;
      totalOrders += 1;

      const items = data.items || [];
      let saleCost = 0;
      items.forEach(item => {
        const recipe = item.recipe || [];
        if (recipe.length > 0) {
          recipe.forEach(recipeItem => {
            const stock = stockItems.find(s => s.id === recipeItem.stockId);
            if (stock && stock.cost) {
              saleCost += stock.cost * (recipeItem.quantity || 0);
            }
          });
        } else {
          saleCost += (item.price || 0) * 0.6 * (item.quantity || 1);
        }
      });
      totalProductCost += saleCost;
    }

    // --- EXPENSES: Admin only ---
    let totalExpenses = 0;
    if (isAdmin) {
      const expensesQuery = query(collection(db, 'expenses'), where('date', '==', today));
      const expensesSnapshot = await getDocs(expensesQuery);
      expensesSnapshot.forEach(doc => {
        totalExpenses += doc.data().amount || 0;
      });
    }

    // --- UPDATE STAT CARDS ---
    if (todaySalesEl) todaySalesEl.textContent = formatCurrency(totalSales);
    if (todayOrdersEl) todayOrdersEl.textContent = totalOrders;
    if (todayRevenueEl) todayRevenueEl.textContent = formatCurrency(totalSales);

    // --- EXPENSES CARD: Hide for staff, show for admin (using safe DOM traversal) ---
    const expensesCard = document.getElementById('todayExpenses')?.closest('.stat-card');
    if (expensesCard) {
      if (isAdmin) {
        expensesCard.style.display = '';
        if (todayExpensesEl) todayExpensesEl.textContent = formatCurrency(totalExpenses);
      } else {
        expensesCard.style.display = 'none';
      }
    }

    console.log(`📊 Stats loaded (${isAdmin ? 'Admin' : 'Staff'} view)`);

  } catch (error) {
    console.error('Error loading today stats:', error);
  }
}

// ============================================================
// RECENT SALES (Role-Based)
// ============================================================
function loadRecentSales() {
  const isAdmin = currentUserRole === 'admin';

  let q;
  if (isAdmin) {
    q = query(collection(db, 'sales'), orderBy('createdAt', 'desc'), limit(10));
  } else {
    q = query(
      collection(db, 'sales'),
      where('userId', '==', currentUserUid),
      orderBy('createdAt', 'desc'),
      limit(10)
    );
  }

  onSnapshot(q, (snapshot) => {
    if (snapshot.empty) {
      if (recentSalesList) {
        recentSalesList.innerHTML = `
          <div class="text-center text-gray-500 py-6 sm:py-8">
            <i class="fa-regular fa-circle-check text-2xl sm:text-3xl mb-2 block"></i>
            <span class="text-xs sm:text-sm">${isAdmin ? 'No recent sales found' : 'You have no recent sales'}</span>
          </div>`;
      }
      return;
    }

    let html = '<div class="space-y-2">';
    snapshot.forEach(doc => {
      const data = doc.data();
      const items = data.items || [];
      const firstItem = items[0] || { name: 'Sale Item' };
      
      let staffInfo = '';
      if (isAdmin && data.staffName) {
        staffInfo = `<span class="text-[8px] sm:text-[10px] text-gray-400 ml-1">(${data.staffName})</span>`;
      }

      html += `
        <div class="flex items-center justify-between p-2 sm:p-3 hover:bg-gray-50 rounded-lg transition">
          <div class="flex items-center gap-2 sm:gap-3 min-w-0">
            <div class="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-gray-100 flex items-center justify-center text-burgundy shrink-0">
              <i class="fa-solid fa-utensils text-[10px] sm:text-sm"></i>
            </div>
            <div class="min-w-0">
              <p class="font-medium text-[10px] sm:text-sm truncate">
                ${firstItem.name || 'Sale Item'}
                ${staffInfo}
              </p>
              <p class="text-[8px] sm:text-xs text-gray-500">${data.totalItems || items.length || 1} items</p>
            </div>
          </div>
          <div class="text-right flex-shrink-0 ml-1 sm:ml-2">
            <p class="font-bold text-[10px] sm:text-sm">${formatCurrency(data.totalAmount || 0)}</p>
            <p class="text-[8px] sm:text-xs text-gray-500">${data.createdAt ? formatTime(data.createdAt) : 'N/A'}</p>
          </div>
        </div>`;
    });
    html += '</div>';
    if (recentSalesList) recentSalesList.innerHTML = html;
  }, (error) => {
    console.error('Error loading recent sales:', error);
    if (recentSalesList) {
      recentSalesList.innerHTML = `
        <div class="text-center text-red-500 py-6 sm:py-8">
          <i class="fa-regular fa-circle-exclamation text-xl sm:text-2xl mb-2 block"></i>
          <span class="text-xs sm:text-sm">Error loading sales</span>
        </div>`;
    }
  });
}

// ============================================================
// CHART FUNCTIONS (Role-Based)
// ============================================================
async function loadChartData(period = 'week') {
  const range = getDateRange(period);
  const isAdmin = currentUserRole === 'admin';

  try {
    let q;
    if (isAdmin) {
      q = query(
        collection(db, 'sales'),
        where('date', '>=', range.start),
        where('date', '<=', range.end),
        orderBy('date', 'asc')
      );
    } else {
      q = query(
        collection(db, 'sales'),
        where('date', '>=', range.start),
        where('date', '<=', range.end),
        where('userId', '==', currentUserUid),
        orderBy('date', 'asc')
      );
    }

    const snapshot = await getDocs(q);
    const salesByDate = {};
    let totalSales = 0, maxSale = 0, bestDay = '';
    
    snapshot.forEach(doc => {
      const data = doc.data();
      const date = data.date;
      const amount = data.totalAmount || 0;
      salesByDate[date] = (salesByDate[date] || 0) + amount;
      totalSales += amount;
      if (salesByDate[date] > maxSale) {
        maxSale = salesByDate[date];
        bestDay = date;
      }
    });

    const labels = [];
    const values = [];
    let currentDate = new Date(range.start);
    while (currentDate <= new Date(range.end)) {
      const dateStr = currentDate.toISOString().split('T')[0];
      labels.push(dateStr);
      values.push(salesByDate[dateStr] || 0);
      currentDate.setDate(currentDate.getDate() + 1);
    }

    if (totalSalesPeriodEl) totalSalesPeriodEl.textContent = formatCurrency(totalSales);
    const avg = values.length > 0 ? totalSales / values.length : 0;
    if (avgSalesPeriodEl) avgSalesPeriodEl.textContent = formatCurrency(avg);
    if (bestDayPeriodEl) {
      bestDayPeriodEl.textContent = bestDay ? formatDate(bestDay) + ' (' + formatCurrency(maxSale) + ')' : '-';
    }

    updateChart(labels, values);

    const chartTitle = document.querySelector('.chart-title');
    if (chartTitle) {
      chartTitle.textContent = isAdmin ? 'Sales Overview' : 'My Sales Overview';
    }

  } catch (error) {
    console.error('Error loading chart data:', error);
  }
}

function updateChart(labels, data) {
  const ctx = document.getElementById('salesChart');
  if (!ctx) {
    console.warn('Chart canvas not found');
    return;
  }
  const context = ctx.getContext('2d');
  if (salesChart) salesChart.destroy();
  
  salesChart = new Chart(context, {
    type: 'line',
    data: {
      labels: labels.map(d => formatDate(d)),
      datasets: [{
        label: currentUserRole === 'admin' ? 'Sales' : 'My Sales',
        data: data,
        borderColor: '#7a111a',
        backgroundColor: 'rgba(122, 17, 26, 0.1)',
        fill: true,
        tension: 0.4,
        pointBackgroundColor: '#7a111a',
        pointRadius: 3,
        pointHoverRadius: 6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: {
          beginAtZero: true,
          ticks: { callback: value => 'GH₵' + value }
        }
      }
    }
  });
}

function setupPeriodButtons() {
  document.querySelectorAll('.period-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      document.querySelectorAll('.period-btn').forEach(b => {
        b.classList.remove('bg-yum-yellow', 'text-black');
        b.classList.add('bg-gray-100', 'text-gray-600');
      });
      this.classList.add('bg-yum-yellow', 'text-black');
      this.classList.remove('bg-gray-100', 'text-gray-600');
      currentPeriod = this.dataset.period;
      loadChartData(currentPeriod);
    });
  });
}

// ============================================================
// LOW STOCK (Admin Only) - FIXED SELECTOR
// ============================================================
function loadLowStock() {
  const isAdmin = currentUserRole === 'admin';

  // Find the low stock container
  const lowStockContainer = document.getElementById('lowStockList');
  if (!lowStockContainer) return;

  // Find the parent card that contains the low stock section.
  // We'll look for the closest div with classes that match the card style.
  // If you add an ID like "lowStockCard" to the wrapper in HTML, this is easier.
  const lowStockCard = lowStockContainer.closest('.bg-white.border.rounded-2xl') ||
                       lowStockContainer.closest('.bg-white.border.rounded-xl') ||
                       lowStockContainer.closest('.bg-white');

  // If staff, hide the entire card
  if (!isAdmin) {
    if (lowStockCard) {
      lowStockCard.style.display = 'none';
    } else {
      // Fallback: hide the container itself
      lowStockContainer.style.display = 'none';
    }
    return; // Do not load stock data for staff
  }

  // Admin: ensure card is visible
  if (lowStockCard) {
    lowStockCard.style.display = '';
  } else {
    lowStockContainer.style.display = '';
  }

  // Admin: load low stock data
  const q = query(collection(db, 'stock'), where('quantity', '<=', 10), orderBy('quantity', 'asc'));
  onSnapshot(q, (snapshot) => {
    if (snapshot.empty) {
      lowStockList.innerHTML = `
        <div class="text-center text-green-500 py-6 sm:py-8">
          <i class="fa-regular fa-circle-check text-2xl sm:text-3xl mb-2 block"></i>
          <span class="text-xs sm:text-sm">All items are well stocked!</span>
        </div>`;
      return;
    }
    let html = '<div class="space-y-2 sm:space-y-3">';
    snapshot.forEach(doc => {
      const data = doc.data();
      const quantity = data.quantity || 0;
      const isVeryLow = quantity <= 3;
      const statusColor = isVeryLow ? 'text-red-600' : 'text-orange-500';
      const statusText = isVeryLow ? 'Very Low' : 'Low';
      const barColor = isVeryLow ? 'bg-red-600' : 'bg-orange-500';
      const barWidth = isVeryLow ? Math.max((quantity / 10) * 100, 10) : (quantity / 10) * 100;
      html += `
        <div class="flex items-center gap-2 sm:gap-3">
          <div class="w-6 h-6 sm:w-8 sm:h-8 rounded bg-gray-100 flex items-center justify-center text-burgundy shrink-0">
            <i class="fa-solid fa-box text-[8px] sm:text-xs"></i>
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex justify-between items-center">
              <span class="font-medium text-[10px] sm:text-sm truncate">${data.name || 'Unnamed Item'}</span>
              <span class="text-[10px] sm:text-sm font-medium ${statusColor}">${quantity} ${data.unit || 'units'}</span>
            </div>
            <div class="w-full h-1 bg-gray-200 rounded-full overflow-hidden mt-0.5 sm:mt-1">
              <div class="h-full ${barColor}" style="width: ${Math.min(barWidth, 100)}%"></div>
            </div>
            <span class="text-[8px] sm:text-xs ${statusColor} font-medium">${statusText}</span>
          </div>
        </div>`;
    });
    html += '</div>';
    lowStockList.innerHTML = html;
  }, (error) => {
    console.error('Error loading stock:', error);
    lowStockList.innerHTML = `
      <div class="text-center text-red-500 py-6 sm:py-8">
        <i class="fa-regular fa-circle-exclamation text-xl sm:text-2xl mb-2 block"></i>
        <span class="text-xs sm:text-sm">Error loading stock data</span>
      </div>`;
  });
}

// ============================================================
// NOTIFICATIONS
// ============================================================
function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"'`]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
}

let notifOrders = [], notifServices = [], notifStarted = false;

function renderNotifications() {
  if (!notificationList) return;
  const items = [
    ...notifOrders.map((o) => ({ at: o.createdAt, html: `<a href="online-orders.html" class="notification-item block"><p class="text-xs sm:text-sm font-semibold"><i class="fa-solid fa-mobile-screen-button text-burgundy mr-1"></i>New online order ${escapeHtml(o.orderCode)}</p><p class="text-[10px] sm:text-xs text-gray-500">${escapeHtml(o.customerName)} · GH₵${(Number(o.totalAmount) || 0).toFixed(2)} · ${o.fulfillment === 'delivery' ? 'Delivery' : 'Pickup'}</p></a>` })),
    ...notifServices.map((r) => ({ at: r.createdAt, html: `<a href="online-orders.html?tab=services" class="notification-item block"><p class="text-xs sm:text-sm font-semibold"><i class="fa-regular fa-calendar-check text-burgundy mr-1"></i>Booking request ${escapeHtml(r.requestCode)}</p><p class="text-[10px] sm:text-xs text-gray-500">${escapeHtml(r.name)} · ${escapeHtml(r.date)} ${escapeHtml(r.time || '')}</p></a>` })),
  ].sort((a, b) => ((b.at?.toMillis?.() || 0) - (a.at?.toMillis?.() || 0)));
  const badge = document.querySelector('#notificationToggle span');
  if (badge) { badge.textContent = items.length > 99 ? '99+' : String(items.length); badge.style.display = items.length ? '' : 'none'; }
  notificationList.innerHTML = items.length ? items.slice(0, 20).map((i) => i.html).join('') : `
      <div class="text-center text-gray-500 py-4 text-sm">
        <i class="fa-regular fa-bell-slash text-xl block mb-2"></i>
        No new orders or bookings
      </div>`;
}

function loadNotifications() {
  renderNotifications();
  if (notifStarted) return;
  notifStarted = true;
  onSnapshot(query(collection(db, 'onlineOrders'), where('status', '==', 'pending'), limit(50)), (snap) => {
    notifOrders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderNotifications();
  }, (err) => console.warn('Online order notifications unavailable:', err.message));
  onSnapshot(query(collection(db, 'serviceRequests'), where('status', '==', 'new'), limit(50)), (snap) => {
    notifServices = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderNotifications();
  }, (err) => console.warn('Booking notifications unavailable:', err.message));
}

// ============================================================
// LOAD USER PROFILE
// ============================================================
async function loadUserProfile(uid) {
  try {
    const userDoc = await getDoc(doc(db, 'users', uid));
    if (userDoc.exists()) {
      const data = userDoc.data();
      currentUserRole = data.role || 'staff';
      currentUserDisplayName = data.displayName || data.username || 'User';
      currentUserUid = uid;

      if (userNameEl) userNameEl.textContent = currentUserDisplayName;
      if (userDisplayNameEl) userDisplayNameEl.textContent = currentUserDisplayName;
      if (userRoleEl) userRoleEl.textContent = currentUserRole === 'admin' ? 'Admin' : 'Staff';
      if (userAvatarEl) {
        userAvatarEl.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(currentUserDisplayName)}&background=7a111a&color=fff`;
      }

      const greetingEl = document.querySelector('.greeting-text');
      if (greetingEl) {
        greetingEl.innerHTML = `
          <span class="truncate">${getGreeting()}, <span id="userName" class="font-bold">${currentUserDisplayName}</span></span>
          <span class="text-base sm:text-xl md:text-2xl flex-shrink-0">👋</span>
        `;
      }

      return currentUserRole;
    } else {
      // Check admins collection
      const adminDoc = await getDoc(doc(db, 'admins', uid));
      if (adminDoc.exists()) {
        const data = adminDoc.data();
        currentUserRole = 'admin';
        currentUserDisplayName = data.displayName || data.username || 'Admin';
        currentUserUid = uid;
        
        if (userNameEl) userNameEl.textContent = currentUserDisplayName;
        if (userDisplayNameEl) userDisplayNameEl.textContent = currentUserDisplayName;
        if (userRoleEl) userRoleEl.textContent = 'Admin';
        if (userAvatarEl) {
          userAvatarEl.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(currentUserDisplayName)}&background=7a111a&color=fff`;
        }
        
        const greetingEl = document.querySelector('.greeting-text');
        if (greetingEl) {
          greetingEl.innerHTML = `
            <span class="truncate">${getGreeting()}, <span id="userName" class="font-bold">${currentUserDisplayName}</span></span>
            <span class="text-base sm:text-xl md:text-2xl flex-shrink-0">👋</span>
          `;
        }
        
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
// LOGOUT
// ============================================================
window.handleLogout = performLogout;

document.addEventListener('DOMContentLoaded', () => {
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', function(e) {
      e.preventDefault();
      if (confirm('Are you sure you want to logout?')) {
        performLogout();
      }
    });
  }
});

// ============================================================
// AUTH STATE OBSERVER
// ============================================================
onAuthStateChanged(auth, async (user) => {
  if (user) {
    console.log('✅ User authenticated:', user.email);
    
    await loadUserProfile(user.uid);
    
    const now = new Date();
    if (currentDateEl) {
      currentDateEl.textContent = `Today is ${now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`;
    }
    
    loadStockItems();
    loadRecentSales();
    loadLowStock();
    loadChartData('week');
    setupPeriodButtons();
    loadNotifications();
    
    setTimeout(() => {
      showToast(`Welcome back ${currentUserDisplayName}!`);
    }, 500);
    
    console.log(`👤 Logged in as: ${currentUserRole.toUpperCase()} (${currentUserDisplayName})`);
    
  } else {
    console.log('⚠️ Not authenticated, redirecting to login...');
    window.location.href = 'index.html';
  }
});

console.log('✅ Dashboard logic loaded (Role-Based)');