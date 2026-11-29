// tests/responsive.mjs — renders every page at 12 screen sizes, reports horizontal overflow, saves screenshots.
// Usage: node responsive.mjs [--no-seed] [--only=page1,page2] [--widths=320,768]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wireContext, loginAdminUi, overflowReport, BASE } from './browser-lib.mjs';
import { seed, USERS } from './seed.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(here, 'output', 'shots');
fs.mkdirSync(shots, { recursive: true });
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1];

const VIEWPORTS = [[320, 568], [360, 740], [375, 667], [390, 844], [414, 896], [768, 1024], [820, 1180], [1024, 768], [1280, 800], [1366, 768], [1440, 900], [1920, 1080]]
  .filter(([w]) => !arg('widths') || arg('widths').split(',').includes(String(w)));
const SHOT_WIDTHS = new Set([320, 390, 768, 1024, 1440]);

const ADMIN_PAGES = [
  ['dashboard', '/dashboard.html'], ['new-sale', '/new-sale.html'], ['sales', '/sales.html'], ['sale-details', '/sale-details.html?id=seed1'],
  ['inventory', '/inventory.html'], ['menu', '/menu.html'], ['expenses', '/expenses.html'], ['reports', '/reports.html'], ['settings', '/settings.html'],
  ['online-orders', '/online-orders.html'], ['online-bookings', '/online-orders.html?tab=services'], ['online-setup', '/online-orders.html?tab=settings'],
  ['sms-overview', '/sms.html'], ['sms-compose', '/sms.html?tab=compose'], ['sms-buy', '/sms.html?tab=buy'], ['sms-history', '/sms.html?tab=history'], ['sms-settings', '/sms.html?tab=settings'],
];
const PUBLIC_PAGES = [['login', '/index.html'], ['customer-home', '/customer/'], ['customer-track', '/customer/track.html'], ['admin-setup', '/admin-setup.html']];

async function demoData() {
  const mk = (i, over = {}) => fetch(BASE + '/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `10.9.9.${i}` }, body: JSON.stringify({
    clientRequestId: crypto.randomUUID(), customer: { name: ['Ama Mensah', 'Kwesi Appiah-Danquah', 'Efua', 'Yaw Boateng', 'Abena Serwaa Owusu-Ansah'][i], phone: `02412300${10 + i}` },
    fulfillment: i % 2 ? 'pickup' : 'delivery', deliveryAddress: 'House 14, Coastal Estate, Spintex Road – near the big Shell filling station', notes: i === 0 ? 'Please add extra pepper and call when you are at the gate' : '',
    paymentMethod: i % 2 ? 'momo' : 'cash', items: [{ menuId: 'jollof', optionId: 'o1', quantity: 1 + i }, { menuId: 'kelewele', quantity: 2 }, { menuId: 'attieke', quantity: 1 }], ...over }) });
  for (let i = 0; i < 5; i++) await mk(i);
  const date = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  await fetch(BASE + '/api/services', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.9.8.1' }, body: JSON.stringify({ type: 'catering', name: 'Grace Ofori', phone: '0209990001', date, time: '12:00', guests: 120, details: 'Wedding reception: jollof, waakye, kelewele and drinks for 120 guests.' }) });
}

const results = [];
async function sweep(page, pages, label) {
  for (const [w, h] of VIEWPORTS) {
    await page.setViewportSize({ width: w, height: h });
    for (const [name, url] of pages.filter(([n]) => !arg('only') || arg('only').split(',').includes(n))) {
      const errors = [];
      const onErr = (e) => errors.push(e.message);
      page.on('pageerror', onErr);
      await page.goto(BASE + url, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1300);
      const rep = await overflowReport(page);
      page.off('pageerror', onErr);
      results.push({ label, page: name, width: w, ...rep, errors });
      if (SHOT_WIDTHS.has(w)) await page.screenshot({ path: path.join(shots, `${name}-${w}.png`) });
      process.stdout.write(rep.overflow || rep.count || errors.length ? `✗ ${name}@${w} overflow=${rep.count} errors=${errors.length}\n` : '.');
    }
  }
  process.stdout.write('\n');
}

const browser = await chromium.launch();
try {
  if (!process.argv.includes('--no-seed')) { await seed(); await demoData(); }
  const pub = await browser.newContext({ deviceScaleFactor: 1 });
  await wireContext(pub);
  await sweep(await pub.newPage(), PUBLIC_PAGES, 'public');

  const adm = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1280, height: 800 } });
  await wireContext(adm);
  const page = await adm.newPage();
  await loginAdminUi(page, USERS.admin.username, USERS.admin.password);
  await sweep(page, ADMIN_PAGES, 'admin');

  // mobile navigation drawer
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(BASE + '/online-orders.html'); await page.waitForTimeout(1200);
  await page.click('#mobileMenuBtn'); await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, 'mobile-nav-375.png') });
} finally {
  await browser.close();
}
fs.writeFileSync(path.join(here, 'output', 'responsive-report.json'), JSON.stringify(results, null, 2));
const bad = results.filter((r) => r.overflow || r.count || r.errors.length);
console.log(`\n${results.length} page renders, ${bad.length} with problems`);
for (const b of bad) console.log(`  ${b.page}@${b.width}: overflow=${b.overflow} elements=${b.count} errors=${b.errors.join(' | ').slice(0, 200)}\n    ${b.items.map((i) => `${i.tag}#${i.id}.${i.cls.split(' ').slice(0, 3).join('.')} right=${i.right} "${i.text}"`).join('\n    ')}`);
process.exit(bad.length ? 1 : 0);
