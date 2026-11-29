// js/role-nav.js
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

let currentRole = 'staff';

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

        if (userData) {
          const role = userData.role || 'staff';
          currentRole = role;
          window._yumUserRole = role;
          applyRoleBasedVisibility(role);
          updateUserProfile(userData);
        } else {
          currentRole = 'staff';
          applyRoleBasedVisibility('staff');
        }
      } catch (error) {
        console.error('Error fetching user role:', error);
        applyRoleBasedVisibility('staff');
      }
    } else {
      // Not logged in – hide admin links
      applyRoleBasedVisibility('none');
    }
  });

  // Expose re‑apply function for when nav is loaded asynchronously
  window._yumReapplyNav = () => applyRoleBasedVisibility(currentRole);
  window.applyNavVisibility = applyRoleBasedVisibility;
}