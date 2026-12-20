// Fill these in from: Firebase Console → Project settings → General →
// "Your apps" → Web app → SDK setup and configuration → Config.
// These values are safe to show in the site code: access is controlled by
// firestore.rules and the Cloud Functions, not by hiding this object.
const LIVE_CONFIG = {
  apiKey: "PASTE_API_KEY",
  authDomain: "PASTE_PROJECT_ID.firebaseapp.com",
  projectId: "PASTE_PROJECT_ID",
  storageBucket: "PASTE_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "PASTE_SENDER_ID",
  appId: "PASTE_APP_ID"
};

// On this computer (localhost) the site talks to the Firebase emulators,
// started with: firebase emulators:start --project demo-bestinhalacha
export const USE_EMULATORS = ['localhost', '127.0.0.1'].includes(location.hostname)
  && !new URLSearchParams(location.search).has('live');

export const firebaseConfig = USE_EMULATORS
  ? { apiKey: "demo-key", authDomain: "demo-bestinhalacha.firebaseapp.com", projectId: "demo-bestinhalacha", appId: "demo" }
  : LIVE_CONFIG;

export const isConfigured = USE_EMULATORS || !LIVE_CONFIG.apiKey.startsWith("PASTE_");

// Keep in sync with setGlobalOptions in functions/index.js.
export const REGION = "europe-west1";
