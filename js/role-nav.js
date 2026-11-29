// js/role-nav.js
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { doc, getDoc, collection, query, where, onSnapshot } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

let currentRole = 'none';
let onlineUnsub = null;
let lastPendingCount = null;

// Pages only admins may open (staff are sent to the dashboard).
const ADMIN_PAGES = ['menu', 'expenses', 'reports', 'sms'];

function currentPageName() {
  const p = window.location.pathname.replace(/\/$/, '').split('/').pop() || 'dashboard';
  return p.replace(/\.html$/, '');
}

function setOnlineBadges(count) {
  document.querySelectorAll('.online-orders-badge').forEach((b) => {
    b.textContent = count > 99 ? '99+' : String(count);
    b.classList.toggle('hidden', !count);
    b.classList.toggle('inline-flex', !!count);
  });
}

function watchOnlineOrders(db) {
  if (onlineUnsub) return;
  try {
    const q = query(collection(db, 'onlineOrders'), where('status', '==', 'pending'));
    onlineUnsub = onSnapshot(q, (snap) => {
      const count = snap.size;
      window._yumPendingOnline = count;
      setOnlineBadges(count);
      if (lastPendingCount !== null && count > lastPendingCount && currentPageName() !== 'online-orders') {
        try { new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=').play().catch(() => {}); } catch {}
        const t = document.getElementById('toast'); const m = document.getElementById('toastMsg');
        if (t && m) { m.textContent = 'New online order received!'; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); }
      }
      lastPendingCount = count;
    }, () => {});
  } catch (e) { console.warn('online order badge disabled', e); }
}

function applyRoleBasedVisibility(role) {
  const navLinks = document.querySelectorAll('[data-role]');
  navLinks.forEach(link => {
    const requiredRole = link.getAttribute('data-role');
    if (requiredRole === 'all') {
      link.style.display = '';
    } else if (requiredRole === 'admin' && role === 'admin') {
      link.style.display = '';
    } else if (requiredRole === 'staff' && role === 'staff') {
      link.style.display = '';
    } else {
      link.style.display = 'none';
    }
  });
}

function updateUserProfile(data) {
  const name = data.displayName || data.username || 'User';
  const userNameEl = document.getElementById('userName');
  const userDisplayNameEl = document.getElementById('userDisplayName');
  const userRoleEl = document.getElementById('userRole');
  const userAvatar = document.getElementById('userAvatar');
  const dropdownUserName = document.getElementById('dropdownUserName');
  const dropdownUserEmail = document.getElementById('dropdownUserEmail');

  if (userNameEl) userNameEl.textContent = name;
  if (userDisplayNameEl) userDisplayNameEl.textContent = name;
  if (dropdownUserName) dropdownUserName.textContent = name;
  if (userRoleEl) userRoleEl.textContent = data.role || 'Staff';
  if (dropdownUserEmail) dropdownUserEmail.textContent = data.email || '';
  if (userAvatar) userAvatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=7a111a&color=fff`;
}

export function initRoleNav(auth, db) {
  onAuthStateChanged(auth, async (user) => {
    if (user) {
      try {
        // Try users collection first
        const userDocRef = doc(db, 'users', user.uid);
        const userDoc = await getDoc(userDocRef);
        let userData = null;

        if (userDoc.exists()) {
          userData = userDoc.data();
        } else {
          // Fallback to admins
          const adminDoc = await getDoc(doc(db, 'admins', user.uid));
          if (adminDoc.exists()) {
            userData = adminDoc.data();
            userData.role = 'admin';
          }
        }

        if (userData && userData.isActive === false) {
          await signOut(auth);
          window.location.href = '/index.html?reason=disabled';
          return;
        }

        if (userData) {
          const role = userData.role || 'staff';
          currentRole = role;
          window._yumUserRole = role;
          applyRoleBasedVisibility(role);
          updateUserProfile(userData);
          watchOnlineOrders(db);
          if (role !== 'admin' && ADMIN_PAGES.includes(currentPageName())) {
            window.location.href = '/dashboard.html';
          }
        } else {
          // Signed in but not a staff member (e.g. a customer-portal account): not allowed here.
          await signOut(auth);
          window.location.href = '/index.html?reason=not_staff';
        }
      } catch (error) {
        console.error('Error fetching user role:', error);
        if (error && error.code === 'permission-denied') {
          // Security rules only let staff read their profile → this is not a staff account.
          await signOut(auth);
          window.location.href = '/index.html?reason=not_staff';
          return;
        }
        applyRoleBasedVisibility('staff');
      }
    } else {
      // Not logged in – hide admin links
      applyRoleBasedVisibility('none');
    }
  });

  // Expose re‑apply function for when nav is loaded asynchronously
  window._yumReapplyNav = () => { applyRoleBasedVisibility(currentRole); setOnlineBadges(window._yumPendingOnline || 0); };
  window.applyNavVisibility = applyRoleBasedVisibility;
}