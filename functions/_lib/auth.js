// functions/_lib/auth.js — role checks for API routes
import { HttpError } from './http.js';
import { bearerToken, verifyIdToken } from './google.js';

/** Returns { uid, email, role, name } for an active staff member or admin; throws otherwise. */
export async function requireStaff(request, env, db) {
  const { uid, email } = await verifyIdToken(bearerToken(request), env, request);
  let user = await db.get(`users/${uid}`);
  let role = user?.role;
  if (!user) {
    const admin = await db.get(`admins/${uid}`);
    if (admin) { user = admin; role = 'admin'; }
  }
  if (!user) throw new HttpError(403, 'This account is not a staff account.');
  if (user.isActive === false) throw new HttpError(403, 'This staff account is disabled.');
  return { uid, email, role: role === 'admin' ? 'admin' : 'staff', name: user.displayName || user.username || email };
}

export async function requireAdmin(request, env, db) {
  const staff = await requireStaff(request, env, db);
  if (staff.role !== 'admin') throw new HttpError(403, 'Only admins can do this.');
  return staff;
}

/** Optional customer sign-in: returns { uid, email } or null when no token was sent. */
export async function optionalUser(request, env) {
  const token = bearerToken(request);
  if (!token) return null;
  return verifyIdToken(token, env, request);
}
