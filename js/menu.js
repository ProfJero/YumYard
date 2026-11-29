// js/menu.js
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
    orderBy,
    serverTimestamp,
    where
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

import { initAutoLogout } from './auto-logout.js';
import { performLogout } from './auto-logout.js'; // 🔥 ADD THIS

// ============================================================
// STATE
// ============================================================
let allItems = [];
let filteredItems = [];
let currentPage = 1;
const itemsPerPage = 10;
let selectedCategory = 'all';
let stockItems = [];

// ============================================================
// DOM REFERENCES
// ============================================================
const tableBody = document.getElementById('menuTableBody');
const paginationInfo = document.getElementById('paginationInfo');
const pageNumbers = document.getElementById('pageNumbers');
const prevPageBtn = document.getElementById('prevPage');
const nextPageBtn = document.getElementById('nextPage');
const searchInput = document.getElementById('menuSearch');
const categoryFilter = document.getElementById('categoryFilter');
const totalItemsEl = document.getElementById('totalItems');
const activeCountEl = document.getElementById('activeCount');
const inactiveCountEl = document.getElementById('inactiveCount');
const categoryCountEl = document.getElementById('categoryCount');

// Modal elements
const menuModal = document.getElementById('menuModal');
const menuModalTitle = document.getElementById('menuModalTitle');
const menuForm = document.getElementById('menuForm');
const editItemId = document.getElementById('editItemId');
const itemName = document.getElementById('itemName');
const itemDescription = document.getElementById('itemDescription');
const itemCategory = document.getElementById('itemCategory');
const itemPrice = document.getElementById('itemPrice');
const itemStatus = document.getElementById('itemStatus');
const itemAvailable = document.getElementById('itemAvailable');
const itemImageFile = document.getElementById('itemImageFile');
const itemImage = document.getElementById('itemImage');
const imageFileName = document.getElementById('imageFileName');
const previewImg = document.getElementById('previewImg');
const imagePreview = document.getElementById('imagePreview');
const optionsContainer = document.getElementById('optionsContainerSimple');
const addOptionBtn = document.getElementById('addOptionSimpleBtn');
const recipeContainer = document.getElementById('recipeContainer');
const addRecipeBtn = document.getElementById('addRecipeRowBtn');
const menuSubmitBtn = document.getElementById('menuSubmitBtn');
const modalCancelBtn = document.getElementById('modalCancelBtn');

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
// LOAD STOCK ITEMS (exclude packaging)
// ============================================================
function loadStockItems() {
    // Fetch ALL stock items (no filter on 'type')
    const q = query(collection(db, 'stock'), orderBy('name', 'asc'));
    onSnapshot(q, (snapshot) => {
        stockItems = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            // Exclude items with type === 'packaging'
            if (data.type !== 'packaging') {
                stockItems.push({ 
                    id: doc.id, 
                    name: data.name || 'Unnamed', 
                    unit: data.unit || 'units',
                    cost: data.cost || 0  // also include cost for future use
                });
            }
        });
        refreshStockDropdowns();
        console.log(`📦 Loaded ${stockItems.length} stock items (excluding packaging)`);
    }, (error) => {
        console.error('Error loading stock items:', error);
        stockItems = [];
        refreshStockDropdowns();
        showToast('Error loading inventory', 'fa-regular fa-circle-exclamation', 'text-red-400');
    });
}

function refreshStockDropdowns() {
    const selects = document.querySelectorAll('.recipe-stock-id');
    if (selects.length === 0) return;

    const hasStock = stockItems.length > 0;
    const optionsHtml = hasStock 
        ? stockItems.map(s => `<option value="${s.id}">${s.name} (${s.unit})</option>`).join('')
        : '<option value="" disabled>No stock items available</option>';

    selects.forEach(select => {
        const currentVal = select.value;
        select.innerHTML = `<option value="">-- Select stock --</option>${optionsHtml}`;
        // Restore previous selection if it still exists
        if (currentVal && stockItems.some(s => s.id === currentVal)) {
            select.value = currentVal;
        }
    });
}

// ============================================================
// SIMPLE OPTIONS
// ============================================================
function renderOptions(options) {
    if (!optionsContainer) return;
    optionsContainer.innerHTML = '';
    if (!options || options.length === 0) {
        return; // No default row
    }
    options.forEach((opt, idx) => {
        const uniqueId = 'opt_' + Date.now() + '_' + idx;
        const div = document.createElement('div');
        div.className = 'option-simple-row flex items-center gap-2 mb-2';
        div.innerHTML = `
            <input type="text" class="option-simple-name flex-1 border border-gray-300 rounded px-2 py-1 text-sm" 
                   placeholder="e.g. Tilapia" value="${opt.name || ''}" 
                   id="${uniqueId}" name="${uniqueId}" />
            <button type="button" class="remove-option-simple text-red-400 hover:text-red-600 text-sm px-2">
                <i class="fa-solid fa-times"></i>
            </button>
            <input type="hidden" class="option-simple-id" value="${opt.id || Date.now() + idx}" />
        `;
        optionsContainer.appendChild(div);
    });

    document.querySelectorAll('.remove-option-simple').forEach(btn => {
        btn.addEventListener('click', function() {
            const row = this.closest('.option-simple-row');
            if (row) row.remove();
        });
    });
}

function getSimpleOptions() {
    const rows = document.querySelectorAll('#optionsContainerSimple .option-simple-row');
    const options = [];
    rows.forEach(row => {
        const name = row.querySelector('.option-simple-name')?.value.trim();
        const id = row.querySelector('.option-simple-id')?.value || 'opt_' + Date.now();
        if (name) {
            options.push({ id, name });
        }
    });
    return options;
}

function addSimpleOptionRow() {
    const options = getSimpleOptions();
    options.push({ id: 'opt_' + Date.now(), name: '' });
    renderOptions(options);
}

// ============================================================
// RECIPE
// ============================================================
function renderRecipe(recipeItems) {
    if (!recipeContainer) return;
    recipeContainer.innerHTML = '';
    if (!recipeItems || recipeItems.length === 0) {
        recipeItems = [{ stockId: '', quantity: 0 }];
    }
    recipeItems.forEach((item, idx) => {
        const uniqueId = 'recipe_' + Date.now() + '_' + idx;
        const div = document.createElement('div');
        div.className = 'recipe-row flex items-center gap-2 mb-2';
        div.innerHTML = `
            <select class="recipe-stock-id border border-gray-300 rounded px-2 py-1 text-sm flex-1" 
                    id="${uniqueId}_stock" name="${uniqueId}_stock">
                <option value="">-- Select stock --</option>
                ${stockItems.map(stock => `<option value="${stock.id}" ${stock.id === item.stockId ? 'selected' : ''}>${stock.name} (${stock.unit})</option>`).join('')}
            </select>
            <input type="number" step="0.01" class="recipe-quantity w-20 border border-gray-300 rounded px-2 py-1 text-sm" 
                   placeholder="Qty" value="${item.quantity || ''}" 
                   id="${uniqueId}_qty" name="${uniqueId}_qty" />
            <button type="button" class="remove-recipe-row text-red-400 hover:text-red-600 text-sm px-2">
                <i class="fa-solid fa-times"></i>
            </button>
        `;
        recipeContainer.appendChild(div);
    });

    document.querySelectorAll('.remove-recipe-row').forEach(btn => {
        btn.addEventListener('click', function() {
            const row = this.closest('.recipe-row');
            if (row) row.remove();
        });
    });
}

function getRecipeFromUI() {
    const rows = document.querySelectorAll('#recipeContainer .recipe-row');
    const recipe = [];
    rows.forEach(row => {
        const stockId = row.querySelector('.recipe-stock-id')?.value;
        const quantity = parseFloat(row.querySelector('.recipe-quantity')?.value) || 0;
        if (stockId && quantity > 0) {
            recipe.push({ stockId, quantity });
        }
    });
    return recipe;
}

function addRecipeRow() {
    const recipe = getRecipeFromUI();
    recipe.push({ stockId: '', quantity: 0 });
    renderRecipe(recipe);
}

// ============================================================
// MODAL HELPERS
// ============================================================
function openMenuModal(itemId = null) {
    menuForm.reset();
    editItemId.value = '';
    menuSubmitBtn.textContent = 'Save Item';
    menuModalTitle.innerHTML = '<i class="fa-solid fa-utensils mr-2 text-yum-yellow"></i> Add Menu Item';
    itemAvailable.checked = true;
    itemImage.value = '';
    imagePreview.style.display = 'none';
    imageFileName.textContent = 'No file chosen';
    itemImageFile.value = '';
    itemPrice.value = '';

    if (itemId) {
        const item = allItems.find(i => i.id === itemId);
        if (!item) {
            showToast('Item not found', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        editItemId.value = itemId;
        itemName.value = item.name;
        itemDescription.value = item.description || '';
        itemCategory.value = item.category;
        itemPrice.value = item.price || 0;
        itemStatus.value = item.status || 'active';
        itemAvailable.checked = item.available !== undefined ? item.available : true;
        itemImage.value = item.image || '';
        if (item.image) {
            previewImg.src = item.image;
            imagePreview.style.display = 'block';
            imageFileName.textContent = 'Image uploaded';
        }
        renderOptions(item.options || []);
        renderRecipe(item.recipe || []);
        setTimeout(refreshStockDropdowns, 100);
        menuSubmitBtn.textContent = 'Update Item';
        menuModalTitle.innerHTML = '<i class="fa-regular fa-pen-to-square mr-2 text-yum-yellow"></i> Edit Menu Item';
    } else {
        renderOptions([]);
        renderRecipe([]);
        setTimeout(refreshStockDropdowns, 100);
    }

    menuModal.classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeMenuModal() {
    menuModal.classList.remove('active');
    document.body.style.overflow = '';
}

// Expose for inline events
window.openMenuModal = openMenuModal;
window.closeMenuModal = closeMenuModal;

// Modal events
if (menuModal) {
    menuModal.addEventListener('click', function(e) {
        if (e.target === this) closeMenuModal();
    });
}

if (modalCancelBtn) {
    modalCancelBtn.addEventListener('click', closeMenuModal);
}

// ============================================================
// CLOUDINARY UPLOAD
// ============================================================
const CLOUDINARY_UPLOAD_PRESET = 'yumyard';
const CLOUDINARY_CLOUD_NAME = 'your-cloud-name';

async function uploadToCloudinary(file) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
    try {
        const response = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`, {
            method: 'POST',
            body: formData
        });
        const data = await response.json();
        if (data.secure_url) {
            return data.secure_url;
        } else {
            throw new Error('Upload failed');
        }
    } catch (error) {
        console.error('Cloudinary upload error:', error);
        throw error;
    }
}

if (itemImageFile) {
    itemImageFile.addEventListener('change', async function(e) {
        const file = e.target.files[0];
        if (!file) {
            imageFileName.textContent = 'No file chosen';
            imagePreview.style.display = 'none';
            return;
        }
        imageFileName.textContent = file.name;
        const reader = new FileReader();
        reader.onload = function(ev) {
            previewImg.src = ev.target.result;
            imagePreview.style.display = 'block';
        };
        reader.readAsDataURL(file);
        try {
            const url = await uploadToCloudinary(file);
            itemImage.value = url;
            showToast('Image uploaded successfully');
        } catch (error) {
            showToast('Image upload failed', 'fa-regular fa-circle-exclamation', 'text-red-400');
        }
    });
}

// ============================================================
// SUBMIT MENU ITEM
// ============================================================
if (menuForm) {
    menuForm.addEventListener('submit', async function(e) {
        e.preventDefault();
        const id = editItemId.value;
        const name = itemName.value.trim();
        const description = itemDescription.value.trim();
        const category = itemCategory.value;
        const price = parseFloat(itemPrice.value) || 0;
        const status = itemStatus.value;
        const available = itemAvailable.checked;
        const image = itemImage.value.trim();
        const options = getSimpleOptions(); // can be empty
        const recipe = getRecipeFromUI();

        if (!name) {
            showToast('Please enter an item name', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        if (price <= 0) {
            showToast('Please enter a valid price', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        // ✅ Options validation removed – now optional

        menuSubmitBtn.disabled = true;
        menuSubmitBtn.textContent = 'Saving...';

        try {
            const data = {
                name,
                description,
                category,
                price,
                status,
                available,
                image,
                options,
                recipe,
                updatedAt: serverTimestamp()
            };

            if (id) {
                const itemRef = doc(db, 'menu', id);
                await updateDoc(itemRef, data);
                showToast(`Updated "${name}"`);
            } else {
                await addDoc(collection(db, 'menu'), data);
                showToast(`Added "${name}" to menu`);
            }
            closeMenuModal();
        } catch (error) {
            console.error('Error saving menu item:', error);
            showToast('Error saving item', 'fa-regular fa-circle-exclamation', 'text-red-400');
        } finally {
            menuSubmitBtn.disabled = false;
            menuSubmitBtn.textContent = id ? 'Update Item' : 'Save Item';
        }
    });
}

// ============================================================
// DELETE, TOGGLE, EDIT
// ============================================================
window.deleteItem = async function(itemId) {
    const item = allItems.find(i => i.id === itemId);
    if (!item) return;
    if (!confirm(`Are you sure you want to delete "${item.name}"? This cannot be undone.`)) return;
    try {
        await deleteDoc(doc(db, 'menu', itemId));
        showToast(`Deleted "${item.name}"`);
    } catch (error) {
        console.error('Error deleting item:', error);
        showToast('Error deleting item', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
};

window.toggleAvailability = async function(itemId, checked) {
    try {
        const itemRef = doc(db, 'menu', itemId);
        await updateDoc(itemRef, { available: checked });
        showToast(`Item ${checked ? 'enabled' : 'disabled'} successfully`);
    } catch (error) {
        console.error('Error updating availability:', error);
        showToast('Error updating availability', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
};

window.editItem = function(itemId) {
    openMenuModal(itemId);
};

// ============================================================
// HELPERS
// ============================================================
function formatCurrency(amount) {
    return `GH₵${parseFloat(amount || 0).toFixed(2)}`;
}

function getStatusBadge(status) {
    if (status === 'active') {
        return { class: 'badge-active', label: 'Active', dot: 'bg-green-500' };
    } else {
        return { class: 'badge-inactive', label: 'Inactive', dot: 'bg-red-500' };
    }
}

// ============================================================
// LOAD MENU ITEMS
// ============================================================
function loadMenuItems() {
    const q = query(collection(db, 'menu'), orderBy('name', 'asc'));
    onSnapshot(q, (snapshot) => {
        allItems = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            allItems.push({
                id: doc.id,
                ...data,
                price: data.price || 0,
                category: data.category || 'other',
                status: data.status || 'active',
                available: data.available !== undefined ? data.available : true,
                description: data.description || '',
                image: data.image || '',
                options: data.options || [],
                recipe: data.recipe || []
            });
        });
        applyFilters();
        updateMetrics();
    }, (error) => {
        console.error('Error loading menu:', error);
        if (tableBody) {
            tableBody.innerHTML = `<tr><td colspan="6" class="text-center text-red-500 py-8"><i class="fa-regular fa-circle-exclamation text-2xl mb-2 block"></i>Error loading menu. Please refresh.</td></tr>`;
        }
    });
}

// ============================================================
// APPLY FILTERS
// ============================================================
function applyFilters() {
    let filtered = [...allItems];
    const searchTerm = searchInput ? searchInput.value.toLowerCase().trim() : '';
    const category = categoryFilter ? categoryFilter.value : 'all';

    if (searchTerm) {
        filtered = filtered.filter(item =>
            item.name.toLowerCase().includes(searchTerm) ||
            (item.description && item.description.toLowerCase().includes(searchTerm))
        );
    }
    if (category !== 'all') {
        filtered = filtered.filter(item => item.category === category);
    }
    if (selectedCategory !== 'all') {
        filtered = filtered.filter(item => item.category === selectedCategory);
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
        tableBody.innerHTML = `<tr><td colspan="6" class="text-center text-gray-500 py-8"><i class="fa-regular fa-inbox text-3xl mb-2 block text-gray-300"></i>No menu items found</td></tr>`;
        updatePagination();
        return;
    }

    tableBody.innerHTML = pageItems.map(item => {
        const status = getStatusBadge(item.status);
        return `
            <tr class="hover:bg-gray-50 transition-colors group">
                <td class="px-4 py-3">
                    <div class="flex items-center">
                        <div class="flex-shrink-0 h-12 w-12 rounded-full overflow-hidden border border-gray-100">
                            ${item.image ? `<img alt="${item.name}" class="h-12 w-12 object-cover" src="${item.image}"/>` :
                            `<div class="h-12 w-12 bg-gray-100 flex items-center justify-center text-gray-400"><i class="fa-solid fa-utensils text-lg"></i></div>`}
                        </div>
                        <div class="ml-3">
                            <div class="text-sm font-semibold text-gray-900">${item.name}</div>
                            ${item.description ? `<div class="text-xs text-gray-500 mt-0.5 max-w-md truncate">${item.description}</div>` : ''}
                            ${item.options && item.options.length > 0 ? `<div class="text-xs text-gray-400 mt-0.5">${item.options.length} option(s)</div>` : ''}
                        </div>
                    </div>
                </td>
                <td class="px-4 py-3 text-center">
                    <span class="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-medium bg-orange-50 text-orange-700 border border-orange-100 capitalize">${item.category}</span>
                </td>
                <td class="px-4 py-3 text-sm font-semibold text-gray-900">${formatCurrency(item.price)}</td>
                <td class="px-4 py-3 text-center">
                    <span class="inline-flex items-center text-sm font-medium">
                        <span class="h-2 w-2 rounded-full ${status.dot} mr-2"></span>
                        <span class="${status.class} px-2 py-0.5 rounded-full text-xs font-medium">${status.label}</span>
                    </span>
                </td>
                <td class="px-4 py-3 text-center">
                    <div class="relative inline-block w-10 align-middle select-none transition duration-200 ease-in flex justify-center mx-auto">
                        <input class="toggle-checkbox absolute block w-5 h-5 rounded-full bg-white border-4 appearance-none cursor-pointer z-10 transition-transform duration-200 ease-in-out transform ${item.available ? 'translate-x-full border-emerald-500' : 'translate-x-0 border-gray-300'} top-0 left-0" id="toggle-${item.id}" type="checkbox" ${item.available ? 'checked' : ''} onchange="window.toggleAvailability('${item.id}', this.checked)"/>
                        <label class="toggle-label block overflow-hidden h-5 rounded-full ${item.available ? 'bg-emerald-500' : 'bg-gray-300'} cursor-pointer w-10 transition-colors duration-200 ease-in-out" for="toggle-${item.id}"></label>
                    </div>
                </td>
                <td class="px-4 py-3 text-right whitespace-nowrap text-sm font-medium">
                    <div class="flex items-center justify-end space-x-2">
                        <button onclick="window.editItem('${item.id}')" class="inline-flex items-center px-3 py-1.5 border border-yum-yellow text-yum-yellow bg-yellow-50/50 hover:bg-yellow-50 rounded-lg text-sm font-medium transition-colors">
                            <i class="fa-regular fa-pen-to-square mr-1.5"></i> Edit
                        </button>
                        <button onclick="window.deleteItem('${item.id}')" class="p-1.5 text-gray-400 hover:text-red-600 rounded-lg hover:bg-red-50 transition-colors border border-transparent hover:border-red-200">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </div>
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
        pagesHtml += `<button onclick="window.goToPage(${i})" class="w-8 h-8 flex items-center justify-center rounded ${i === currentPage ? 'bg-yum-yellow text-black font-medium' : 'border border-gray-200 text-gray-700 hover:bg-gray-50'} text-sm">${i}</button>`;
    }
    pageNumbers.innerHTML = pagesHtml;
    if (prevPageBtn) prevPageBtn.disabled = currentPage === 1;
    if (nextPageBtn) nextPageBtn.disabled = currentPage === totalPages || totalPages === 0;
}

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
// UPDATE METRICS
// ============================================================
function updateMetrics() {
    const total = allItems.length;
    const active = allItems.filter(item => item.status === 'active').length;
    const inactive = allItems.filter(item => item.status === 'inactive').length;
    const categories = new Set(allItems.map(item => item.category)).size;
    if (totalItemsEl) totalItemsEl.textContent = total;
    if (activeCountEl) activeCountEl.textContent = active;
    if (inactiveCountEl) inactiveCountEl.textContent = inactive;
    if (categoryCountEl) categoryCountEl.textContent = categories;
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
                userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=6B1012&color=fff`;
            }
            const dropdownUserName = document.getElementById('dropdownUserName');
            const dropdownUserEmail = document.getElementById('dropdownUserEmail');
            if (dropdownUserName) dropdownUserName.textContent = displayName;
            if (dropdownUserEmail) dropdownUserEmail.textContent = data.email || '';
            return data.role;
        } else {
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
                    userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=6B1012&color=fff`;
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
// EXPOSE LOGOUT (Use performLogout)
// ============================================================
window.handleLogout = performLogout; // 🔥 REPLACE local handleLogout

// ============================================================
// INIT MENU
// ============================================================
export function initMenu() {
    setupDropdowns();

    // 1. Attach "Add Menu Item" button
    const addMenuItemBtn = document.getElementById('addMenuItemBtn');
    if (addMenuItemBtn) {
        addMenuItemBtn.addEventListener('click', () => openMenuModal());
    }

    // 2. Attach "Add Option" and "Add Recipe" buttons with retry
    function attachButtonListeners() {
        const optionBtn = document.getElementById('addOptionSimpleBtn');
        const recipeBtn = document.getElementById('addRecipeRowBtn');

        if (optionBtn) {
            optionBtn.addEventListener('click', addSimpleOptionRow);
            console.log('✅ Add Option button attached');
        } else {
            console.warn('⚠️ Add Option button not found – retrying in 500ms');
            setTimeout(attachButtonListeners, 500);
        }

        if (recipeBtn) {
            recipeBtn.addEventListener('click', addRecipeRow);
            console.log('✅ Add Recipe button attached');
        } else {
            console.warn('⚠️ Add Recipe button not found – retrying in 500ms');
            setTimeout(attachButtonListeners, 500);
        }
    }

    // Try attaching immediately, then retry if needed
    attachButtonListeners();

    // 3. Search & filter
    if (searchInput) {
        searchInput.addEventListener('input', applyFilters);
    }
    if (categoryFilter) {
        categoryFilter.addEventListener('change', applyFilters);
    }

    // 4. Category tabs
    document.querySelectorAll('.category-tab').forEach(tab => {
        tab.addEventListener('click', function() {
            document.querySelectorAll('.category-tab').forEach(t => t.classList.remove('active'));
            this.classList.add('active');
            selectedCategory = this.dataset.category;
            applyFilters();
        });
    });

    // 5. Logout buttons (use performLogout directly)
    document.getElementById('logoutBtn')?.addEventListener('click', function() {
        if (confirm('Are you sure you want to logout?')) {
            performLogout(); // 🔥 USE performLogout
        }
    });
    document.getElementById('logoutDropdownBtn')?.addEventListener('click', function() {
        if (confirm('Are you sure you want to logout?')) {
            performLogout(); // 🔥 USE performLogout
        }
    });

    // 6. Auto-logout
    initAutoLogout();

    // 7. Load stock items
    loadStockItems();

    // 8. Auth listener
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            console.log('✅ Menu: User authenticated:', user.email);
            await loadUserProfile(user.uid);
            loadMenuItems();
        } else {
            console.log('⚠️ Menu: Not authenticated, redirecting to login...');
            window.location.href = 'index.html';
        }
    });

    console.log('✅ Menu module loaded');
}