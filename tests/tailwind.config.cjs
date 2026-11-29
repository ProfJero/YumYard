// Used only by the test harness to build the CSS the Tailwind Play CDN would generate in the browser.
const path = require('path');
const root = path.join(__dirname, '..');
module.exports = {
  content: [path.join(root, '*.html'), path.join(root, 'js/**/*.js'), path.join(root, 'customer/**/*.{html,js}')],
  theme: { extend: {
    colors: { burgundy: '#7a111a', 'burgundy-dark': '#5a0c13', yumyellow: '#FACC15', 'yum-yellow': '#ffd000', 'yum-yellow-dark': '#E6C200', 'yum-bg': '#f5f7fa', 'yum-muted': '#64748B', 'yum-border': '#E2E8F0' },
    fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
  } },
  plugins: [require('@tailwindcss/forms'), require('@tailwindcss/container-queries')],
};
