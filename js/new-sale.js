// js/new-sale.js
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
    serverTimestamp,
    orderBy,
    runTransaction,
    where
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { performLogout } from './auto-logout.js';

// ============================================================
// STATE
// ============================================================
let products = [];
let cart = [];
let selectedCategory = 'all';
let currentUser = null;
let settings = {};
let stockCache = [];
let pendingOrders = [];
let editingOrderId = null; // if we load a pending order for editing

// ============================================================
// DOM REFERENCES
// ============================================================
const productsGrid = document.getElementById('productsGrid');
const cartItemsList = document.getElementById('cartItemsList');
const emptyCart = document.getElementById('emptyCart');
const cartFooter = document.getElementById('cartFooter');
const cartItemCount = document.getElementById('cartItemCount');
const headerCartBadge = document.getElementById('headerCartBadge');
const desktopCartBadge = document.getElementById('desktopCartBadge');
const floatingCartBadge = document.getElementById('floatingCartBadge');
const subtotalEl = document.getElementById('subtotal');
const totalAmountEl = document.getElementById('totalAmount');
const changeAmountEl = document.getElementById('changeAmount');
const discountInput = document.getElementById('discountInput');
const amountReceived = document.getElementById('amountReceived');
const completeSaleBtn = document.getElementById('completeSaleBtn');
const searchInput = document.getElementById('searchInput');

// Customer details
const customerName = document.getElementById('customerName');
const customerPhone = document.getElementById('customerPhone');
const paymentStatusBtns = document.querySelectorAll('.payment-status-btn');
const deliveryStatusBtns = document.querySelectorAll('.delivery-status-btn');

// Pending orders UI
const pendingOrdersList = document.getElementById('pendingOrdersList');
const pendingOrdersContainer = document.getElementById('pendingOrdersContainer');
const togglePendingBtn = document.getElementById('togglePendingBtn');

// Option modal
const optionModal = document.getElementById('optionModal');
const optionModalTitle = document.getElementById('optionModalTitle');
const optionModalBody = document.getElementById('optionModalBody');
const serviceTypeGroup = document.getElementById('serviceTypeGroup');
const optionModalCancel = document.getElementById('optionModalCancel');
const optionModalAdd = document.getElementById('optionModalAdd');

// ============================================================
// PENDING ORDERS SIDEBAR TOGGLE
// ============================================================
window.togglePendingOrders = function() {
    const sidebar = document.getElementById('pendingSidebar');
    const overlay = document.getElementById('pendingOverlay');
    if (!sidebar || !overlay) return;
    sidebar.classList.toggle('open');
    overlay.classList.toggle('show');
    document.body.style.overflow = sidebar.classList.contains('open') ? 'hidden' : '';
};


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
// DROPDOWN TOGGLES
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
// TOGGLE STATUS BUTTONS
// ============================================================
function setupStatusButtons() {
    paymentStatusBtns.forEach(btn => {
        btn.addEventListener('click', function() {
            paymentStatusBtns.forEach(b => b.classList.remove('active'));
            this.classList.add('active');
        });
    });
    deliveryStatusBtns.forEach(btn => {
        btn.addEventListener('click', function() {
            deliveryStatusBtns.forEach(b => b.classList.remove('active'));
            this.classList.add('active');
        });
    });
}

function getSelectedStatus(buttons) {
    let selected = 'pending';
    buttons.forEach(btn => {
        if (btn.classList.contains('active')) {
            selected = btn.dataset.status;
        }
    });
    return selected;
}

function setStatusButtons(buttons, status) {
    buttons.forEach(btn => {
        btn.classList.toggle('active', btn.dataset.status === status);
    });
}

// ============================================================
// SETTINGS
// ============================================================
async function loadSettings() {
    try {
        const docRef = doc(db, 'config', 'settings');
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
            settings = docSnap.data();
            const defaultMethod = settings.paymentMethod || 'cash';
            const paymentBtns = document.querySelectorAll('.payment-btn');
            paymentBtns.forEach(btn => {
                btn.classList.remove('active');
                if (btn.dataset.method === defaultMethod) {
                    btn.classList.add('active');
                }
            });
        }
    } catch (error) {
        console.error('Error loading settings:', error);
    }
}

// ============================================================
// LOAD STOCK ITEMS FOR PACKAGING
// ============================================================
function loadStockItems() {
    const q = query(collection(db, 'stock'));
    onSnapshot(q, (snapshot) => {
        stockCache = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            stockCache.push({
                id: doc.id,
                ...data,
                type: data.type || 'ingredient',
                quantity: data.quantity || 0,
                minPrice: data.minPrice || 0,
                maxPrice: data.maxPrice || null
            });
        });
    }, (error) => {
        console.error('Error loading stock items:', error);
    });
}

// ============================================================
// FIND PACKAGING ITEM BASED ON PRICE TIER
// ============================================================
function findPackagingItem(price) {
    const packagingItems = stockCache.filter(item =>
        item.type === 'packaging' && item.quantity > 0
    );
    if (packagingItems.length === 0) return null;

    const sorted = packagingItems.sort((a, b) => (a.minPrice || 0) - (b.minPrice || 0));

    for (let item of sorted) {
        const min = item.minPrice || 0;
        const max = item.maxPrice ?? Infinity;
        if (price >= min && price < max) {
            return item;
        }
    }
    return sorted[sorted.length - 1] || null;
}

// ============================================================
// CART FUNCTIONS (exposed globally)
// ============================================================
window.toggleCart = function() {
    const sidebar = document.getElementById('cartSidebar');
    const overlay = document.getElementById('cartOverlay');
    if (!sidebar || !overlay) return;
    sidebar.classList.toggle('open');
    overlay.classList.toggle('show');
    document.body.style.overflow = sidebar.classList.contains('open') ? 'hidden' : '';
};

window.addItemWithOption = function(menuItem, selectedOptionId, serviceType) {
    const selectedOption = menuItem.options.find(o => o.id === selectedOptionId);
    if (!selectedOption) {
        showToast('Invalid option', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    const price = menuItem.price || 0;

    let recipe = [...(menuItem.recipe || [])];

    let packagingItem = null;
    if (serviceType === 'takeaway') {
        packagingItem = findPackagingItem(price);
        if (packagingItem) {
            const alreadyExists = recipe.some(r => r.stockId === packagingItem.id);
            if (!alreadyExists) {
                recipe.push({ stockId: packagingItem.id, quantity: 1 });
            }
        }
    }

    const existing = cart.find(item =>
        item.menuId === menuItem.id &&
        item.optionId === selectedOptionId &&
        item.serviceType === serviceType
    );
    if (existing) {
        existing.quantity += 1;
    } else {
        cart.push({
            menuId: menuItem.id,
            optionId: selectedOptionId,
            name: menuItem.name + ' (' + selectedOption.name + ')',
            price: price,
            basePrice: price,
            quantity: 1,
            serviceType: serviceType,
            category: menuItem.category,
            image: menuItem.image || '',
            recipe: recipe,
            packagingItem: packagingItem
        });
    }
    updateCartUI();
    const packagingMsg = packagingItem ? ` (with ${packagingItem.name})` : '';
    showToast(`${menuItem.name} (${selectedOption.name}) added to cart!${packagingMsg}`);
    closeOptionModal();
};

window.removeFromCart = function(itemIndex) {
    cart.splice(itemIndex, 1);
    updateCartUI();
};

window.updateQuantity = function(itemIndex, delta) {
    const item = cart[itemIndex];
    if (!item) return;
    item.quantity += delta;
    if (item.quantity <= 0) {
        cart.splice(itemIndex, 1);
    }
    updateCartUI();
};

window.clearCart = function() {
    if (cart.length === 0) return;
    if (confirm('Are you sure you want to clear the cart?')) {
        cart = [];
        updateCartUI();
        showToast('Cart cleared');
    }
};

function updateCartUI() {
    const hasItems = cart.length > 0;
    if (emptyCart) emptyCart.style.display = hasItems ? 'none' : 'block';
    if (cartItemsList) cartItemsList.style.display = hasItems ? 'block' : 'none';
    if (cartFooter) cartFooter.style.display = hasItems ? 'block' : 'none';

    const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);
    if (cartItemCount) cartItemCount.textContent = totalItems;
    if (headerCartBadge) headerCartBadge.textContent = totalItems;
    if (desktopCartBadge) desktopCartBadge.textContent = totalItems;
    if (floatingCartBadge) floatingCartBadge.textContent = totalItems;

    if (hasItems && cartItemsList) {
        cartItemsList.innerHTML = cart.map((item, idx) => `
            <div class="cart-item flex items-center gap-2 sm:gap-3 p-2 sm:p-3 bg-white rounded-xl border border-gray-100 shadow-sm">
                <div class="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-gray-100 flex items-center justify-center text-burgundy shrink-0">
                    <i class="fa-solid fa-utensils text-xs sm:text-sm"></i>
                </div>
                <div class="flex-1 min-w-0">
                    <p class="font-semibold text-xs sm:text-sm truncate">${item.name}</p>
                    <p class="text-[10px] sm:text-xs text-gray-500">${item.serviceType === 'takeaway' ? '📦 Takeaway' : '🍽️ Dine In'}</p>
                    ${item.packagingItem ? `<p class="text-[10px] text-gray-400">📦 ${item.packagingItem.name}</p>` : ''}
                </div>
                <div class="flex items-center gap-0.5 sm:gap-1">
                    <button onclick="window.updateQuantity(${idx}, -1)" class="qty-btn w-6 h-6 sm:w-7 sm:h-7">
                        <i class="fa-solid fa-minus text-[10px] sm:text-xs"></i>
                    </button>
                    <span class="font-medium w-5 sm:w-6 text-center text-xs sm:text-sm">${item.quantity}</span>
                    <button onclick="window.updateQuantity(${idx}, 1)" class="qty-btn w-6 h-6 sm:w-7 sm:h-7">
                        <i class="fa-solid fa-plus text-[10px] sm:text-xs"></i>
                    </button>
                </div>
                <button onclick="window.removeFromCart(${idx})" class="text-red-400 hover:text-red-600 transition ml-0.5 sm:ml-1">
                    <i class="fa-solid fa-xmark text-xs sm:text-sm"></i>
                </button>
            </div>
        `).join('');
        calculateTotals();
    }
}

function calculateTotals() {
    const subtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const discountPercent = parseFloat(discountInput.value) || 0;
    const discount = (subtotal * discountPercent) / 100;
    const total = subtotal - discount;
    if (subtotalEl) subtotalEl.textContent = formatCurrency(subtotal);
    if (totalAmountEl) totalAmountEl.textContent = formatCurrency(total);
    const received = parseFloat(amountReceived.value) || 0;
    const change = received - total;
    const changeDisplay = document.getElementById('changeDisplay');
    if (received > 0 && received >= total) {
        if (changeDisplay) changeDisplay.style.display = 'flex';
        if (changeAmountEl) changeAmountEl.textContent = formatCurrency(change);
    } else {
        if (changeDisplay) changeDisplay.style.display = 'none';
    }
    if (completeSaleBtn) {
        completeSaleBtn.disabled = cart.length === 0 || total <= 0 || received < total;
    }
}

function escapeHtml(v) {
    return String(v ?? '').replace(/[&<>"'`]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
}

function formatCurrency(amount) {
    return `GH₵${parseFloat(amount || 0).toFixed(2)}`;
}

// ============================================================
// LOAD PENDING ORDERS
// ============================================================
function loadPendingOrders() {
    // Query sales where status === 'pending' (orders not completed)
    const q = query(
        collection(db, 'sales'),
        where('status', '==', 'pending'),
        orderBy('createdAt', 'desc')
    );
    onSnapshot(q, (snapshot) => {
        pendingOrders = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            pendingOrders.push({
                id: doc.id,
                ...data
            });
        });
        renderPendingOrders();
    }, (error) => {
        console.error('Error loading pending orders:', error);
        pendingOrdersList.innerHTML = `<div class="text-red-500 text-sm py-2">Error loading orders</div>`;
    });
}

// ============================================================
// RENDER PENDING ORDERS (with badge update)
// ============================================================
function renderPendingOrders() {
    // Update badge count
    const count = pendingOrders.length;
    const badges = [
        document.getElementById('floatingPendingBadge'),
        document.getElementById('desktopPendingBadge')
    ];
    badges.forEach(badge => {
        if (badge) badge.textContent = count;
    });

    if (!pendingOrdersList) return;

    if (pendingOrders.length === 0) {
        pendingOrdersList.innerHTML = `
            <div class="text-center text-gray-500 py-6">
                <i class="fa-regular fa-inbox text-3xl block mb-2"></i>
                <p class="text-sm">No pending orders</p>
                <p class="text-xs text-gray-400 mt-1">Orders with unpaid or undelivered status will appear here.</p>
            </div>
        `;
        return;
    }

    let html = `<div class="space-y-3">`;
    pendingOrders.forEach(order => {
        const paymentStatus = order.paymentStatus || 'pending';
        const deliveryStatus = order.deliveryStatus || 'pending';
        const paymentIcon = paymentStatus === 'paid' ? 'fa-circle-check text-green-500' : 'fa-clock text-yellow-500';
        const deliveryIcon = deliveryStatus === 'delivered' ? 'fa-circle-check text-green-500' : 'fa-clock text-yellow-500';
        const customer = escapeHtml(order.customerName || 'Guest');
        const phone = escapeHtml(order.customerPhone || '');
        const total = order.totalAmount || 0;
        const orderDate = order.createdAt ? new Date(order.createdAt.toDate ? order.createdAt.toDate() : order.createdAt).toLocaleString() : 'Unknown';

        html += `
            <div class="border border-gray-200 rounded-lg p-3 hover:bg-gray-50 transition-shadow shadow-sm hover:shadow-md">
                <div class="flex justify-between items-start gap-2">
                    <div class="flex-1 min-w-0">
                        <p class="font-semibold text-sm truncate">${customer}</p>
                        <p class="text-xs text-gray-500 truncate">${phone}</p>
                        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs mt-1">
                            <span class="flex items-center gap-1"><i class="fa-regular ${paymentIcon}"></i> ${paymentStatus}</span>
                            <span class="flex items-center gap-1"><i class="fa-regular ${deliveryIcon}"></i> ${deliveryStatus}</span>
                            <span class="font-bold text-burgundy">${formatCurrency(total)}</span>
                            <span class="text-gray-400 text-[10px]">${orderDate}</span>
                        </div>
                    </div>
                    <button onclick="window.loadOrder('${order.id}')" class="bg-yum-yellow hover:bg-yellow-400 text-gray-900 font-medium py-1.5 px-3 rounded-lg text-xs whitespace-nowrap shadow-sm transition-colors">
                        <i class="fa-regular fa-pen-to-square mr-1"></i> Load
                    </button>
                </div>
            </div>
        `;
    });
    html += '</div>';
    pendingOrdersList.innerHTML = html;
}

// ============================================================
// LOAD ORDER INTO CART (with sidebar close)
// ============================================================
window.loadOrder = async function(orderId) {
    if (!orderId) return;
    if (cart.length > 0) {
        if (!confirm('Loading this order will clear your current cart. Continue?')) return;
    }
    try {
        const orderDoc = await getDoc(doc(db, 'sales', orderId));
        if (!orderDoc.exists()) {
            showToast('Order not found', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        const order = orderDoc.data();

        // Clear cart
        cart = [];
        // Rebuild cart from order items
        const items = order.items || [];
        items.forEach(item => {
            cart.push({
                menuId: item.menuId,
                optionId: item.optionId,
                name: item.name,
                price: item.price,
                basePrice: item.basePrice || item.price,
                quantity: item.quantity || 1,
                serviceType: item.serviceType || 'dinein',
                category: item.category || '',
                image: item.image || '',
                recipe: item.recipe || [],
                packagingItem: item.packagingItem || null
            });
        });

        // Set customer details
        if (customerName) customerName.value = order.customerName || '';
        if (customerPhone) customerPhone.value = order.customerPhone || '';
        setStatusButtons(paymentStatusBtns, order.paymentStatus || 'pending');
        setStatusButtons(deliveryStatusBtns, order.deliveryStatus || 'pending');

        // Restore discount
        if (discountInput) discountInput.value = order.discountPercent || 0;

        // 🔥 Restore amount received and change
        if (amountReceived) {
            amountReceived.value = order.amountReceived || 0;
        }

        // 🔥 Restore payment method
        const paymentMethod = order.paymentMethod || 'cash';
        document.querySelectorAll('.payment-btn').forEach(btn => {
            btn.classList.remove('active');
            if (btn.dataset.method === paymentMethod) {
                btn.classList.add('active');
            }
        });

        // Recalculate totals (to update change display)
        calculateTotals();

        // Store editing order id
        editingOrderId = orderId;

        // Update UI
        updateCartUI();
        showToast(`Loaded order for ${order.customerName || 'Guest'}`);

        // Close pending sidebar (if open)
        const pendingSidebar = document.getElementById('pendingSidebar');
        if (pendingSidebar && pendingSidebar.classList.contains('open')) {
            window.togglePendingOrders();
        }

        // Open cart sidebar (if closed)
        if (!document.getElementById('cartSidebar').classList.contains('open')) {
            window.toggleCart();
        }
    } catch (error) {
        console.error('Error loading order:', error);
        showToast('Error loading order', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
};

// ============================================================
// OPTION MODAL
// ============================================================
let currentProduct = null;
let selectedOptionId = null;
let selectedService = 'dinein';

function openOptionModal(product) {
    currentProduct = product;
    selectedOptionId = null;
    selectedService = 'dinein';
    optionModalTitle.textContent = product.name;
    const options = product.options || [];
    if (options.length === 0) {
        options.push({ id: 'default', name: product.name, recipe: [] });
    }
    let html = '<div class="option-group">';
    html += `<p class="text-sm text-gray-600 mb-3">Price: <strong>${formatCurrency(product.price)}</strong></p>`;
    options.forEach(opt => {
        const isSelected = (selectedOptionId === opt.id);
        html += `<div class="option-btn ${isSelected ? 'selected' : ''}" data-optid="${opt.id}" onclick="window.selectOption('${opt.id}')">
            <span>${opt.name}</span>
        </div>`;
    });
    html += '</div>';
    optionModalBody.innerHTML = html;

    document.querySelectorAll('#serviceTypeGroup button').forEach(btn => {
        btn.classList.toggle('selected', btn.dataset.service === 'dinein');
    });

    if (options.length === 1) {
        selectOption(options[0].id);
    }

    optionModal.classList.add('active');
}

function closeOptionModal() {
    optionModal.classList.remove('active');
    currentProduct = null;
    selectedOptionId = null;
}

window.selectOption = function(optionId) {
    selectedOptionId = optionId;
    document.querySelectorAll('.option-btn').forEach(el => {
        el.classList.toggle('selected', el.dataset.optid === optionId);
    });
};

document.querySelectorAll('#serviceTypeGroup button').forEach(btn => {
    btn.addEventListener('click', function() {
        document.querySelectorAll('#serviceTypeGroup button').forEach(b => b.classList.remove('selected'));
        this.classList.add('selected');
        selectedService = this.dataset.service;
    });
});

optionModalCancel.addEventListener('click', closeOptionModal);
optionModalAdd.addEventListener('click', function() {
    if (!selectedOptionId) {
        showToast('Please select an option', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    if (!currentProduct) return;
    const option = currentProduct.options.find(o => o.id === selectedOptionId);
    if (!option) {
        showToast('Invalid option', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    window.addItemWithOption(currentProduct, selectedOptionId, selectedService);
});

window.openOptionModal = openOptionModal;
window.closeOptionModal = closeOptionModal;

// ============================================================
// LOAD PRODUCTS
// ============================================================
function loadProducts() {
    const q = query(collection(db, 'menu'), orderBy('name', 'asc'));
    onSnapshot(q, (snapshot) => {
        products = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            products.push({
                id: doc.id,
                name: data.name || 'Unnamed Product',
                price: data.price || 0,
                category: data.category || 'other',
                image: data.image || '',
                description: data.description || '',
                options: data.options || [],
                recipe: data.recipe || [],
                available: data.available !== undefined ? data.available : true
            });
        });
        renderProducts();
    }, (error) => {
        console.error('Error loading products:', error);
        productsGrid.innerHTML = `
            <div class="col-span-full text-center text-red-500 py-8 sm:py-12">
                <i class="fa-regular fa-circle-exclamation text-2xl sm:text-3xl mb-2 sm:mb-3 block"></i>
                Error loading products. Please refresh.
            </div>
        `;
    });
}

function renderProducts() {
    let filtered = products.filter(p => p.available !== false);
    if (selectedCategory !== 'all') {
        filtered = filtered.filter(p => p.category === selectedCategory);
    }
    const searchTerm = searchInput.value.toLowerCase().trim();
    if (searchTerm) {
        filtered = filtered.filter(p =>
            p.name.toLowerCase().includes(searchTerm) ||
            p.category.toLowerCase().includes(searchTerm)
        );
    }
    if (filtered.length === 0) {
        productsGrid.innerHTML = `
            <div class="col-span-full text-center text-gray-500 py-8 sm:py-12">
                <i class="fa-regular fa-search text-2xl sm:text-3xl mb-2 sm:mb-3 block"></i>
                No products found
            </div>
        `;
        return;
    }
    productsGrid.innerHTML = filtered.map(product => `
        <div class="product-card bg-white rounded-2xl border border-gray-100 p-3 sm:p-4 flex flex-col shadow-sm hover:shadow-md">
            <div class="h-32 sm:h-40 md:h-48 rounded-xl bg-gray-100 mb-3 sm:mb-4 overflow-hidden flex items-center justify-center">
                ${product.image ?
                    `<img alt="${product.name}" class="object-cover h-full w-full" src="${product.image}"/>` :
                    `<div class="text-3xl sm:text-4xl text-gray-300"><i class="fa-solid fa-utensils"></i></div>`
                }
            </div>
            <h3 class="font-semibold text-gray-900 mb-0.5 sm:mb-1 truncate text-sm sm:text-base">${product.name}</h3>
            <p class="text-xs text-gray-500 mb-2 truncate">${product.options ? product.options.length + ' option(s)' : ''}</p>
            <div class="flex justify-between items-center mb-3 sm:mb-4">
                <p class="font-bold text-gray-900 text-base sm:text-lg">${formatCurrency(product.price)}</p>
            </div>
            <button onclick="window.openOptionModal(${JSON.stringify(product).replace(/"/g, '&quot;')})" class="mt-auto w-full py-1.5 sm:py-2 rounded-lg bg-yum-yellow text-gray-900 hover:bg-yellow-400 font-medium transition-colors flex items-center justify-center gap-2 text-xs sm:text-sm">
                <i class="fa-solid fa-plus text-xs sm:text-sm"></i> Select
            </button>
        </div>
    `).join('');
}

// ============================================================
// DEDUCT INVENTORY
// ============================================================
async function deductInventory(items) {
    for (let i = 0; i < items.length; i++) {
        const { stockId, quantity } = items[i];
        if (!stockId || quantity <= 0) continue;
        const stockRef = doc(db, 'stock', stockId);
        await runTransaction(db, async (transaction) => {
            const stockDoc = await transaction.get(stockRef);
            if (!stockDoc.exists) {
                throw new Error(`Stock item ${stockId} not found`);
            }
            const currentQty = stockDoc.data().quantity || 0;
            if (currentQty < quantity) {
                throw new Error(`Insufficient stock for ${stockDoc.data().name || 'item'}`);
            }
            transaction.update(stockRef, {
                quantity: currentQty - quantity,
                updatedAt: serverTimestamp()
            });
        });
    }
}

// ============================================================
// COMPLETE SALE (with pending order handling)
// ============================================================
async function completeSale() {
    if (cart.length === 0) {
        showToast('Cart is empty!', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    const subtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const discountPercent = parseFloat(discountInput.value) || 0;
    const discount = (subtotal * discountPercent) / 100;
    const total = subtotal - discount;
    const received = parseFloat(amountReceived.value) || 0;
    const change = received - total;
    if (received < total) {
        showToast('Amount received is less than total!', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    if (!currentUser) {
        showToast('Please login first!', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    const paymentMethod = document.querySelector('.payment-btn.active')?.dataset.method || 'cash';

    const custName = customerName?.value?.trim() || '';
    const custPhone = customerPhone?.value?.trim() || '';
    const paymentStatus = getSelectedStatus(paymentStatusBtns);
    const deliveryStatus = getSelectedStatus(deliveryStatusBtns);

    // Determine overall status: pending if either payment or delivery is pending, otherwise completed
    const overallStatus = (paymentStatus === 'pending' || deliveryStatus === 'pending') ? 'pending' : 'completed';
    const isEditing = !!editingOrderId;

    completeSaleBtn.disabled = true;
    completeSaleBtn.innerHTML = '<span class="loader-spinner loader-spinner-sm"></span> Processing...';

    try {
        // Only deduct inventory if order is completed (not pending)
        if (overallStatus === 'completed') {
            const inventoryDeductions = {};
            cart.forEach(item => {
                (item.recipe || []).forEach(recipeItem => {
                    const key = recipeItem.stockId;
                    if (!inventoryDeductions[key]) inventoryDeductions[key] = 0;
                    inventoryDeductions[key] += recipeItem.quantity * item.quantity;
                });
            });
            const deductionArray = Object.entries(inventoryDeductions).map(([stockId, qty]) => ({ stockId, quantity: qty }));
            await deductInventory(deductionArray);
        }

        const saleItems = cart.map(item => ({
            menuId: item.menuId,
            optionId: item.optionId,
            name: item.name,
            price: item.price,
            basePrice: item.basePrice,
            quantity: item.quantity,
            serviceType: item.serviceType,
            recipe: item.recipe || [],
            packagingItem: item.packagingItem ? {
                id: item.packagingItem.id,
                name: item.packagingItem.name
            } : null
        }));

        const saleData = {
            items: saleItems,
            subtotal: subtotal,
            discount: discount,
            discountPercent: discountPercent,
            totalAmount: total,
            amountReceived: received,
            change: change > 0 ? change : 0,
            paymentMethod: paymentMethod,
            userId: currentUser.uid,
            userEmail: currentUser.email,
            date: new Date().toISOString().split('T')[0],
            createdAt: serverTimestamp(),
            status: overallStatus,
            customerName: custName,
            customerPhone: custPhone,
            paymentStatus: paymentStatus,
            deliveryStatus: deliveryStatus
        };

        if (isEditing) {
            // Update existing order
            await updateDoc(doc(db, 'sales', editingOrderId), saleData);
            if (window.yyAfterSale) window.yyAfterSale(editingOrderId, custPhone, overallStatus === 'completed');
            showToast(`Order updated! Total: ${formatCurrency(total)}`);
            editingOrderId = null;
        } else {
            // Create new order
            const saleRef = await addDoc(collection(db, 'sales'), saleData);
            if (window.yyAfterSale) window.yyAfterSale(saleRef.id, custPhone, overallStatus === 'completed');
            showToast(`Sale ${overallStatus === 'pending' ? 'saved as pending' : 'completed'}! Total: ${formatCurrency(total)}`);
        }

        // Reset UI
        cart = [];
        updateCartUI();
        discountInput.value = 0;
        amountReceived.value = 0;
        document.getElementById('changeDisplay').style.display = 'none';
        if (customerName) customerName.value = '';
        if (customerPhone) customerPhone.value = '';
        setStatusButtons(paymentStatusBtns, 'pending');
        setStatusButtons(deliveryStatusBtns, 'pending');
        editingOrderId = null;

        setTimeout(() => {
            if (document.getElementById('cartSidebar').classList.contains('open')) {
                window.toggleCart();
            }
        }, 1500);
    } catch (error) {
        console.error('Error completing sale:', error);
        showToast('Error processing sale: ' + error.message, 'fa-regular fa-circle-exclamation', 'text-red-400');
    } finally {
        completeSaleBtn.disabled = false;
        completeSaleBtn.innerHTML = '<i class="fa-regular fa-circle-check text-base sm:text-xl"></i> Complete Sale';
    }
}

// ============================================================
// EVENT LISTENERS
// ============================================================
document.querySelectorAll('.category-btn').forEach(btn => {
    btn.addEventListener('click', function() {
        document.querySelectorAll('.category-btn').forEach(b => b.classList.remove('active'));
        this.classList.add('active');
        selectedCategory = this.dataset.category;
        renderProducts();
    });
});

document.querySelectorAll('.payment-btn').forEach(btn => {
    btn.addEventListener('click', function() {
        document.querySelectorAll('.payment-btn').forEach(b => b.classList.remove('active'));
        this.classList.add('active');
    });
});

searchInput.addEventListener('input', renderProducts);
discountInput.addEventListener('input', calculateTotals);
amountReceived.addEventListener('input', calculateTotals);
completeSaleBtn.addEventListener('click', completeSale);

document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        if (optionModal.classList.contains('active')) {
            closeOptionModal();
            return;
        }
        const cartSidebar = document.getElementById('cartSidebar');
        if (cartSidebar?.classList.contains('open')) {
            window.toggleCart();
        }
        const mobileNav = document.getElementById('mobileNavSidebar');
        if (mobileNav?.classList.contains('open')) {
            window.toggleMobileNav();
        }
    }
});

// Toggle pending orders visibility
if (togglePendingBtn) {
    togglePendingBtn.addEventListener('click', function() {
        const container = document.getElementById('pendingOrdersContainer');
        if (container) {
            container.classList.toggle('hidden');
            const icon = this.querySelector('i');
            if (icon) {
                icon.classList.toggle('fa-chevron-down');
                icon.classList.toggle('fa-chevron-up');
            }
        }
    });
}

// ============================================================
// AUTH STATE
// ============================================================
export function initNewSale() {
    setupDropdowns();
    setupStatusButtons();
    loadStockItems();
    window.handleLogout = performLogout;

    // Load pending orders after auth
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            currentUser = user;
            console.log('✅ New Sale: User authenticated:', user.email);
            // Load user profile
            try {
                const userDoc = await getDoc(doc(db, 'users', user.uid));
                if (userDoc.exists()) {
                    const data = userDoc.data();
                    const name = data.displayName || data.username || 'User';
                    const userDisplayName = document.getElementById('userDisplayName');
                    const userRole = document.getElementById('userRole');
                    const userAvatar = document.getElementById('userAvatar');
                    if (userDisplayName) userDisplayName.textContent = name;
                    if (userRole) userRole.textContent = data.role || 'Staff';
                    if (userAvatar) {
                        userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=7a111a&color=fff`;
                    }
                    const dropdownUserName = document.getElementById('dropdownUserName');
                    const dropdownUserEmail = document.getElementById('dropdownUserEmail');
                    if (dropdownUserName) dropdownUserName.textContent = name;
                    if (dropdownUserEmail) dropdownUserEmail.textContent = data.email || user.email || '';
                } else {
                    const name = user.displayName || 'User';
                    const userDisplayName = document.getElementById('userDisplayName');
                    const userRole = document.getElementById('userRole');
                    const userAvatar = document.getElementById('userAvatar');
                    if (userDisplayName) userDisplayName.textContent = name;
                    if (userRole) userRole.textContent = 'Staff';
                    if (userAvatar) userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=7a111a&color=fff`;
                    const dropdownUserName = document.getElementById('dropdownUserName');
                    const dropdownUserEmail = document.getElementById('dropdownUserEmail');
                    if (dropdownUserName) dropdownUserName.textContent = name;
                    if (dropdownUserEmail) dropdownUserEmail.textContent = user.email || '';
                }
            } catch (error) {
                console.error('Error loading user profile:', error);
            }

            await loadSettings();
            loadProducts();
            loadPendingOrders(); // Load pending orders
        } else {
            console.log('⚠️ New Sale: Not authenticated, redirecting to login...');
            window.location.href = 'index.html';
        }
    });
}

console.log('✅ New Sale module loaded');