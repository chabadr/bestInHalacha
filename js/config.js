// Fill these in from: Firebase Console → Project settings → General →
// "Your apps" → Web app → SDK setup and configuration → Config.
// These values are safe to show in the site code: access is controlled by
// firestore.rules and the Cloud Functions, not by hiding this object.
// The project is shared with the class board site (chabadr.github.io).
const LIVE_CONFIG = {
  apiKey: "AIzaSyA7tRtwggT9wB6EfoerIEao5TbuU2Dxa3E",
  authDomain: "point-3a9cf.firebaseapp.com",
  projectId: "point-3a9cf",
  storageBucket: "point-3a9cf.firebasestorage.app",
  messagingSenderId: "953498896872",
  appId: "1:953498896872:web:c8c5f7ad27f38b927a3c5d"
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
export const REGION = "me-west1";

// This site's own database in the project (the class board uses "(default)").
// Keep in sync with getFirestore('halacha') in functions/index.js and firebase.json.
export const DATABASE = "halacha";
