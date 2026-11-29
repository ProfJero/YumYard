// js/admin-shell.js — shared page chrome for newer admin pages: nav loading, mobile menu, dropdowns, logout.
import { performLogout } from './auto-logout.js';

export function initAdminShell() {
  window.handleLogout = performLogout;

  fetch('/nav.html')
    .then((r) => r.text())
    .then((html) => {
      document.getElementById('nav-container').innerHTML = html;
      if (window._highlightNav) window._highlightNav();
      if (window._yumReapplyNav) window._yumReapplyNav();
      const overlay = document.getElementById('mobileNavOverlay');
      if (overlay) overlay.addEventListener('click', () => window.toggleMobileNav && window.toggleMobileNav());
    })
    .catch((e) => console.error('Error loading navigation:', e));

  document.getElementById('mobileMenuBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    window.toggleMobileNav && window.toggleMobileNav();
  });

  const pairs = [['profileToggle', 'profileDropdown', 'profileWrapper']];
  for (const [btnId, menuId, wrapId] of pairs) {
    const btn = document.getElementById(btnId);
    const menu = document.getElementById(menuId);
    if (!btn || !menu) continue;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      document.querySelectorAll('.dropdown-menu.show').forEach((d) => d !== menu && d.classList.remove('show'));
      menu.classList.toggle('show');
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('#' + wrapId)) menu.classList.remove('show'); });
  }

  document.getElementById('logoutBtn')?.addEventListener('click', () => {
    if (confirm('Are you sure you want to logout?')) performLogout();
  });
}
