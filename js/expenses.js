// js/expenses.js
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
    addDoc,
    deleteDoc,
    orderBy,
    where,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// ============================================================
// STATE
// ============================================================
let allExpenses = [];
let filteredExpenses = [];
let currentPage = 1;
const itemsPerPage = 10;

// ============================================================
// DOM REFERENCES
// ============================================================
const tableBody = document.getElementById('expensesTableBody');
const paginationInfo = document.getElementById('paginationInfo');
const pageNumbers = document.getElementById('pageNumbers');
const prevPageBtn = document.getElementById('prevPage');
const nextPageBtn = document.getElementById('nextPage');
const dateFilter = document.getElementById('dateFilter');
const categoryFilter = document.getElementById('categoryFilter');
const expenseSearch = document.getElementById('expenseSearch');
const todayExpensesEl = document.getElementById('todayExpenses');
const weekExpensesEl = document.getElementById('weekExpenses');
const monthExpensesEl = document.getElementById('monthExpenses');
const totalExpensesEl = document.getElementById('totalExpenses');

// Add expense form
const expenseName = document.getElementById('expenseName');
const expenseCategory = document.getElementById('expenseCategory');
const expenseAmount = document.getElementById('expenseAmount');
const expenseDate = document.getElementById('expenseDate');
const expenseDescription = document.getElementById('expenseDescription');
const saveExpenseBtn = document.getElementById('saveExpenseBtn');
const addExpenseBtn = document.getElementById('addExpenseBtn');
const panelOverlay = document.getElementById('panelOverlay');

// Inventory toggle & fields
const addToInventoryToggle = document.getElementById('addToInventoryToggle');
const inventoryFields = document.getElementById('inventoryFields');
const stockQuantity = document.getElementById('stockQuantity');
const stockUnit = document.getElementById('stockUnit');
const stockMinThreshold = document.getElementById('stockMinThreshold');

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
// PANEL TOGGLE
// ============================================================
function togglePanel() {
    const panel = document.getElementById('addExpensePanel');
    const overlay = document.getElementById('panelOverlay');
    if (!panel) return;
    panel.classList.toggle('open');
    if (overlay) overlay.classList.toggle('show');
    document.body.style.overflow = panel.classList.contains('open') ? 'hidden' : '';
}

// Expose globally
window.togglePanel = togglePanel;

// ============================================================
// HELPERS
// ============================================================
function formatCurrency(amount) {
    return `GH₵${parseFloat(amount || 0).toFixed(2)}`;
}

function formatDate(timestamp) {
    if (!timestamp) return 'N/A';
    try {
        const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
        return date.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' }) +
               ', ' + date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    } catch {
        return 'N/A';
    }
}

function getCategoryBadge(category) {
    const map = {
        'ingredients': 'badge-ingredients',
        'gas': 'badge-gas',
        'packaging': 'badge-packaging',
        'other': 'badge-other'
    };
    return map[category] || 'badge-other';
}

// ============================================================
// TOGGLE INVENTORY FIELDS
// ============================================================
addToInventoryToggle.addEventListener('change', function() {
    if (this.checked) {
        inventoryFields.classList.add('visible');
    } else {
        inventoryFields.classList.remove('visible');
        // Optionally reset fields
        stockQuantity.value = '';
        stockUnit.value = 'pieces';
        stockMinThreshold.value = '5';
    }
});

// ============================================================
// LOAD EXPENSES
// ============================================================
function loadExpenses() {
    const q = query(collection(db, 'expenses'), orderBy('date', 'desc'));

    onSnapshot(q, (snapshot) => {
        allExpenses = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            allExpenses.push({
                id: doc.id,
                ...data,
                amount: data.amount || 0,
                category: data.category || 'other',
                date: data.date || null,
                description: data.description || '',
                name: data.name || 'Unnamed Expense'
            });
        });
        applyFilters();
        updateMetrics();
    }, (error) => {
        console.error('Error loading expenses:', error);
        tableBody.innerHTML = `
            <tr>
                <td colspan="6" class="text-center text-red-500 py-8">
                    <i class="fa-regular fa-circle-exclamation text-2xl mb-2 block"></i>
                    Error loading expenses. Please refresh.
                </td>
            </tr>
        `;
    });
}

// ============================================================
// APPLY FILTERS
// ============================================================
function applyFilters() {
    let filtered = [...allExpenses];
    const searchTerm = expenseSearch.value.toLowerCase().trim();
    const category = categoryFilter.value;
    const dateRange = dateFilter.value;

    if (searchTerm) {
        filtered = filtered.filter(exp =>
            exp.name.toLowerCase().includes(searchTerm) ||
            (exp.description && exp.description.toLowerCase().includes(searchTerm))
        );
    }
    if (category !== 'all') {
        filtered = filtered.filter(exp => exp.category === category);
    }

    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    const weekAgo = new Date(today);
    weekAgo.setDate(weekAgo.getDate() - 7);
    const weekAgoStr = weekAgo.toISOString().split('T')[0];
    const monthAgo = new Date(today);
    monthAgo.setMonth(monthAgo.getMonth() - 1);
    const monthAgoStr = monthAgo.toISOString().split('T')[0];

    if (dateRange === 'today') {
        filtered = filtered.filter(exp => exp.date === todayStr);
    } else if (dateRange === 'week') {
        filtered = filtered.filter(exp => exp.date >= weekAgoStr);
    } else if (dateRange === 'month') {
        filtered = filtered.filter(exp => exp.date >= monthAgoStr);
    }

    filteredExpenses = filtered;
    currentPage = 1;
    renderTable();
}

// ============================================================
// RENDER TABLE
// ============================================================
function renderTable() {
    const start = (currentPage - 1) * itemsPerPage;
    const end = start + itemsPerPage;
    const pageItems = filteredExpenses.slice(start, end);

    if (pageItems.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="6" class="text-center text-gray-500 py-8">
                    <i class="fa-regular fa-inbox text-3xl mb-2 block text-gray-300"></i>
                    No expenses found
                </td>
            </tr>
        `;
        updatePagination();
        return;
    }

    tableBody.innerHTML = pageItems.map(exp => {
        const badgeClass = getCategoryBadge(exp.category);
        return `
            <tr class="hover:bg-gray-50 transition-colors">
                <td class="px-4 py-3 whitespace-nowrap">
                    <div class="flex items-center">
                        <div class="flex-shrink-0 h-10 w-10 bg-gray-100 rounded-full flex items-center justify-center border border-gray-200">
                            <i class="fa-solid fa-receipt text-gray-500"></i>
                        </div>
                        <div class="ml-3">
                            <div class="text-sm font-medium text-gray-900">${exp.name}</div>
                        </div>
                    </div>
                </td>
                <td class="px-4 py-3 whitespace-nowrap">
                    <span class="px-2.5 py-1 inline-flex text-xs leading-5 font-semibold rounded-full ${badgeClass} capitalize">${exp.category}</span>
                </td>
                <td class="px-4 py-3 whitespace-nowrap text-sm text-gray-900 font-medium">${formatCurrency(exp.amount)}</td>
                <td class="px-4 py-3 whitespace-nowrap text-sm text-gray-500">${formatDate(exp.date)}</td>
                <td class="px-4 py-3 text-sm text-gray-500 truncate max-w-[200px] hidden md:table-cell">${exp.description || '—'}</td>
                <td class="px-4 py-3 whitespace-nowrap text-right text-sm font-medium">
                    <button onclick="window.deleteExpense('${exp.id}')" class="text-gray-400 hover:text-red-600 transition">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join('');

    updatePagination();
}

// ============================================================
// UPDATE PAGINATION
// ============================================================
function updatePagination() {
    const totalPages = Math.ceil(filteredExpenses.length / itemsPerPage);
    const start = (currentPage - 1) * itemsPerPage + 1;
    const end = Math.min(currentPage * itemsPerPage, filteredExpenses.length);

    paginationInfo.textContent = `Showing ${start} to ${end} of ${filteredExpenses.length} expenses`;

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
                    class="w-8 h-8 flex items-center justify-center rounded ${i === currentPage ? 'bg-yum-yellow text-black font-medium' : 'border border-gray-200 text-gray-700 hover:bg-gray-50'} text-sm">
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
    document.querySelector('.table-container').scrollIntoView({ behavior: 'smooth', block: 'start' });
};

prevPageBtn.addEventListener('click', () => {
    if (currentPage > 1) {
        currentPage--;
        renderTable();
    }
});

nextPageBtn.addEventListener('click', () => {
    const totalPages = Math.ceil(filteredExpenses.length / itemsPerPage);
    if (currentPage < totalPages) {
        currentPage++;
        renderTable();
    }
});

// ============================================================
// DELETE EXPENSE
// ============================================================
window.deleteExpense = async function(expenseId) {
    const expense = allExpenses.find(e => e.id === expenseId);
    if (!expense) return;
    if (!confirm(`Are you sure you want to delete "${expense.name}"?`)) return;
    try {
        await deleteDoc(doc(db, 'expenses', expenseId));
        showToast(`Deleted "${expense.name}"`);
    } catch (error) {
        console.error('Error deleting expense:', error);
        showToast('Error deleting expense', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
};

// ============================================================
// UPDATE METRICS
// ============================================================
function updateMetrics() {
    const today = new Date().toISOString().split('T')[0];
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    const weekAgoStr = weekAgo.toISOString().split('T')[0];
    const monthAgo = new Date();
    monthAgo.setMonth(monthAgo.getMonth() - 1);
    const monthAgoStr = monthAgo.toISOString().split('T')[0];

    const todayTotal = allExpenses.filter(e => e.date === today).reduce((sum, e) => sum + e.amount, 0);
    const weekTotal = allExpenses.filter(e => e.date >= weekAgoStr).reduce((sum, e) => sum + e.amount, 0);
    const monthTotal = allExpenses.filter(e => e.date >= monthAgoStr).reduce((sum, e) => sum + e.amount, 0);
    const total = allExpenses.reduce((sum, e) => sum + e.amount, 0);

    todayExpensesEl.textContent = formatCurrency(todayTotal);
    weekExpensesEl.textContent = formatCurrency(weekTotal);
    monthExpensesEl.textContent = formatCurrency(monthTotal);
    totalExpensesEl.textContent = formatCurrency(total);
}

// ============================================================
// SAVE EXPENSE (WITH INVENTORY OPTION)
// ============================================================
async function saveExpense() {
    const name = expenseName.value.trim();
    const category = expenseCategory.value;
    const amount = parseFloat(expenseAmount.value);
    const date = expenseDate.value;
    const description = expenseDescription.value.trim();

    if (!name) {
        showToast('Please enter an expense name', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    if (!amount || amount <= 0) {
        showToast('Please enter a valid amount', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    if (!date) {
        showToast('Please select a date', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }

    saveExpenseBtn.disabled = true;
    saveExpenseBtn.innerHTML = '<span class="loader-spinner loader-spinner-sm"></span> Saving...';

    try {
        // 1. Save the expense
        const expenseData = {
            name: name,
            category: category,
            amount: amount,
            date: date,
            description: description,
            createdAt: serverTimestamp()
        };
        await addDoc(collection(db, 'expenses'), expenseData);

        // 2. Check if "Add to Inventory" is checked
        if (addToInventoryToggle.checked) {
            const quantity = parseFloat(stockQuantity.value) || 0;
            const unit = stockUnit.value.trim() || 'pieces';
            const minStock = parseInt(stockMinThreshold.value) || 5;

            if (quantity <= 0) {
                showToast('Inventory quantity must be greater than 0', 'fa-regular fa-circle-exclamation', 'text-red-400');
                // We already saved the expense, but we should inform the user.
                // We'll still proceed but show a warning.
            }

            // Create inventory item
            const stockData = {
                name: name,
                category: category, // same category
                quantity: quantity,
                unit: unit,
                minStock: minStock,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            };
            await addDoc(collection(db, 'stock'), stockData);
            showToast(`Expense saved and "${name}" added to inventory!`);
        } else {
            showToast('Expense saved successfully!');
        }

        // Reset form
        expenseName.value = '';
        expenseAmount.value = '';
        expenseDate.value = new Date().toISOString().split('T')[0];
        expenseDescription.value = '';
        addToInventoryToggle.checked = false;
        inventoryFields.classList.remove('visible');
        stockQuantity.value = '';
        stockUnit.value = 'pieces';
        stockMinThreshold.value = '5';

        if (window.innerWidth < 1024) {
            togglePanel();
        }
    } catch (error) {
        console.error('Error saving expense:', error);
        showToast('Error saving expense', 'fa-regular fa-circle-exclamation', 'text-red-400');
    } finally {
        saveExpenseBtn.disabled = false;
        saveExpenseBtn.innerHTML = '<i class="fa-regular fa-floppy-disk mr-2"></i> Save Expense';
    }
}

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
                userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=7A0016&color=fff`;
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
                    userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=7A0016&color=fff`;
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
// INIT EXPENSES
// ============================================================
export function initExpenses() {
    setupDropdowns();

    // Set default date to today
    const today = new Date().toISOString().split('T')[0];
    expenseDate.value = today;

    // Event listeners
    expenseSearch.addEventListener('input', applyFilters);
    categoryFilter.addEventListener('change', applyFilters);
    dateFilter.addEventListener('change', applyFilters);
    saveExpenseBtn.addEventListener('click', saveExpense);
    addExpenseBtn.addEventListener('click', togglePanel);

    // Panel overlay click
    panelOverlay.addEventListener('click', togglePanel);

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
            console.log('✅ Expenses: User authenticated:', user.email);
            await loadUserProfile(user.uid);
            loadExpenses();
        } else {
            console.log('⚠️ Expenses: Not authenticated, redirecting to login...');
            window.location.href = 'index.html';
        }
    });

    console.log('✅ Expenses module loaded');
}