import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { doc, getDoc, getFirestore, onSnapshot, runTransaction, setDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const config = window.TABERNA_FIREBASE || {};
export const isConfigured = Boolean(config.apiKey && config.authDomain && config.projectId && config.appId);
export const app = isConfigured ? (getApps().length ? getApp() : initializeApp(config)) : null;
export const auth = app ? getAuth(app) : null;
export const db = app ? getFirestore(app) : null;
export { doc, getDoc, onSnapshot };
