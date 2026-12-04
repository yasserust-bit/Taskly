'use strict';

/**
 * Optional static Firebase Web App config fallback & deterministic auth module readiness promise.
 * Prefer setting FIREBASE_WEB_API_KEY, FIREBASE_AUTH_DOMAIN, FIREBASE_PROJECT_ID,
 * FIREBASE_STORAGE_BUCKET, FIREBASE_MESSAGING_SENDER_ID, and FIREBASE_APP_ID in .env
 * (served dynamically via /api/public-config).
 *
 * These Web SDK values are public identifiers (never put Admin private keys or AI keys here).
 */
window.__FIREBASE_CONFIG__ = window.__FIREBASE_CONFIG__ || null;

window.__TASKLY_AUTH_ERR__ = null;
window.__resolveTasklyAuth = null;
window.__rejectTasklyAuth = null;
window.__TASKLY_AUTH_READY__ = new Promise((resolve, reject) => {
  window.__resolveTasklyAuth = resolve;
  window.__rejectTasklyAuth = reject;
});
