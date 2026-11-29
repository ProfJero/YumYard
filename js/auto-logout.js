// js/auto-logout.js
import { auth, db } from './firebase-config.js';
import {
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {
    doc,
    getDoc,
    updateDoc,
    serverTimestamp,
    addDoc,
    collection
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// ============================================================
// AUDIT LOG (with error logging)
// ============================================================
async function writeAuditLog(data) {
    try {
        await addDoc(collection(db, 'auditLog'), data);
    } catch (e) {
        console.warn('⚠️ Audit log write failed:', e.message);
    }
}

// ============================================================
// WRITE LOGOUT LOG
// ============================================================
async function writeLogoutLog(user) {
    if (!user) return;
    try {
        const userRef = doc(db, 'users', user.uid);
        const userDoc = await getDoc(userRef);
        if (userDoc.exists()) {
            const data = userDoc.data();
            await writeAuditLog({
                userId: user.uid,
                displayName: data.displayName || data.username || 'Unknown',
                username: data.username || '',
                action: 'logout',
                timestamp: serverTimestamp(),
                email: data.email || ''
            });
        }
    } catch (error) {
        console.error('Error writing logout log:', error);
    }
}

// ============================================================
// PERFORM LOGOUT (with logout log)
// ============================================================
export async function performLogout() {
    const user = auth.currentUser;
    if (user) {
        await writeLogoutLog(user);
    }
    await signOut(auth);
    // Redirect to login page
    window.location.href = '/index.html';
}

// Expose globally for nav.js and inline onclick
window.performLogout = performLogout;

// ============================================================
// TRACK LOGIN
// ============================================================
async function trackLogin(user) {
    if (!user) return;
    try {
        const userRef = doc(db, 'users', user.uid);
        const userDoc = await getDoc(userRef);
        if (userDoc.exists()) {
            const data = userDoc.data();
            const loginCount = (data.loginCount || 0) + 1;

            await updateDoc(userRef, {
                lastLogin: serverTimestamp(),
                loginCount: loginCount,
                updatedAt: serverTimestamp(),
                failedAttempts: 0,
                lastAttempt: null
            });

            await writeAuditLog({
                userId: user.uid,
                displayName: data.displayName || data.username || 'Unknown',
                username: data.username || '',
                action: 'login',
                timestamp: serverTimestamp(),
                email: data.email || ''
            });
        }
    } catch (error) {
        console.error('Error tracking login:', error);
    }
}

// ============================================================
// CHECK AUTO LOGOUT SCHEDULES
// ============================================================
async function checkAutoLogout(user) {
    if (!user) return;
    try {
        const settingsRef = doc(db, 'config', 'settings');
        const settingsDoc = await getDoc(settingsRef);
        if (!settingsDoc.exists()) return;

        const data = settingsDoc.data();
        const schedules = data.logoutSchedules || [];
        if (schedules.length === 0) return;

        const now = new Date();
        const currentTime = now.getHours().toString().padStart(2, '0') + ':' + now.getMinutes().toString().padStart(2, '0');
        const currentDate = now.toISOString().split('T')[0];

        for (const schedule of schedules) {
            if (!schedule.enabled) continue;
            if (schedule.time !== currentTime) continue;
            if (schedule.date && schedule.date !== currentDate) continue;

            // Check target staff
            if (schedule.targetStaff && schedule.targetStaff !== 'all' && schedule.targetStaff !== user.uid) {
                continue;
            }

            console.log('⏰ Auto logout triggered for', user.uid);
            await updateDoc(doc(db, 'users', user.uid), {
                sessionToken: 'auto_' + Date.now(),
                updatedAt: serverTimestamp()
            });

            await writeAuditLog({
                userId: user.uid,
                action: 'auto_logout',
                timestamp: serverTimestamp(),
                reason: 'Scheduled logout',
                schedule: schedule
            });

            await signOut(auth);
            if (window._logoutCheckInterval) {
                clearInterval(window._logoutCheckInterval);
                window._logoutCheckInterval = null;
            }
            window.location.href = 'index.html?reason=auto_logout';
            break;
        }
    } catch (error) {
        console.error('Error checking auto logout:', error);
    }
}

// ============================================================
// INIT AUTO LOGOUT
// ============================================================
let logoutCheckInterval = null;

export function initAutoLogout() {
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            await trackLogin(user);

            if (logoutCheckInterval) {
                clearInterval(logoutCheckInterval);
                logoutCheckInterval = null;
            }

            await checkAutoLogout(user);

            logoutCheckInterval = setInterval(async () => {
                const currentUser = auth.currentUser;
                if (currentUser) {
                    await checkAutoLogout(currentUser);
                } else {
                    clearInterval(logoutCheckInterval);
                    logoutCheckInterval = null;
                }
            }, 60000);

            window._logoutCheckInterval = logoutCheckInterval;
        } else {
            if (logoutCheckInterval) {
                clearInterval(logoutCheckInterval);
                logoutCheckInterval = null;
                window._logoutCheckInterval = null;
            }
        }
    });
}