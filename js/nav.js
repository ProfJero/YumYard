// js/nav.js

// ============================================================
// MOBILE MENU TOGGLE
// ============================================================
window.toggleMobileNav = function() {
    const sidebar = document.getElementById('mobileNavSidebar');
    const overlay = document.getElementById('mobileNavOverlay');
    if (sidebar && overlay) {
        sidebar.classList.toggle('open');
        overlay.classList.toggle('show');
        document.body.style.overflow = sidebar.classList.contains('open') ? 'hidden' : '';
    }
};

// ============================================================
// HIGHLIGHT CURRENT PAGE
// ============================================================
function highlightCurrentPage() {
    // Get current page name from URL path
    let path = window.location.pathname;
    // Remove leading/trailing slashes and get last segment
    let currentPage = path.replace(/^\/|\/$/g, '').split('/').pop() || '';
    // Remove .html extension if present
    currentPage = currentPage.replace(/\.html$/, '');
    // Default to 'dashboard' if empty (root path)
    if (currentPage === '') currentPage = 'dashboard';

    // Desktop navigation
    document.querySelectorAll('#mainNav a[data-page]').forEach(link => {
        const page = link.getAttribute('data-page');
        if (page === currentPage) {
            link.classList.add('sidebar-active');
            link.classList.remove('sidebar-link');
        } else {
            link.classList.remove('sidebar-active');
            link.classList.add('sidebar-link');
        }
    });

    // Mobile navigation
    document.querySelectorAll('#mobileNav a[data-page]').forEach(link => {
        const page = link.getAttribute('data-page');
        if (page === currentPage) {
            link.classList.add('bg-yum-yellow', 'text-gray-900');
            link.classList.remove('text-white');
        } else {
            link.classList.remove('bg-yum-yellow', 'text-gray-900');
            link.classList.add('text-white');
        }
    });
}

// ============================================================
// CLOSE MOBILE NAV ON ESCAPE
// ============================================================
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        const sidebar = document.getElementById('mobileNavSidebar');
        if (sidebar && sidebar.classList.contains('open')) {
            window.toggleMobileNav();
        }
    }
});

// ============================================================
// CLOSE MOBILE NAV ON OVERLAY CLICK
// ============================================================
const overlay = document.getElementById('mobileNavOverlay');
if (overlay) {
    overlay.addEventListener('click', window.toggleMobileNav);
}

// ============================================================
// HANDLE MOBILE LOGOUT
// ============================================================
document.addEventListener('click', function(e) {
    if (e.target.closest('#mobileLogoutBtn')) {
        const desktopLogout = document.querySelector('#logoutBtn');
        if (desktopLogout) {
            desktopLogout.click();
        } else if (typeof window.handleLogout === 'function') {
            window.handleLogout();
        } else {
            console.warn('No logout function found');
        }
    }
});

// ============================================================
// EXPOSE FOR RE-APPLY AFTER NAV LOAD
// ============================================================
window._highlightNav = highlightCurrentPage;

// ============================================================
// RUN ON PAGE LOAD
// ============================================================
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', highlightCurrentPage);
} else {
    highlightCurrentPage();
}

console.log('✅ Navigation JS loaded');