// js/firebase-config.js
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getAnalytics } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-analytics.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAhInYYbPMbRi_pLNo92Ms0pRSEP9tlEBo",
  authDomain: "smart-stock-6bb5c.firebaseapp.com",
  projectId: "smart-stock-6bb5c",
  storageBucket: "smart-stock-6bb5c.firebasestorage.app",
  messagingSenderId: "212205915090",
  appId: "1:212205915090:web:28ba462e3de2355ef0560b",
  measurementId: "G-XC4M2TGZZ0"
};

const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);
const auth = getAuth(app);
const db = getFirestore(app);

export { app, analytics, auth, db };