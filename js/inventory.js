// js/inventory.js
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
    updateDoc,
    deleteDoc,
    serverTimestamp,
    orderBy
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// ============================================================
// STATE
// ============================================================
let allItems = [];
let filteredItems = [];
let currentPage = 1;
const itemsPerPage = 10;

// ============================================================
// DOM REFERENCES
// ============================================================
const tableBody = document.getElementById('inventoryTableBody');
const paginationInfo = document.getElementById('paginationInfo');
const pageNumbers = document.getElementById('pageNumbers');
const prevPageBtn = document.getElementById('prevPage');
const nextPageBtn = document.getElementById('nextPage');
const searchInput = document.getElementById('inventorySearch');
const categoryFilter = document.getElementById('categoryFilter');
const totalItemsEl = document.getElementById('totalItems');
const inStockCountEl = document.getElementById('inStockCount');
const lowStockCountEl = document.getElementById('lowStockCount');
const outOfStockCountEl = document.getElementById('outOfStockCount');

// Add Stock Modal
const addStockModal = document.getElementById('addStockModal');
const addStockForm = document.getElementById('addStockForm');
const addStockSubmit = document.getElementById('addStockSubmit');
const itemName = document.getElementById('itemName');
const itemCategory = document.getElementById('itemCategory');
const itemType = document.getElementById('itemType');
const itemMinPrice = document.getElementById('itemMinPrice');
const itemMaxPrice = document.getElementById('itemMaxPrice');
const tierFields = document.getElementById('tierFields');
const itemUnit = document.getElementById('itemUnit');
const itemQuantity = document.getElementById('itemQuantity');
const itemMinStock = document.getElementById('itemMinStock');

// Adjust Stock Modal
const adjustStockModal = document.getElementById('adjustStockModal');
const adjustStockForm = document.getElementById('adjustStockForm');
const adjustItem = document.getElementById('adjustItem');
const adjustQuantity = document.getElementById('adjustQuantity');
const adjustCurrentQty = document.getElementById('adjustCurrentQty');
const adjustNewQty = document.getElementById('adjustNewQty');
const adjustDecrease = document.getElementById('adjustDecrease');
const adjustIncrease = document.getElementById('adjustIncrease');
const adjustStockSubmit = document.getElementById('adjustStockSubmit');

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
// MODAL HELPERS
// ============================================================
function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.remove('active');
    document.body.style.overflow = '';
}

// Expose globally for inline onclick
window.openModal = openModal;
window.closeModal = closeModal;

// ============================================================
// HELPERS
// ============================================================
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

function getStatusBadge(quantity) {
    if (quantity === 0) {
        return { class: 'badge-out-of-stock', label: 'Out of Stock', dot: 'bg-red-500' };
    } else if (quantity <= 5) {
        return { class: 'badge-low-stock', label: 'Low Stock', dot: 'bg-orange-500' };
    } else {
        return { class: 'badge-in-stock', label: 'In Stock', dot: 'bg-green-500' };
    }
}

function getTypeBadge(type) {
    const map = {
        'ingredient': { label: 'Ingredient', color: 'bg-blue-100 text-blue-800' },
        'packaging': { label: '📦 Packaging', color: 'bg-purple-100 text-purple-800' },
        'other': { label: 'Other', color: 'bg-gray-100 text-gray-800' }
    };
    return map[type] || map['other'];
}

// ============================================================
// TOGGLE TIER FIELDS
// ============================================================
if (itemType) {
    itemType.addEventListener('change', function() {
        if (this.value === 'packaging') {
            tierFields.classList.add('visible');
        } else {
            tierFields.classList.remove('visible');
        }
    });
}

// ============================================================
// LOAD INVENTORY
// ============================================================
function loadInventory() {
    const q = query(collection(db, 'stock'), orderBy('name', 'asc'));

    onSnapshot(q, (snapshot) => {
        allItems = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            allItems.push({
                id: doc.id,
                ...data,
                quantity: data.quantity || 0,
                unit: data.unit || 'units',
                minStock: data.minStock || 0,
                category: data.category || 'other',
                type: data.type || 'ingredient',
                minPrice: data.minPrice || 0,
                maxPrice: data.maxPrice || null,
                updatedAt: data.updatedAt || null
            });
        });
        applyFilters();
        updateMetrics();
    }, (error) => {
        console.error('Error loading inventory:', error);
        if (tableBody) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="7" class="text-center text-red-500 py-8">
                        <i class="fa-regular fa-circle-exclamation text-2xl mb-2 block"></i>
                        Error loading inventory. Please refresh.
                    </td>
                </tr>
            `;
        }
    });
}

// ============================================================
// APPLY FILTERS
// ============================================================
function applyFilters() {
    let filtered = [...allItems];
    const searchTerm = searchInput?.value?.toLowerCase().trim() || '';
    const category = categoryFilter?.value || 'all';

    if (searchTerm) {
        filtered = filtered.filter(item =>
            item.name.toLowerCase().includes(searchTerm)
        );
    }
    if (category !== 'all') {
        filtered = filtered.filter(item => item.category === category);
    }

    filteredItems = filtered;
    currentPage = 1;
    renderTable();
}

// ============================================================
// RENDER TABLE
// ============================================================
function renderTable() {
    const start = (currentPage - 1) * itemsPerPage;
    const end = start + itemsPerPage;
    const pageItems = filteredItems.slice(start, end);

    if (!tableBody) return;

    if (pageItems.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="7" class="text-center text-gray-500 py-8">
                    <i class="fa-regular fa-inbox text-3xl mb-2 block text-gray-300"></i>
                    No items found
                </td>
            </tr>
        `;
        updatePagination();
        return;
    }

    tableBody.innerHTML = pageItems.map(item => {
        const status = getStatusBadge(item.quantity);
        const type = getTypeBadge(item.type);
        return `
            <tr class="hover:bg-gray-50 transition-colors">
                <td class="px-4 sm:px-6 py-3 whitespace-nowrap">
                    <div class="flex items-center">
                        <div class="flex-shrink-0 h-8 w-8 sm:h-10 sm:w-10">
                            <div class="h-8 w-8 sm:h-10 sm:w-10 rounded-full bg-gray-100 flex items-center justify-center text-burgundy">
                                <i class="fa-solid fa-box text-sm sm:text-base"></i>
                            </div>
                        </div>
                        <div class="ml-3">
                            <div class="text-sm font-medium text-gray-900">${item.name}</div>
                        </div>
                    </div>
                </td>
                <td class="px-4 sm:px-6 py-3 whitespace-nowrap text-center">
                    <span class="px-2 py-1 inline-flex text-xs leading-5 font-semibold rounded-full ${type.color}">${type.label}</span>
                </td>
                <td class="px-4 sm:px-6 py-3 whitespace-nowrap text-center text-gray-700">${item.quantity}</td>
                <td class="px-4 sm:px-6 py-3 whitespace-nowrap text-center text-gray-500">${item.unit}</td>
                <td class="px-4 sm:px-6 py-3 whitespace-nowrap text-center">
                    <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${status.class}">
                        <span class="w-1.5 h-1.5 rounded-full ${status.dot} mr-1.5"></span>
                        ${status.label}
                    </span>
                </td>
                <td class="px-4 sm:px-6 py-3 whitespace-nowrap text-sm text-gray-500">${formatDate(item.updatedAt)}</td>
                <td class="px-4 sm:px-6 py-3 whitespace-nowrap text-center text-gray-400">
                    <button onclick="window.deleteItem('${item.id}')" class="text-red-400 hover:text-red-600 mx-1" title="Delete">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                    <button onclick="window.viewItem('${item.id}')" class="text-gray-400 hover:text-gray-600 mx-1" title="View">
                        <i class="fa-solid fa-ellipsis-vertical"></i>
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
    if (!paginationInfo || !pageNumbers) return;

    const totalPages = Math.ceil(filteredItems.length / itemsPerPage);
    const start = (currentPage - 1) * itemsPerPage + 1;
    const end = Math.min(currentPage * itemsPerPage, filteredItems.length);

    paginationInfo.textContent = `Showing ${start} to ${end} of ${filteredItems.length} items`;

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
    if (prevPageBtn) prevPageBtn.disabled = currentPage === 1;
    if (nextPageBtn) nextPageBtn.disabled = currentPage === totalPages || totalPages === 0;
}

// ============================================================
// PAGINATION CONTROLS
// ============================================================
window.goToPage = function(page) {
    currentPage = page;
    renderTable();
    const container = document.querySelector('.table-container');
    if (container) container.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

if (prevPageBtn) {
    prevPageBtn.addEventListener('click', () => {
        if (currentPage > 1) {
            currentPage--;
            renderTable();
        }
    });
}

if (nextPageBtn) {
    nextPageBtn.addEventListener('click', () => {
        const totalPages = Math.ceil(filteredItems.length / itemsPerPage);
        if (currentPage < totalPages) {
            currentPage++;
            renderTable();
        }
    });
}

// ============================================================
// VIEW ITEM (placeholder)
// ============================================================
window.viewItem = function(itemId) {
    const item = allItems.find(i => i.id === itemId);
    if (item) {
        showToast(`Item: ${item.name} | Stock: ${item.quantity} ${item.unit}`, 'fa-regular fa-circle-info', 'text-blue-400');
    } else {
        showToast('Item not found', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
};

// ============================================================
// DELETE ITEM
// ============================================================
window.deleteItem = async function(itemId) {
    const item = allItems.find(i => i.id === itemId);
    if (!item) return;
    if (!confirm(`Are you sure you want to delete "${item.name}"? This cannot be undone.`)) return;
    try {
        await deleteDoc(doc(db, 'stock', itemId));
        showToast(`Deleted "${item.name}"`);
    } catch (error) {
        console.error('Error deleting item:', error);
        showToast('Error deleting item', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
};

// ============================================================
// ADD STOCK
// ============================================================
function setupAddStock() {
    const addBtn = document.getElementById('addStockBtn');
    if (!addBtn) return;

    addBtn.addEventListener('click', () => {
        addStockForm.reset();
        itemQuantity.value = 0;
        itemMinStock.value = 5;
        itemType.value = 'ingredient';
        tierFields.classList.remove('visible');
        openModal('addStockModal');
    });

    // Close modal on overlay click
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
        overlay.addEventListener('click', function(e) {
            if (e.target === this) {
                this.classList.remove('active');
                document.body.style.overflow = '';
            }
        });
    });

    addStockForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = itemName.value.trim();
        const category = itemCategory.value;
        const type = itemType.value;
        const unit = itemUnit.value.trim() || 'units';
        const quantity = parseInt(itemQuantity.value) || 0;
        const minStock = parseInt(itemMinStock.value) || 0;
        const minPrice = parseFloat(itemMinPrice.value) || 0;
        const maxPrice = itemMaxPrice.value ? parseFloat(itemMaxPrice.value) : null;

        if (!name) {
            showToast('Please enter an item name', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        if (type === 'packaging' && (minPrice < 0 || (maxPrice !== null && maxPrice < minPrice))) {
            showToast('Invalid price tier range', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }

        addStockSubmit.disabled = true;
        addStockSubmit.textContent = 'Saving...';

        try {
            const data = {
                name,
                category,
                type,
                unit,
                quantity,
                minStock,
                updatedAt: serverTimestamp()
            };
            if (type === 'packaging') {
                data.minPrice = minPrice;
                data.maxPrice = maxPrice;
            }
            await addDoc(collection(db, 'stock'), data);
            showToast(`Added "${name}" to inventory`);
            closeModal('addStockModal');
        } catch (error) {
            console.error('Error adding stock:', error);
            showToast('Error adding stock', 'fa-regular fa-circle-exclamation', 'text-red-400');
        } finally {
            addStockSubmit.disabled = false;
            addStockSubmit.textContent = 'Add Stock';
        }
    });
}

// ============================================================
// ADJUST STOCK
// ============================================================
function setupAdjustStock() {
    const adjustBtn = document.getElementById('adjustStockBtn');
    if (!adjustBtn) return;

    adjustBtn.addEventListener('click', () => {
        // Populate dropdown with current items
        const select = adjustItem;
        select.innerHTML = '<option value="">-- Choose an item --</option>';
        allItems.forEach(item => {
            const option = document.createElement('option');
            option.value = item.id;
            option.textContent = `${item.name} (${item.quantity} ${item.unit})`;
            select.appendChild(option);
        });
        adjustQuantity.value = 1;
        adjustCurrentQty.textContent = '0';
        adjustNewQty.textContent = '1';
        adjustStockForm.reset();
        openModal('adjustStockModal');
    });

    adjustItem.addEventListener('change', function() {
        const id = this.value;
        if (!id) {
            adjustCurrentQty.textContent = '0';
            adjustNewQty.textContent = adjustQuantity.value;
            return;
        }
        const item = allItems.find(i => i.id === id);
        if (item) {
            adjustCurrentQty.textContent = item.quantity;
            const adj = parseInt(adjustQuantity.value) || 0;
            adjustNewQty.textContent = item.quantity + adj;
        }
    });

    adjustQuantity.addEventListener('input', function() {
        const id = adjustItem.value;
        if (!id) return;
        const item = allItems.find(i => i.id === id);
        if (item) {
            const adj = parseInt(this.value) || 0;
            adjustNewQty.textContent = item.quantity + adj;
        }
    });

    adjustDecrease.addEventListener('click', () => {
        let val = parseInt(adjustQuantity.value) || 1;
        if (val > 1) val--;
        adjustQuantity.value = val;
        adjustQuantity.dispatchEvent(new Event('input'));
    });

    adjustIncrease.addEventListener('click', () => {
        let val = parseInt(adjustQuantity.value) || 1;
        val++;
        adjustQuantity.value = val;
        adjustQuantity.dispatchEvent(new Event('input'));
    });

    adjustStockForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const itemId = adjustItem.value;
        if (!itemId) {
            showToast('Please select an item', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        const delta = parseInt(adjustQuantity.value) || 0;
        if (delta === 0) {
            showToast('Adjustment cannot be zero', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        const item = allItems.find(i => i.id === itemId);
        if (!item) {
            showToast('Item not found', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        const newQty = item.quantity + delta;
        if (newQty < 0) {
            showToast('Quantity cannot be negative', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }

        adjustStockSubmit.disabled = true;
        adjustStockSubmit.textContent = 'Updating...';

        try {
            const itemRef = doc(db, 'stock', itemId);
            await updateDoc(itemRef, {
                quantity: newQty,
                updatedAt: serverTimestamp()
            });
            showToast(`Updated "${item.name}" quantity to ${newQty}`);
            closeModal('adjustStockModal');
        } catch (error) {
            console.error('Error adjusting stock:', error);
            showToast('Error adjusting stock', 'fa-regular fa-circle-exclamation', 'text-red-400');
        } finally {
            adjustStockSubmit.disabled = false;
            adjustStockSubmit.textContent = 'Update Stock';
        }
    });
}

// ============================================================
// UPDATE METRICS (with null checks)
// ============================================================
function updateMetrics() {
    const total = allItems.length;
    const inStock = allItems.filter(item => item.quantity > 5).length;
    const lowStock = allItems.filter(item => item.quantity > 0 && item.quantity <= 5).length;
    const outOfStock = allItems.filter(item => item.quantity === 0).length;

    if (totalItemsEl) totalItemsEl.textContent = total;
    if (inStockCountEl) inStockCountEl.textContent = inStock;
    if (lowStockCountEl) lowStockCountEl.textContent = lowStock;
    if (outOfStockCountEl) outOfStockCountEl.textContent = outOfStock;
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
                userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=7a191a&color=fff`;
            }
            // Also update dropdown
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
                    userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=7a191a&color=fff`;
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
// INIT INVENTORY
// ============================================================
export function initInventory() {
    setupDropdowns();
    setupAddStock();
    setupAdjustStock();

    // Logout buttons
    document.getElementById('logoutBtn')?.addEventListener('click', function() {
        if (confirm('Are you sure you want to logout?')) window.handleLogout();
    });
    document.getElementById('logoutDropdownBtn')?.addEventListener('click', function() {
        if (confirm('Are you sure you want to logout?')) window.handleLogout();
    });

    // Event listeners for search & category
    if (searchInput) searchInput.addEventListener('input', applyFilters);
    if (categoryFilter) categoryFilter.addEventListener('change', applyFilters);

    // Auth listener
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            console.log('✅ Inventory: User authenticated:', user.email);
            await loadUserProfile(user.uid);
            loadInventory();
        } else {
            console.log('⚠️ Inventory: Not authenticated, redirecting to login...');
            window.location.href = 'index.html';
        }
    });

    console.log('✅ Inventory module loaded');
}