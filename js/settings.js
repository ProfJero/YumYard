// js/settings.js
import { auth, db } from './firebase-config.js';
import {
    onAuthStateChanged,
    signOut,
    updatePassword,
    reauthenticateWithCredential,
    EmailAuthProvider,
    sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {
    doc,
    getDoc,
    setDoc,
    updateDoc,
    collection,
    query,
    where,
    getDocs,
    onSnapshot,
    serverTimestamp,
    addDoc,
    orderBy,
    limit
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { performLogout } from './auto-logout.js';

// ============================================================
// DOM REFERENCES (with null checks)
// ============================================================
const loadingSettings = document.getElementById('loadingSettings');
const settingsPanels = document.getElementById('settingsPanels');

// Business Profile
const businessName = document.getElementById('businessName');
const phoneNumber = document.getElementById('phoneNumber');
const emailAddress = document.getElementById('emailAddress');
const businessLocation = document.getElementById('businessLocation');
const businessLogo = document.getElementById('businessLogo');

// Sales Settings
const paymentMethod = document.getElementById('paymentMethod');
const currency = document.getElementById('currency');
const autoPrint = document.getElementById('autoPrint');
const showLogo = document.getElementById('showLogo');

// Inventory Settings
const lowStockThreshold = document.getElementById('lowStockThreshold');
const alertStock = document.getElementById('alertStock');
const showOutOfStock = document.getElementById('showOutOfStock');

// Packaging
const packagingTypesContainer = document.getElementById('packagingTypesContainer');
const addPackagingTypeBtn = document.getElementById('addPackagingTypeBtn');
const savePackagingBtn = document.getElementById('savePackagingBtn');
const packagingDineIn = document.getElementById('packagingDineIn');

// Account
const profileName = document.getElementById('profileName');
const profileEmail = document.getElementById('profileEmail');
const profileAvatar = document.getElementById('profileAvatar');

// Staff
const staffList = document.getElementById('staffList');
const addStaffBtn = document.getElementById('addStaffBtn');
const staffModal = document.getElementById('staffModal');
const staffForm = document.getElementById('staffForm');
const modalTitle = document.getElementById('modalTitle');
const staffUidInput = document.getElementById('staffUid');
const staffEmailInput = document.getElementById('staffEmail');
const staffUsernameInput = document.getElementById('staffUsername');
const staffDisplayNameInput = document.getElementById('staffDisplayName');
const staffPasswordInput = document.getElementById('staffPassword');
const staffActiveToggle = document.getElementById('staffActive');
const generatePasswordBtn = document.getElementById('generatePasswordBtn');
const cancelStaffBtn = document.getElementById('cancelStaffBtn');
const submitStaffBtn = document.getElementById('submitStaffBtn');

// Expected Start Time Modal
const expectedTimeModal = document.getElementById('expectedTimeModal');
const expectedTimeStaffName = document.getElementById('expectedTimeStaffName');
const expectedTimeInput = document.getElementById('expectedTimeInput');
const saveExpectedTimeBtn = document.getElementById('saveExpectedTimeBtn');
const cancelExpectedTimeBtn = document.getElementById('cancelExpectedTimeBtn');

// Audit Log – SAFE REFERENCES with null checks
const auditLogList = document.getElementById('auditLogList');
const auditLogPagination = document.getElementById('auditLogPagination');
const auditLogPrev = document.getElementById('auditLogPrev');
const auditLogNext = document.getElementById('auditLogNext');
const auditLogPageInfo = document.getElementById('auditLogPageInfo');
const auditLogRowsPerPage = document.getElementById('auditLogRowsPerPage');
const refreshAuditLogBtn = document.getElementById('refreshAuditLogBtn');

// Auto Logout
const scheduleContainer = document.getElementById('scheduleContainer');
const addScheduleBtn = document.getElementById('addScheduleBtn');
const saveSchedulesBtn = document.getElementById('saveSchedulesBtn');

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
// LOAD SETTINGS
// ============================================================
async function loadSettings(uid) {
    try {
        const docRef = doc(db, 'config', 'settings');
        const docSnap = await getDoc(docRef);

        if (docSnap.exists()) {
            const data = docSnap.data();
            businessName.value = data.businessName || 'Yum Yard';
            phoneNumber.value = data.phoneNumber || '054 460 3124';
            emailAddress.value = data.emailAddress || 'yumyardeats@gmail.com';
            businessLocation.value = data.businessLocation || 'Abura, Science Taxi Rank Exit, Central Region, Ghana';
            if (data.logoUrl) businessLogo.src = data.logoUrl;

            paymentMethod.value = data.paymentMethod || 'cash';
            currency.value = data.currency || 'GHS';
            autoPrint.checked = data.autoPrint !== undefined ? data.autoPrint : true;
            showLogo.checked = data.showLogo !== undefined ? data.showLogo : false;

            lowStockThreshold.value = data.lowStockThreshold || 5;
            alertStock.checked = data.alertStock !== undefined ? data.alertStock : true;
            showOutOfStock.checked = data.showOutOfStock !== undefined ? data.showOutOfStock : true;

            if (data.packagingTypes) renderPackagingTypes(data.packagingTypes);
            else renderPackagingTypes([]);
            if (data.packagingDineIn !== undefined) packagingDineIn.checked = data.packagingDineIn;

            if (data.logoutSchedules && data.logoutSchedules.length > 0) {
                renderSchedules(data.logoutSchedules);
            } else {
                renderSchedules([{ id: Date.now().toString(), time: '22:00', date: '', enabled: true, targetStaff: 'all' }]);
            }
        }

        if (loadingSettings) loadingSettings.style.display = 'none';
        if (settingsPanels) settingsPanels.style.display = 'block';
    } catch (error) {
        console.error('Error loading settings:', error);
        if (loadingSettings) loadingSettings.style.display = 'none';
        if (settingsPanels) settingsPanels.style.display = 'block';
        showToast('Error loading settings', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
}

// ============================================================
// SAVE SETTINGS (existing)
// ============================================================
async function saveSettings(section) {
    try {
        const docRef = doc(db, 'config', 'settings');
        const data = {};

        if (!section || section === 'business') {
            data.businessName = businessName.value;
            data.phoneNumber = phoneNumber.value;
            data.emailAddress = emailAddress.value;
            data.businessLocation = businessLocation.value;
        }
        if (!section || section === 'sales') {
            data.paymentMethod = paymentMethod.value;
            data.currency = currency.value;
            data.autoPrint = autoPrint.checked;
            data.showLogo = showLogo.checked;
        }
        if (!section || section === 'inventory') {
            data.lowStockThreshold = parseInt(lowStockThreshold.value) || 5;
            data.alertStock = alertStock.checked;
            data.showOutOfStock = showOutOfStock.checked;
        }

        await setDoc(docRef, data, { merge: true });
        showToast('Settings saved successfully!');
    } catch (error) {
        console.error('Error saving settings:', error);
        showToast('Error saving settings', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
}

// ============================================================
// PACKAGING SETTINGS
// ============================================================
function renderPackagingTypes(types) {
    if (!packagingTypesContainer) return;
    packagingTypesContainer.innerHTML = '';
    if (!types || types.length === 0) {
        types = [{ id: Date.now().toString(), name: 'Aluminium', cost: 1.50, minPrice: 0, maxPrice: 79.99 }];
    }
    types.forEach((type, index) => {
        const div = document.createElement('div');
        div.className = 'flex flex-col sm:flex-row items-start sm:items-center gap-3 p-3 border border-gray-200 rounded-lg bg-gray-50 mb-2';
        div.innerHTML = `
            <div class="flex-1 w-full">
                <label class="block text-xs font-medium text-gray-600 mb-1">Name</label>
                <input type="text" class="pkg-name w-full border border-gray-300 rounded px-2 py-1 text-sm" placeholder="e.g. Aluminium" value="${type.name || ''}" />
            </div>
            <div class="flex-1 w-full">
                <label class="block text-xs font-medium text-gray-600 mb-1">Cost (GH₵)</label>
                <input type="number" step="0.01" class="pkg-cost w-full border border-gray-300 rounded px-2 py-1 text-sm" placeholder="0.00" value="${type.cost || 0}" />
            </div>
            <div class="flex-1 w-full">
                <label class="block text-xs font-medium text-gray-600 mb-1">Min Price</label>
                <input type="number" step="0.01" class="pkg-min w-full border border-gray-300 rounded px-2 py-1 text-sm" placeholder="0" value="${type.minPrice || 0}" />
            </div>
            <div class="flex-1 w-full">
                <label class="block text-xs font-medium text-gray-600 mb-1">Max Price</label>
                <input type="number" step="0.01" class="pkg-max w-full border border-gray-300 rounded px-2 py-1 text-sm" placeholder="∞" value="${type.maxPrice || ''}" />
            </div>
            <button type="button" class="remove-pkg-btn text-red-400 hover:text-red-600 transition px-2 py-1 rounded flex-shrink-0 mt-2 sm:mt-0">
                <i class="fa-regular fa-trash-can"></i>
            </button>
            <input type="hidden" class="pkg-id" value="${type.id || Date.now() + index}" />
        `;
        packagingTypesContainer.appendChild(div);
    });

    document.querySelectorAll('.remove-pkg-btn').forEach(btn => {
        btn.addEventListener('click', function() {
            const row = this.closest('.flex');
            if (row) row.remove();
        });
    });
}

function getPackagingTypesFromUI() {
    const rows = packagingTypesContainer?.querySelectorAll('.flex') || [];
    const types = [];
    rows.forEach(row => {
        const name = row.querySelector('.pkg-name')?.value.trim();
        const cost = parseFloat(row.querySelector('.pkg-cost')?.value) || 0;
        const minPrice = parseFloat(row.querySelector('.pkg-min')?.value) || 0;
        const maxPrice = parseFloat(row.querySelector('.pkg-max')?.value) || null;
        const id = row.querySelector('.pkg-id')?.value || Date.now().toString();
        if (name) {
            types.push({ id, name, cost, minPrice, maxPrice });
        }
    });
    return types;
}

function addPackagingTypeRow() {
    const types = getPackagingTypesFromUI();
    types.push({ id: Date.now().toString(), name: '', cost: 0, minPrice: 0, maxPrice: null });
    renderPackagingTypes(types);
}

async function savePackagingSettings() {
    try {
        const types = getPackagingTypesFromUI();
        if (types.length === 0) {
            showToast('Please add at least one packaging type', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        const dineInEnabled = packagingDineIn.checked;
        const docRef = doc(db, 'config', 'settings');
        await setDoc(docRef, {
            packagingTypes: types,
            packagingDineIn: dineInEnabled
        }, { merge: true });
        showToast('Packaging settings saved successfully!');
    } catch (error) {
        console.error('Error saving packaging settings:', error);
        showToast('Error saving packaging settings', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
}

// ============================================================
// AUTO LOGOUT SCHEDULES (with staff dropdown)
// ============================================================
let staffListForSchedule = [];

function renderSchedules(schedules) {
    if (!scheduleContainer) return;
    scheduleContainer.innerHTML = '';
    schedules.forEach((schedule, index) => {
        const div = document.createElement('div');
        div.className = 'flex flex-col sm:flex-row items-start sm:items-center gap-3 p-3 border border-gray-200 rounded-lg bg-gray-50';
        div.innerHTML = `
            <div class="flex-1 w-full">
                <label class="block text-xs font-medium text-gray-600 mb-1">Time (24h)</label>
                <input type="time" class="schedule-time w-full border border-gray-300 rounded-lg px-3 py-1.5 focus:ring-yum-yellow focus:border-yum-yellow" value="${schedule.time || '22:00'}" />
            </div>
            <div class="flex-1 w-full">
                <label class="block text-xs font-medium text-gray-600 mb-1">Date (optional)</label>
                <input type="date" class="schedule-date w-full border border-gray-300 rounded-lg px-3 py-1.5 focus:ring-yum-yellow focus:border-yum-yellow" value="${schedule.date || ''}" />
            </div>
            <div class="flex-1 w-full">
                <label class="block text-xs font-medium text-gray-600 mb-1">Staff</label>
                <select class="schedule-staff w-full border border-gray-300 rounded-lg px-3 py-1.5 focus:ring-yum-yellow focus:border-yum-yellow">
                    <option value="all" ${schedule.targetStaff === 'all' ? 'selected' : ''}>All Staff</option>
                    ${staffListForSchedule.map(staff => `<option value="${staff.uid}" ${staff.uid === schedule.targetStaff ? 'selected' : ''}>${staff.name}</option>`).join('')}
                </select>
            </div>
            <div class="flex items-center gap-2 pt-2 sm:pt-0">
                <input type="checkbox" class="schedule-enabled h-4 w-4 text-yum-yellow focus:ring-yum-yellow border-gray-300 rounded" ${schedule.enabled !== false ? 'checked' : ''} />
                <label class="text-xs text-gray-600">Active</label>
                <button type="button" class="remove-schedule-btn text-red-400 hover:text-red-600 transition px-2 py-1 rounded">
                    <i class="fa-regular fa-trash-can"></i>
                </button>
            </div>
            <input type="hidden" class="schedule-id" value="${schedule.id || Date.now() + index}" />
        `;
        scheduleContainer.appendChild(div);
    });

    document.querySelectorAll('.remove-schedule-btn').forEach(btn => {
        btn.addEventListener('click', function() {
            const row = this.closest('.flex');
            if (row) row.remove();
        });
    });
}

function getSchedulesFromUI() {
    const rows = scheduleContainer?.querySelectorAll('.flex') || [];
    const schedules = [];
    rows.forEach(row => {
        const time = row.querySelector('.schedule-time')?.value || '';
        const date = row.querySelector('.schedule-date')?.value || '';
        const enabled = row.querySelector('.schedule-enabled')?.checked || false;
        const id = row.querySelector('.schedule-id')?.value || Date.now().toString();
        const targetStaff = row.querySelector('.schedule-staff')?.value || 'all';
        if (time) {
            schedules.push({ id, time, date, enabled, targetStaff });
        }
    });
    return schedules;
}

async function saveLogoutSchedules() {
    try {
        const schedules = getSchedulesFromUI();
        if (schedules.length === 0) {
            showToast('Please add at least one schedule', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        const docRef = doc(db, 'config', 'settings');
        await setDoc(docRef, { logoutSchedules: schedules }, { merge: true });
        showToast('Logout schedules saved successfully!');
    } catch (error) {
        console.error('Error saving schedules:', error);
        showToast('Error saving schedules', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
}

function addScheduleRow() {
    const schedules = getSchedulesFromUI();
    schedules.push({
        id: Date.now().toString(),
        time: '22:00',
        date: '',
        enabled: true,
        targetStaff: 'all'
    });
    renderSchedules(schedules);
}

function populateStaffDropdowns() {
    const selects = document.querySelectorAll('.schedule-staff');
    selects.forEach(select => {
        const currentVal = select.value;
        select.innerHTML = '<option value="all">All Staff</option>' +
            staffListForSchedule.map(s => `<option value="${s.uid}">${s.name}</option>`).join('');
        if (currentVal) select.value = currentVal;
    });
}

// ============================================================
// STAFF MANAGEMENT
// ============================================================
let allStaffData = [];
let editingExpectedUid = null;

function loadStaffList() {
    const q = query(collection(db, 'users'), where('role', '==', 'staff'));
    onSnapshot(q, (snapshot) => {
        allStaffData = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            allStaffData.push({
                id: doc.id,
                ...data,
                uid: doc.id
            });
        });
        // Update staff list for schedule dropdown
        staffListForSchedule = allStaffData.map(s => ({ uid: s.uid, name: s.displayName || s.username || 'Unknown' }));
        staffListForSchedule.sort((a, b) => a.name.localeCompare(b.name));
        populateStaffDropdowns();

        // 🔥 After staff data is loaded, reload audit log (if admin)
        if (window._yumUserRole === 'admin') {
            loadAuditLog(1);
        }

        if (snapshot.empty) {
            staffList.innerHTML = `
                <div class="text-center text-gray-500 py-8">
                    <i class="fa-regular fa-user-slash text-3xl mb-3 block"></i>
                    <p class="text-sm font-medium">No staff members found</p>
                    <p class="text-xs mt-1">Click "Add Staff" to create a new staff account.</p>
                </div>
            `;
            return;
        }
        let html = `<div class="overflow-x-auto"><table class="w-full text-sm"><thead class="text-left text-gray-500 border-b border-gray-200"><tr>
            <th class="pb-2 font-medium">Staff</th>
            <th class="pb-2 font-medium hidden sm:table-cell">Last Login</th>
            <th class="pb-2 font-medium hidden md:table-cell">Expected Start</th>
            <th class="pb-2 font-medium hidden md:table-cell">Attendance</th>
            <th class="pb-2 font-medium">Status</th>
            <th class="pb-2 font-medium text-right">Actions</th>
        </tr></thead><tbody>`;
        snapshot.forEach(docSnap => {
            const data = docSnap.data();
            const uid = docSnap.id;
            const name = data.displayName || data.username || 'Unknown';
            const isActive = data.isActive !== false;
            const statusColor = isActive ? 'text-green-600' : 'text-red-600';
            const statusText = isActive ? 'Active' : 'Inactive';
            const statusIcon = isActive ? 'fa-circle-check' : 'fa-circle-xmark';
            // Last Login
            let lastLogin = 'Never';
            if (data.lastLogin) {
                try {
                    const date = data.lastLogin.toDate ? data.lastLogin.toDate() : new Date(data.lastLogin);
                    lastLogin = date.toLocaleString();
                } catch(e) { lastLogin = 'Invalid Date'; }
            }
            // Expected Start Time
            const expectedStart = data.expectedStartTime || 'Not set';
            // Attendance Status
            let attendance = '—';
            let attendanceColor = 'text-gray-500';
            if (data.lastLogin && data.expectedStartTime) {
                try {
                    const loginDate = data.lastLogin.toDate ? data.lastLogin.toDate() : new Date(data.lastLogin);
                    const expectedParts = data.expectedStartTime.split(':');
                    const expectedDate = new Date(loginDate);
                    expectedDate.setHours(parseInt(expectedParts[0]), parseInt(expectedParts[1]), 0, 0);
                    const diffMs = loginDate - expectedDate;
                    const diffMin = diffMs / (1000 * 60);
                    if (diffMin < -10) {
                        attendance = 'Early';
                        attendanceColor = 'text-blue-600';
                    } else if (diffMin <= 10) {
                        attendance = 'On Time';
                        attendanceColor = 'text-green-600';
                    } else {
                        attendance = 'Late';
                        attendanceColor = 'text-red-600';
                    }
                } catch(e) { attendance = '—'; }
            }
            html += `
                <tr class="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                    <td class="py-3 flex items-center gap-3">
                        <img class="w-8 h-8 rounded-full object-cover" src="https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=7A1315&color=fff" alt="Avatar"/>
                        <span class="font-medium truncate max-w-[120px]">${name}</span>
                    </td>
                    <td class="py-3 hidden sm:table-cell text-gray-600 text-xs">${lastLogin}</td>
                    <td class="py-3 hidden md:table-cell text-gray-600 text-xs">
                        ${expectedStart}
                        <button class="edit-expected-btn ml-1 text-yum-yellow hover:text-yellow-500 text-xs" data-uid="${uid}" data-name="${name}" data-time="${expectedStart}">
                            <i class="fa-regular fa-pen-to-square"></i>
                        </button>
                    </td>
                    <td class="py-3 hidden md:table-cell text-xs ${attendanceColor} font-medium">${attendance}</td>
                    <td class="py-3">
                        <span class="inline-flex items-center gap-1 text-xs font-medium ${statusColor}">
                            <i class="fa-regular ${statusIcon}"></i> ${statusText}
                        </span>
                    </td>
                    <td class="py-3 text-right">
                        <div class="flex items-center justify-end gap-1 flex-wrap">
                            <button class="toggle-status-btn text-xs bg-gray-100 hover:bg-gray-200 px-2 py-1 rounded transition" data-uid="${uid}" data-active="${isActive}">
                                <i class="fa-regular ${isActive ? 'fa-pause' : 'fa-play'}"></i> ${isActive ? 'Deactivate' : 'Activate'}
                            </button>
                            <button class="force-logout-btn text-xs text-red-500 hover:bg-red-50 px-2 py-1 rounded transition" data-uid="${uid}">
                                <i class="fa-solid fa-right-from-bracket"></i> Logout
                            </button>
                            <button class="reset-password-btn text-xs text-blue-500 hover:bg-blue-50 px-2 py-1 rounded transition" data-uid="${uid}" data-email="${data.email || ''}">
                                <i class="fa-regular fa-envelope"></i> Reset
                            </button>
                            <button class="delete-staff-btn text-xs text-red-600 hover:bg-red-50 px-2 py-1 rounded transition" data-uid="${uid}" data-name="${name}">
                                <i class="fa-regular fa-trash-can"></i>
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        });
        html += '</tbody></table></div>';
        staffList.innerHTML = html;

        // Attach event listeners
        document.querySelectorAll('.toggle-status-btn').forEach(btn => {
            btn.addEventListener('click', async function() {
                const uid = this.dataset.uid;
                const currentActive = this.dataset.active === 'true';
                await toggleStaffStatus(uid, !currentActive);
            });
        });

        document.querySelectorAll('.force-logout-btn').forEach(btn => {
            btn.addEventListener('click', async function() {
                const uid = this.dataset.uid;
                if (confirm('Force logout this staff member?')) {
                    await forceLogoutStaff(uid);
                }
            });
        });

        document.querySelectorAll('.reset-password-btn').forEach(btn => {
            btn.addEventListener('click', async function() {
                const email = this.dataset.email;
                if (email) {
                    if (confirm(`Send password reset email to ${email}?`)) {
                        await resetStaffPassword(email);
                    }
                } else {
                    showToast('No email address on file', 'fa-regular fa-circle-exclamation', 'text-red-400');
                }
            });
        });

        document.querySelectorAll('.delete-staff-btn').forEach(btn => {
            btn.addEventListener('click', async function() {
                const uid = this.dataset.uid;
                const name = this.dataset.name;
                if (confirm(`Delete staff member "${name}"? This cannot be undone.`)) {
                    await deleteStaff(uid);
                }
            });
        });

        document.querySelectorAll('.edit-expected-btn').forEach(btn => {
            btn.addEventListener('click', function() {
                const uid = this.dataset.uid;
                const name = this.dataset.name;
                const currentTime = this.dataset.time;
                openExpectedTimeModal(uid, name, currentTime);
            });
        });

    }, (error) => {
        console.error('Error loading staff:', error);
        staffList.innerHTML = `
            <div class="text-center text-red-500 py-6">
                <i class="fa-regular fa-circle-exclamation text-xl mb-2 block"></i>
                Error loading staff.
            </div>
        `;
    });
}

// ============================================================
// EXPECTED START TIME MODAL
// ============================================================
function openExpectedTimeModal(uid, name, currentTime) {
    editingExpectedUid = uid;
    expectedTimeStaffName.textContent = name;
    expectedTimeInput.value = (currentTime !== 'Not set' && currentTime !== '—') ? currentTime : '09:00';
    expectedTimeModal.classList.add('flex');
    expectedTimeModal.classList.remove('hidden');
    expectedTimeModal.style.display = 'flex';
}

function closeExpectedTimeModal() {
    expectedTimeModal.classList.remove('flex');
    expectedTimeModal.classList.add('hidden');
    expectedTimeModal.style.display = 'none';
    editingExpectedUid = null;
}

document.getElementById('cancelExpectedTimeBtn').addEventListener('click', closeExpectedTimeModal);
expectedTimeModal.addEventListener('click', function(e) {
    if (e.target === this) closeExpectedTimeModal();
});

document.getElementById('saveExpectedTimeBtn').addEventListener('click', async function() {
    const time = expectedTimeInput.value;
    if (!time) {
        showToast('Please select a time', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    if (!editingExpectedUid) return;
    try {
        await updateDoc(doc(db, 'users', editingExpectedUid), {
            expectedStartTime: time,
            updatedAt: serverTimestamp()
        });
        showToast('Expected start time updated successfully!');
        closeExpectedTimeModal();
        // Refresh staff list
        loadStaffList(); // Refresh (snapshot will update)
    } catch (error) {
        console.error('Error updating expected time:', error);
        showToast('Error updating expected time', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
});

// ============================================================
// AUDIT LOG - MONITORING (with pagination, staff only, SAFE)
// ============================================================
let auditLogPage = 1;
let auditLogLimit = 20;
let auditLogTotal = 0;

function loadAuditLog(page = 1) {
    // 🔥 SAFETY: exit if the audit log container is missing
    if (!auditLogList) {
        console.warn('⚠️ auditLogList element not found in DOM');
        return;
    }

    auditLogPage = page;
    const limitVal = parseInt(auditLogRowsPerPage?.value) || 20;
    auditLogLimit = limitVal;

    // Get staff uids
    const staffUids = allStaffData.map(s => s.uid);
    if (staffUids.length === 0) {
        auditLogList.innerHTML = `
            <div class="text-center text-gray-500 py-6">
                <i class="fa-regular fa-clock text-2xl mb-2 block"></i>
                <span class="text-sm">No staff members found.</span>
            </div>
        `;
        if (auditLogPagination) auditLogPagination.style.display = 'none';
        return;
    }

    // Query all audit logs
    const q = query(collection(db, 'auditLog'), orderBy('timestamp', 'desc'));
    onSnapshot(q, (snapshot) => {
        const allLogs = [];
        snapshot.forEach(doc => {
            const data = doc.data();
            if (staffUids.includes(data.userId)) {
                allLogs.push({
                    id: doc.id,
                    ...data,
                    timestamp: data.timestamp?.toDate?.() || new Date(data.timestamp)
                });
            }
        });
        auditLogTotal = allLogs.length;
        const start = (page - 1) * limitVal;
        const end = Math.min(start + limitVal, allLogs.length);
        const pageItems = allLogs.slice(start, end);

        if (pageItems.length === 0) {
            auditLogList.innerHTML = `
                <div class="text-center text-gray-500 py-6">
                    <i class="fa-regular fa-clock text-2xl mb-2 block"></i>
                    <span class="text-sm">No activity recorded yet.</span>
                </div>
            `;
            if (auditLogPagination) auditLogPagination.style.display = 'none';
            return;
        }

        let html = `<div class="space-y-2 max-h-64 overflow-y-auto">`;
        pageItems.forEach(log => {
            const time = log.timestamp ? log.timestamp.toLocaleString() : 'Unknown';
            const name = log.displayName || log.username || 'Unknown';
            const action = log.action || 'login';
            const icon = action === 'login' ? 'fa-arrow-right-to-bracket' : 'fa-arrow-right-from-bracket';
            const color = action === 'login' ? 'text-green-600' : 'text-red-600';
            const bgColor = action === 'login' ? 'bg-green-50' : 'bg-red-50';
            html += `
                <div class="flex items-center gap-3 p-2 ${bgColor} rounded-lg">
                    <div class="w-8 h-8 rounded-full bg-gray-200 flex items-center justify-center text-gray-600 shrink-0">
                        <i class="fa-solid ${icon} text-xs"></i>
                    </div>
                    <div class="flex-1 min-w-0">
                        <p class="font-medium text-xs truncate">${name}</p>
                        <p class="text-[10px] text-gray-500">${time}</p>
                    </div>
                    <span class="text-xs font-medium ${color}">${action}</span>
                </div>
            `;
        });
        html += '</div>';
        auditLogList.innerHTML = html;

        // Update pagination controls (only if elements exist)
        if (auditLogPagination) {
            const totalPages = Math.ceil(auditLogTotal / limitVal);
            if (auditLogPageInfo) auditLogPageInfo.textContent = `Page ${page} of ${totalPages}`;
            if (auditLogPrev) auditLogPrev.disabled = page <= 1;
            if (auditLogNext) auditLogNext.disabled = page >= totalPages;
            auditLogPagination.style.display = 'flex';
        }
    }, (error) => {
        console.error('Error loading audit log:', error);
        auditLogList.innerHTML = `
            <div class="text-center text-red-500 py-4 text-sm">
                <i class="fa-regular fa-circle-exclamation text-xl block mb-2"></i>
                Error loading activity log. 
                <button id="retryAuditLogBtn" class="mt-2 text-burgundy underline hover:no-underline">Retry</button>
            </div>
        `;
        // Attach retry handler
        document.getElementById('retryAuditLogBtn')?.addEventListener('click', () => {
            loadAuditLog(auditLogPage);
        });
    });
}

function refreshAuditLog() {
    if (!auditLogList) {
        showToast('Activity log panel not found', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    loadAuditLog(1);
    showToast('Refreshing activity log...', 'fa-regular fa-spinner fa-spin', 'text-blue-400');
    setTimeout(() => {
        showToast('Activity log refreshed!', 'fa-regular fa-circle-check', 'text-emerald-400');
    }, 1000);
}

// Pagination controls (with null checks)
if (auditLogPrev) {
    auditLogPrev.addEventListener('click', () => {
        if (auditLogPage > 1) loadAuditLog(auditLogPage - 1);
    });
}
if (auditLogNext) {
    auditLogNext.addEventListener('click', () => {
        const totalPages = Math.ceil(auditLogTotal / auditLogLimit);
        if (auditLogPage < totalPages) loadAuditLog(auditLogPage + 1);
    });
}
if (auditLogRowsPerPage) {
    auditLogRowsPerPage.addEventListener('change', () => {
        loadAuditLog(1);
    });
}

// ============================================================
// STAFF ACTIONS
// ============================================================
async function toggleStaffStatus(uid, newStatus) {
    try {
        await updateDoc(doc(db, 'users', uid), { isActive: newStatus });
        showToast(`Staff ${newStatus ? 'activated' : 'deactivated'} successfully!`);
    } catch (error) {
        console.error('Error toggling status:', error);
        showToast('Error updating status', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
}

async function forceLogoutStaff(uid) {
    try {
        const newToken = 'force_' + Math.random().toString(36).substring(2, 15);
        await updateDoc(doc(db, 'users', uid), { sessionToken: newToken });
        showToast('Staff logged out successfully!');
    } catch (error) {
        console.error('Error forcing logout:', error);
        showToast('Error logging out staff', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
}

async function resetStaffPassword(email) {
    try {
        await sendPasswordResetEmail(auth, email);
        showToast(`Password reset email sent to ${email}`);
    } catch (error) {
        console.error('Error sending reset email:', error);
        showToast('Error sending reset email', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
}

async function deleteStaff(uid) {
    try {
        await updateDoc(doc(db, 'users', uid), {
            isActive: false,
            sessionToken: 'deleted_' + Date.now()
        });
        showToast('Staff deactivated successfully');
    } catch (error) {
        console.error('Error deleting staff:', error);
        showToast('Error deleting staff', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
}

// ============================================================
// ADD STAFF (REST API)
// ============================================================
function generatePassword(length = 10) {
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*';
    let password = '';
    for (let i = 0; i < length; i++) {
        password += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return password;
}

function openStaffModal(uid = null) {
    if (uid) {
        showToast('Edit feature coming soon', 'fa-regular fa-circle-info', 'text-blue-400');
        return;
    }
    modalTitle.textContent = 'Add Staff';
    staffUidInput.value = '';
    staffEmailInput.value = '';
    staffUsernameInput.value = '';
    staffDisplayNameInput.value = '';
    staffPasswordInput.value = '';
    staffActiveToggle.checked = true;
    submitStaffBtn.textContent = 'Add Staff';
    submitStaffBtn.dataset.mode = 'add';
    staffModal.classList.remove('hidden');
    staffModal.classList.add('flex');
    staffEmailInput.focus();
}

function closeStaffModal() {
    staffModal.classList.add('hidden');
    staffModal.classList.remove('flex');
    staffForm.reset();
}

async function handleStaffSubmit(e) {
    e.preventDefault();
    const email = staffEmailInput.value.trim();
    const username = staffUsernameInput.value.trim();
    const displayName = staffDisplayNameInput.value.trim();
    const password = staffPasswordInput.value.trim();
    const isActive = staffActiveToggle.checked;

    if (!email || !username || !displayName || !password) {
        showToast('All fields are required', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    if (password.length < 6) {
        showToast('Password must be at least 6 characters', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
        showToast('Username must be 3-20 letters, numbers, or underscore', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return;
    }

    submitStaffBtn.disabled = true;
    submitStaffBtn.innerHTML = '<span class="loader-spinner loader-spinner-sm"></span> Creating...';

    try {
        const response = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: email,
                    password: password,
                    returnSecureToken: false
                })
            }
        );
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to create user');
        }

        const uid = data.localId;
        const userData = {
            uid: uid,
            email: email,
            username: username,
            displayName: displayName,
            role: 'staff',
            isActive: isActive,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            failedAttempts: 0,
            lastAttempt: null,
            lockedUntil: null,
            sessionToken: null,
            sessionValidUntil: null,
            lastLogin: null,
            loginCount: 0,
            expectedStartTime: null
        };
        await setDoc(doc(db, 'users', uid), userData);
        await setDoc(doc(db, 'usernames', username), { uid: uid, email: email });

        showToast(`Staff "${displayName}" created successfully!`);
        closeStaffModal();
    } catch (error) {
        console.error('Error adding staff:', error);
        let msg = error.message;
        if (msg.includes('EMAIL_EXISTS')) msg = 'Email already in use.';
        else if (msg.includes('WEAK_PASSWORD')) msg = 'Password too weak.';
        showToast('Error: ' + msg, 'fa-regular fa-circle-exclamation', 'text-red-400');
    } finally {
        submitStaffBtn.disabled = false;
        submitStaffBtn.textContent = 'Add Staff';
    }
}

// ============================================================
// CHANGE PASSWORD
// ============================================================
async function changePassword(currentPassword, newPassword) {
    const user = auth.currentUser;
    if (!user) {
        showToast('You must be logged in', 'fa-regular fa-circle-exclamation', 'text-red-400');
        return false;
    }
    try {
        const credential = EmailAuthProvider.credential(user.email, currentPassword);
        await reauthenticateWithCredential(user, credential);
        await updatePassword(user, newPassword);
        showToast('Password updated successfully!');
        return true;
    } catch (error) {
        console.error('Password change error:', error);
        let msg = 'Failed to change password';
        if (error.code === 'auth/wrong-password') msg = 'Current password is incorrect';
        else if (error.code === 'auth/weak-password') msg = 'New password is too weak (min 6 chars)';
        showToast(msg, 'fa-regular fa-circle-exclamation', 'text-red-400');
        return false;
    }
}

// ============================================================
// CLOUDINARY UPLOAD
// ============================================================
function initCloudinaryUpload() {
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.style.display = 'none';
    fileInput.id = 'logoFileInput';
    document.body.appendChild(fileInput);

    document.getElementById('changeLogoBtn').addEventListener('click', function() {
        fileInput.click();
    });

    fileInput.addEventListener('change', async function(e) {
        const file = e.target.files[0];
        if (!file) return;

        const btn = document.getElementById('changeLogoBtn');
        const originalText = btn.innerHTML;
        btn.innerHTML = '<span class="loader-spinner loader-spinner-sm"></span> Uploading...';
        btn.disabled = true;

        try {
            const formData = new FormData();
            formData.append('file', file);
            formData.append('upload_preset', 'yumyard');
            const response = await fetch('https://api.cloudinary.com/v1_1/your-cloud-name/image/upload', {
                method: 'POST',
                body: formData
            });
            const data = await response.json();
            if (data.secure_url) {
                const docRef = doc(db, 'config', 'settings');
                await setDoc(docRef, { logoUrl: data.secure_url }, { merge: true });
                businessLogo.src = data.secure_url;
                showToast('Logo updated successfully!');
            } else {
                throw new Error('Upload failed');
            }
        } catch (error) {
            console.error('Logo upload error:', error);
            showToast('Error uploading logo', 'fa-regular fa-circle-exclamation', 'text-red-400');
        } finally {
            btn.innerHTML = originalText;
            btn.disabled = false;
            fileInput.value = '';
        }
    });
}

// ============================================================
// NAVIGATION BETWEEN SECTIONS
// ============================================================
function setupSettingsNavigation() {
    document.querySelectorAll('.settings-nav a').forEach(link => {
        link.addEventListener('click', function(e) {
            e.preventDefault();
            const section = this.dataset.section;
            document.querySelectorAll('.settings-nav a').forEach(a => a.classList.remove('active'));
            this.classList.add('active');
            document.querySelectorAll('.settings-panel').forEach(p => p.classList.add('hidden'));
            const targetPanel = document.querySelector(`.settings-panel[data-section="${section}"]`);
            if (targetPanel) targetPanel.classList.remove('hidden');
        });
    });
}

// ============================================================
// ROLE-BASED UI
// ============================================================
function applyRoleBasedSettings(role) {
    const navItems = document.querySelectorAll('.settings-nav a');
    navItems.forEach(item => {
        const section = item.dataset.section;
        if (role === 'staff') {
            if (section !== 'account') {
                item.style.display = 'none';
            } else {
                item.style.display = '';
            }
        } else {
            item.style.display = '';
        }
    });

    const panels = document.querySelectorAll('.settings-panel');
    panels.forEach(panel => {
        const section = panel.dataset.section;
        if (role === 'staff' && section !== 'account') {
            panel.style.display = 'none';
        } else {
            panel.style.display = '';
        }
    });

    if (role === 'staff') {
        const accountLink = document.querySelector('.settings-nav a[data-section="account"]');
        if (accountLink) {
            accountLink.classList.add('active');
            document.querySelectorAll('.settings-panel').forEach(p => p.classList.add('hidden'));
            document.querySelector('.settings-panel[data-section="account"]')?.classList.remove('hidden');
        }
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
                userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=7A1315&color=fff`;
            }
            if (profileName) profileName.textContent = displayName + (data.role ? ` (${data.role})` : '');
            if (profileEmail) profileEmail.textContent = data.email || auth.currentUser?.email || '';
            if (profileAvatar) profileAvatar.src = userAvatar?.src || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=7A1315&color=fff`;

            applyRoleBasedSettings(data.role || 'staff');
            return data.role;
        }
        return 'staff';
    } catch (error) {
        console.error('Error loading user profile:', error);
        return 'staff';
    }
}

// ============================================================
// CHANGE PASSWORD MODAL
// ============================================================
function showPasswordModal() {
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 bg-black/50 flex items-center justify-center z-50';
    overlay.id = 'passwordModal';
    overlay.innerHTML = `
        <div class="bg-white rounded-2xl p-6 max-w-md w-full mx-4 shadow-2xl">
            <h3 class="text-lg font-bold text-gray-800 mb-4">Change Password</h3>
            <div class="space-y-4">
                <div>
                    <label class="block text-sm font-medium text-gray-700 mb-1">Current Password</label>
                    <input type="password" id="currentPw" class="w-full border border-gray-300 rounded-lg px-3 py-2 focus:ring-yum-yellow focus:border-yum-yellow" placeholder="Enter current password"/>
                </div>
                <div>
                    <label class="block text-sm font-medium text-gray-700 mb-1">New Password</label>
                    <input type="password" id="newPw" class="w-full border border-gray-300 rounded-lg px-3 py-2 focus:ring-yum-yellow focus:border-yum-yellow" placeholder="Enter new password (min 6 chars)"/>
                </div>
                <div>
                    <label class="block text-sm font-medium text-gray-700 mb-1">Confirm New Password</label>
                    <input type="password" id="confirmPw" class="w-full border border-gray-300 rounded-lg px-3 py-2 focus:ring-yum-yellow focus:border-yum-yellow" placeholder="Confirm new password"/>
                </div>
            </div>
            <div class="flex justify-end gap-3 mt-6">
                <button id="cancelPwBtn" class="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg transition">Cancel</button>
                <button id="savePwBtn" class="px-4 py-2 bg-yum-yellow text-gray-900 font-bold rounded-lg hover:bg-yum-yellow-dark transition flex items-center gap-2">
                    <i class="fa-regular fa-floppy-disk"></i> Update Password
                </button>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);

    document.getElementById('cancelPwBtn').addEventListener('click', () => overlay.remove());
    document.getElementById('savePwBtn').addEventListener('click', async function() {
        const current = document.getElementById('currentPw').value;
        const newPw = document.getElementById('newPw').value;
        const confirm = document.getElementById('confirmPw').value;
        if (!current || !newPw || !confirm) {
            showToast('All fields are required', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        if (newPw.length < 6) {
            showToast('New password must be at least 6 characters', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        if (newPw !== confirm) {
            showToast('Passwords do not match', 'fa-regular fa-circle-exclamation', 'text-red-400');
            return;
        }
        this.disabled = true;
        this.innerHTML = '<span class="loader-spinner loader-spinner-sm"></span> Updating...';
        const success = await changePassword(current, newPw);
        this.disabled = false;
        this.innerHTML = '<i class="fa-regular fa-floppy-disk"></i> Update Password';
        if (success) overlay.remove();
    });
    overlay.addEventListener('click', function(e) {
        if (e.target === this) this.remove();
    });
}

// ============================================================
// LOGOUT ALL STAFF
// ============================================================
async function logoutAllStaff() {
    if (!confirm('Are you sure you want to force logout ALL staff members?')) return;
    try {
        const q = query(collection(db, 'users'), where('role', '==', 'staff'));
        const snapshot = await getDocs(q);
        if (snapshot.empty) {
            showToast('No staff members found', 'fa-regular fa-circle-info', 'text-blue-400');
            return;
        }
        let count = 0;
        for (const docSnap of snapshot.docs) {
            const uid = docSnap.id;
            const newToken = 'force_all_' + Math.random().toString(36).substring(2, 10);
            await updateDoc(doc(db, 'users', uid), { sessionToken: newToken });
            count++;
        }
        showToast(`Logged out ${count} staff members`);
    } catch (error) {
        console.error('Error logging out all staff:', error);
        showToast('Error logging out all staff', 'fa-regular fa-circle-exclamation', 'text-red-400');
    }
}

// ============================================================
// INIT SETTINGS
// ============================================================
export function initSettings() {
    setupDropdowns();
    setupSettingsNavigation();

    // 🔥 Set window.handleLogout to the imported performLogout
    window.handleLogout = performLogout;

    document.querySelectorAll('.save-settings').forEach(btn => {
        btn.addEventListener('click', function() {
            const section = this.dataset.section;
            saveSettings(section);
        });
    });

    // 🔥 Logout button listeners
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

    // 🔥 Refresh audit log button (if present)
    if (refreshAuditLogBtn) {
        refreshAuditLogBtn.addEventListener('click', refreshAuditLog);
    }

    document.getElementById('changePasswordBtn')?.addEventListener('click', showPasswordModal);
    document.getElementById('changeLogoBtn')?.addEventListener('click', initCloudinaryUpload);
    document.getElementById('addScheduleBtn')?.addEventListener('click', addScheduleRow);
    document.getElementById('saveSchedulesBtn')?.addEventListener('click', saveLogoutSchedules);
    document.getElementById('logoutAllStaffBtn')?.addEventListener('click', logoutAllStaff);
    document.getElementById('addStaffBtn')?.addEventListener('click', () => openStaffModal());
    document.getElementById('cancelStaffBtn')?.addEventListener('click', closeStaffModal);
    document.getElementById('staffModal')?.addEventListener('click', function(e) {
        if (e.target === this) closeStaffModal();
    });
    document.getElementById('staffForm')?.addEventListener('submit', handleStaffSubmit);
    document.getElementById('generatePasswordBtn')?.addEventListener('click', function() {
        staffPasswordInput.value = generatePassword(10);
    });

    document.getElementById('addPackagingTypeBtn')?.addEventListener('click', addPackagingTypeRow);
    document.getElementById('savePackagingBtn')?.addEventListener('click', savePackagingSettings);

    // Load staff list (will trigger audit log load)
    loadStaffList();

    // Load settings and authenticate
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            console.log('✅ Settings: User authenticated:', user.email);
            const role = await loadUserProfile(user.uid);
            loadSettings(user.uid);
        } else {
            console.log('⚠️ Settings: Not authenticated, redirecting to login...');
            window.location.href = 'index.html';
        }
    });

    console.log('✅ Settings module loaded');
}