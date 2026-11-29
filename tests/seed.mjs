// tests/seed.mjs — reset the emulators and load realistic demo data
import { encodeFields } from '../functions/_lib/firestore.js';

export const PROJECT = 'smart-stock-6bb5c';
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const AUTH = 'http://127.0.0.1:9099';

export const USERS = {
  admin: { email: 'admin@yumyard.test', password: 'Admin#2026', username: 'admin', displayName: 'Betty Admin', role: 'admin' },
  staff: { email: 'staff@yumyard.test', password: 'Staff#2026', username: 'kojo', displayName: 'Kojo Staff', role: 'staff' },
  customer: { email: 'ama@example.test', password: 'Customer#1', displayName: 'Ama Mensah' },
};

export async function writeDocs(docs) {
  const writes = Object.entries(docs).map(([p, data]) => ({ update: { name: `projects/${PROJECT}/databases/(default)/documents/${p}`, fields: encodeFields(data) } }));
  for (let i = 0; i < writes.length; i += 400) {
    const r = await fetch(`${FS}:commit`, { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ writes: writes.slice(i, i + 400) }) });
    if (!r.ok) throw new Error('seed commit failed: ' + (await r.text()));
  }
}

export async function getDocRest(p) {
  const r = await fetch(`${FS}/${p}`, { headers: { Authorization: 'Bearer owner' } });
  if (r.status === 404) return null;
  const { decodeFields } = await import('../functions/_lib/firestore.js');
  const d = await r.json();
  return decodeFields(d.fields || {});
}

export async function queryRest(collection) {
  const r = await fetch(`${FS}:runQuery`, { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }] } }) });
  const { decodeFields } = await import('../functions/_lib/firestore.js');
  return (await r.json()).filter((x) => x.document).map((x) => ({ id: x.document.name.split('/').pop(), ...decodeFields(x.document.fields) }));
}

export async function signUp(email, password) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  const d = await r.json(); if (!r.ok) throw new Error(JSON.stringify(d));
  return { uid: d.localId, idToken: d.idToken };
}

export async function signIn(email, password) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  const d = await r.json(); if (!r.ok) throw new Error(JSON.stringify(d));
  return { uid: d.localId, idToken: d.idToken };
}

export async function seed({ storeOpen = true } = {}) {
  await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });

  const admin = await signUp(USERS.admin.email, USERS.admin.password);
  const staff = await signUp(USERS.staff.email, USERS.staff.password);
  const now = new Date();
  const day = (d) => new Date(now.getTime() - d * 86400000);
  const docs = {
    'config/system': { hasAdmin: true },
    [`users/${admin.uid}`]: { uid: admin.uid, email: USERS.admin.email, username: 'admin', displayName: USERS.admin.displayName, role: 'admin', isActive: true, loginCount: 0 },
    [`users/${staff.uid}`]: { uid: staff.uid, email: USERS.staff.email, username: 'kojo', displayName: USERS.staff.displayName, role: 'staff', isActive: true, loginCount: 0 },
    'usernames/admin': { uid: admin.uid, email: USERS.admin.email },
    'usernames/kojo': { uid: staff.uid, email: USERS.staff.email },
    'config/settings': { paymentMethod: 'cash', businessName: 'Yum Yard' },
    'config/onlineOrdering': {
      enabled: true, acceptingOrders: true, storeName: 'Yum Yard', tagline: 'Local food. Big satisfaction.', businessPhone: '0244000000', address: 'Spintex Road, Accra',
      pickupEnabled: true, deliveryEnabled: true, deliveryFee: 10, freeDeliveryOver: 200, minOrder: 20, estimatedMinutes: 25,
      openTime: storeOpen ? '00:00' : '03:00', closeTime: storeOpen ? '00:00' : '03:01', openDays: [0, 1, 2, 3, 4, 5, 6],
      paymentMethods: ['cash', 'momo'], momoNumber: '0244000000', momoName: 'Yum Yard Ltd', servicesEnabled: true, announcement: 'Free delivery on orders over GH₵200!',
    },
    'config/sms': { senderId: 'YUMYARD', adminAlertPhones: ['233200000001'], notify: { orderPlaced: true, accepted: true, preparing: false, ready: true, out_for_delivery: true, completed: true, cancelled: true, rejected: true, adminNewOrder: true, serviceRequest: true, serviceStatus: true, saleReceipt: true } },
    'stock/rice': { name: 'Rice', type: 'ingredient', quantity: 100, unit: 'kg' },
    'stock/chicken': { name: 'Chicken', type: 'ingredient', quantity: 60, unit: 'pcs' },
    'stock/fish': { name: 'Tilapia', type: 'ingredient', quantity: 3, unit: 'pcs' },
    'stock/pack-small': { name: 'Small pack', type: 'packaging', quantity: 200, minPrice: 0, maxPrice: 40 },
    'stock/pack-large': { name: 'Large pack', type: 'packaging', quantity: 200, minPrice: 40, maxPrice: null },
    'menu/jollof': { name: 'Jollof Rice', description: 'Smoky party jollof with spicy pepper sauce.', category: 'rice', price: 35, status: 'active', available: true, image: '', options: [{ id: 'o1', name: 'With chicken' }, { id: 'o2', name: 'With fish' }], recipe: [{ stockId: 'rice', quantity: 1 }, { stockId: 'chicken', quantity: 1 }] },
    'menu/waakye': { name: 'Waakye Special', description: 'Rice & beans with gari, spaghetti, egg and shito.', category: 'rice', price: 30, status: 'active', available: true, image: '', options: [], recipe: [{ stockId: 'rice', quantity: 1 }] },
    'menu/banku': { name: 'Banku & Tilapia', description: 'Grilled tilapia with hot pepper and banku.', category: 'banku', price: 65, status: 'active', available: true, image: '', options: [{ id: 'b1', name: 'Medium fish' }, { id: 'b2', name: 'Large fish' }], recipe: [{ stockId: 'fish', quantity: 1 }] },
    'menu/attieke': { name: 'Attieke & Grilled Chicken', description: 'Cassava couscous, grilled chicken, fresh salad.', category: 'attieke', price: 55, status: 'active', available: true, image: '', options: [], recipe: [{ stockId: 'chicken', quantity: 1 }] },
    'menu/sobolo': { name: 'Sobolo (500ml)', description: 'Chilled hibiscus drink with ginger.', category: 'drinks', price: 10, status: 'active', available: true, image: '', options: [], recipe: [] },
    'menu/kelewele': { name: 'Kelewele', description: 'Spicy fried ripe plantain.', category: 'extras', price: 15, status: 'active', available: true, image: '', options: [], recipe: [] },
    'menu/secret': { name: 'Staff Meal (hidden)', description: '', category: 'extras', price: 5, status: 'inactive', available: false, image: '', options: [], recipe: [] },
  };
  for (let i = 0; i < 12; i++) {
    const d = day(i % 6);
    docs[`sales/seed${i}`] = { items: [{ menuId: 'jollof', optionId: 'o1', name: 'Jollof Rice (With chicken)', price: 35, quantity: 1 + (i % 3), serviceType: 'dinein', recipe: [] }], subtotal: 35 * (1 + (i % 3)), discount: 0, discountPercent: 0, totalAmount: 35 * (1 + (i % 3)), amountReceived: 200, change: 0, paymentMethod: i % 2 ? 'momo' : 'cash', userId: staff.uid, userEmail: USERS.staff.email, date: d.toISOString().split('T')[0], createdAt: d, status: 'completed', customerName: i % 2 ? 'Kwame Boateng' : '', customerPhone: i % 2 ? '0201112222' : '', paymentStatus: 'paid', deliveryStatus: 'delivered', saleId: 'S' + (1000 + i) };
  }
  docs['expenses/e1'] = { description: 'Gas refill', amount: 120, category: 'utilities', date: now.toISOString().split('T')[0], createdAt: now };
  await writeDocs(docs);
  return { adminUid: admin.uid, staffUid: staff.uid };
}

if (process.argv[1] && process.argv[1].endsWith('seed.mjs')) seed().then((r) => console.log('seeded', r));
