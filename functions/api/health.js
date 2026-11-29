import { json } from '../_lib/http.js';
import { smsConfigured } from '../_lib/sms.js';
import { isFirestoreConfigured } from '../_lib/google.js';

export const onRequestGet = ({ env }) => json({ ok: true, sms: smsConfigured(env), firestore: isFirestoreConfigured(env) });
