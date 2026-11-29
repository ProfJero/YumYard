// tests/rules.test.mjs — Firestore security rules tests (run against the Firestore emulator)
import { test, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, addDoc, collection, getDocs, query, where, deleteDoc } from 'firebase/firestore';

const here = path.dirname(fileURLToPath(import.meta.url));
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'yumyard-rules-test',
    firestore: { rules: fs.readFileSync(path.join(here, '..', 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'config/system'), { hasAdmin: true });
    await setDoc(doc(db, 'users/admin1'), { role: 'admin', isActive: true, username: 'boss', email: 'a@x.com' });
    await setDoc(doc(db, 'users/staff1'), { role: 'staff', isActive: true, username: 'kofi', email: 's@x.com' });
    await setDoc(doc(db, 'users/staffOff'), { role: 'staff', isActive: false, username: 'old', email: 'o@x.com' });
    await setDoc(doc(db, 'usernames/kofi'), { uid: 'staff1', email: 's@x.com' });
    await setDoc(doc(db, 'menu/m1'), { name: 'Jollof', price: 30 });
    await setDoc(doc(db, 'sales/s1'), { totalAmount: 30 });
    await setDoc(doc(db, 'config/sms'), { senderId: 'YUMYARD' });
    await setDoc(doc(db, 'onlineOrders/o1'), { orderCode: 'YY-AAAAAA', customerUid: 'cust1', status: 'pending', items: [{ name: 'Jollof', price: 30, quantity: 1 }], subtotal: 30, totalAmount: 30 });
    await setDoc(doc(db, 'onlineOrders/o2'), { orderCode: 'YY-BBBBBB', customerUid: 'cust2', status: 'pending', items: [], subtotal: 0, totalAmount: 0 });
    await setDoc(doc(db, 'customers/cust1'), { name: 'Ama', phone: '233241234567' });
  });
});

const as = (uid) => (uid ? env.authenticatedContext(uid).firestore() : env.unauthenticatedContext().firestore());

test('anonymous visitors cannot read business data', async () => {
  const db = as(null);
  await assertFails(getDoc(doc(db, 'menu/m1')));
  await assertFails(getDoc(doc(db, 'sales/s1')));
  await assertFails(getDoc(doc(db, 'users/staff1')));
  await assertFails(getDoc(doc(db, 'onlineOrders/o1')));
  await assertFails(getDoc(doc(db, 'config/sms')));
});

test('username lookup works before sign-in, but usernames cannot be listed', async () => {
  const db = as(null);
  await assertSucceeds(getDoc(doc(db, 'usernames/kofi')));
  await assertFails(getDocs(collection(db, 'usernames')));
  await assertSucceeds(getDoc(doc(db, 'config/system')));
});

test('login-attempt counter accepts only its own fields', async () => {
  const db = as(null);
  await assertSucceeds(setDoc(doc(db, 'loginAttempts/staff1'), { failedAttempts: 1, lastAttempt: new Date(), lockedUntil: null }));
  await assertFails(setDoc(doc(db, 'loginAttempts/staff1'), { failedAttempts: 1, role: 'admin' }));
  await assertFails(setDoc(doc(db, 'loginAttempts/staff1'), { failedAttempts: -5 }));
});

test('a signed-in non-staff account (e.g. customer) cannot read staff data', async () => {
  const db = as('randomUser');
  await assertFails(getDoc(doc(db, 'sales/s1')));
  await assertFails(getDoc(doc(db, 'menu/m1')));
  await assertFails(getDocs(collection(db, 'users')));
  await assertFails(getDoc(doc(db, 'config/sms')));
});

test('nobody can make themselves admin once the system has an admin', async () => {
  await assertFails(setDoc(doc(as('attacker'), 'users/attacker'), { role: 'admin', isActive: true }));
  await assertFails(setDoc(doc(as('attacker'), 'config/system'), { hasAdmin: false }));
  await assertFails(setDoc(doc(as('attacker'), 'usernames/attacker'), { uid: 'attacker', email: 'x@y.z' }));
});

test('first-run admin bootstrap works only while no admin exists', async () => {
  await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'config/system')));
  const db = as('firstAdmin');
  await assertSucceeds(setDoc(doc(db, 'users/firstAdmin'), { role: 'admin', isActive: true, username: 'first' }));
  await assertSucceeds(setDoc(doc(db, 'usernames/first'), { uid: 'firstAdmin', email: 'f@x.com' }));
  await assertSucceeds(setDoc(doc(db, 'config/system'), { hasAdmin: true }));
  await assertFails(setDoc(doc(as('second'), 'users/second'), { role: 'admin', isActive: true }));
});

test('staff can work with sales and menu but cannot change their own role', async () => {
  const db = as('staff1');
  await assertSucceeds(getDoc(doc(db, 'sales/s1')));
  await assertSucceeds(addDoc(collection(db, 'sales'), { totalAmount: 10 }));
  await assertSucceeds(getDoc(doc(db, 'menu/m1')));
  await assertSucceeds(updateDoc(doc(db, 'users/staff1'), { lastLogin: new Date(), loginCount: 3, sessionToken: 'x' }));
  await assertFails(updateDoc(doc(db, 'users/staff1'), { role: 'admin' }));
  await assertFails(updateDoc(doc(db, 'users/staff1'), { isActive: false }));
  await assertFails(updateDoc(doc(as('staffOff'), 'users/staffOff'), { isActive: true }));
  await assertFails(updateDoc(doc(db, 'users/admin1'), { displayName: 'hacked' }));
  await assertFails(deleteDoc(doc(db, 'sales/s1')));
});

test('disabled staff lose access', async () => {
  await assertFails(getDoc(doc(as('staffOff'), 'sales/s1')));
});

test('only admins change configuration', async () => {
  await assertFails(setDoc(doc(as('staff1'), 'config/sms'), { senderId: 'EVIL' }));
  await assertFails(setDoc(doc(as('staff1'), 'config/onlineOrdering'), { deliveryFee: 0 }));
  await assertSucceeds(setDoc(doc(as('admin1'), 'config/sms'), { senderId: 'YUMYARD' }, { merge: true }));
  await assertSucceeds(getDoc(doc(as('staff1'), 'config/sms')));
});

test('online orders: clients can never create them directly (server re-prices)', async () => {
  const bad = { orderCode: 'YY-HACKED', customerUid: 'cust1', status: 'pending', items: [{ name: 'Jollof', price: 0.01, quantity: 100 }], totalAmount: 1 };
  await assertFails(addDoc(collection(as('cust1'), 'onlineOrders'), bad));
  await assertFails(addDoc(collection(as(null), 'onlineOrders'), bad));
  await assertFails(addDoc(collection(as('staff1'), 'onlineOrders'), bad));
});

test('customers read only their own orders', async () => {
  await assertSucceeds(getDoc(doc(as('cust1'), 'onlineOrders/o1')));
  await assertFails(getDoc(doc(as('cust1'), 'onlineOrders/o2')));
  await assertSucceeds(getDocs(query(collection(as('cust1'), 'onlineOrders'), where('customerUid', '==', 'cust1'))));
  await assertFails(getDocs(collection(as('cust1'), 'onlineOrders')));
  await assertFails(updateDoc(doc(as('cust1'), 'onlineOrders/o1'), { status: 'completed' }));
});

test('staff update order status but cannot alter items or prices', async () => {
  const db = as('staff1');
  await assertSucceeds(updateDoc(doc(db, 'onlineOrders/o1'), { status: 'accepted', estimatedMinutes: 20 }));
  await assertFails(updateDoc(doc(db, 'onlineOrders/o1'), { subtotal: 1 }));
  await assertFails(updateDoc(doc(db, 'onlineOrders/o1'), { items: [] }));
  await assertFails(updateDoc(doc(db, 'onlineOrders/o1'), { customerUid: 'staff1' }));
});

test('customer profiles: own document, whitelisted fields only', async () => {
  await assertSucceeds(setDoc(doc(as('cust1'), 'customers/cust1'), { name: 'Ama Mensah', phone: '233241234567', marketingOptIn: true }, { merge: true }));
  await assertFails(setDoc(doc(as('cust1'), 'customers/cust1'), { role: 'admin' }, { merge: true }));
  await assertFails(setDoc(doc(as('cust1'), 'customers/cust2'), { name: 'x' }));
  await assertFails(getDoc(doc(as('cust2'), 'customers/cust1')));
  await assertSucceeds(getDoc(doc(as('staff1'), 'customers/cust1')));
});

test('SMS log is server-written and admin-read only', async () => {
  await assertFails(setDoc(doc(as('admin1'), 'smsLog/x'), { a: 1 }));
  await assertFails(getDocs(collection(as('staff1'), 'smsLog')));
  await assertSucceeds(getDocs(collection(as('admin1'), 'smsLog')));
});

test('unknown collections are closed', async () => {
  await assertFails(setDoc(doc(as('admin1'), 'whatever/x'), { a: 1 }));
});
