'use strict';

/**
 * Firebase Admin SDK initialization (modular firebase-admin v14+)
 * Uses environment variables for credentials (NEVER hardcode in source code).
 */

const fs = require('node:fs');
const { initializeApp, getApp, getApps, cert, applicationDefault } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { getStorage } = require('firebase-admin/storage');

let _app = null;
let _db = null;
let _auth = null;
let _storage = null;
let _initialized = false;

function getCredential() {
  const gacPath = (process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (gacPath && fs.existsSync(gacPath)) {
    return applicationDefault();
  }

  const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();

  if (!projectId || !clientEmail || !privateKey) {
    return null;
  }
  return cert({ projectId, clientEmail, privateKey });
}

function initFirebase() {
  if (_initialized) return;
  _initialized = true;

  if (getApps().length > 0) {
    _app = getApp();
    _db = getFirestore(_app);
    _auth = getAuth(_app);
    _storage = getStorage(_app);
    return;
  }

  const credential = getCredential();
  if (!credential) {
    console.warn('[firebase-admin] Running without Firebase credentials — set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY in .env');
    return;
  }

  _app = initializeApp({
    credential,
    storageBucket: (process.env.FIREBASE_STORAGE_BUCKET || `${process.env.FIREBASE_PROJECT_ID}.appspot.com`).trim()
  });

  _db = getFirestore(_app);
  _db.settings({ ignoreUndefinedProperties: true });
  _auth = getAuth(_app);
  _storage = getStorage(_app);

  console.log('[firebase-admin] Connected to project:', process.env.FIREBASE_PROJECT_ID);
}

initFirebase();

// A real network call proves the credential works: a missing uid answers
// auth/user-not-found only after Google accepted the service account. Without
// this, a broken credential (bad key, or a server clock far from real time)
// looks exactly like an expired user session.
let _credentialCheck = null;

async function credentialSelfCheck() {
  if (_credentialCheck) return _credentialCheck;
  if (!_app || !_auth) {
    _credentialCheck = { ok: false, checked: true, error: 'Firebase Admin غير مهيأ على السيرفر' };
    return _credentialCheck;
  }
  try {
    await _auth.getUser('taskly-credential-selfcheck');
    _credentialCheck = { ok: true, checked: true };
  } catch (err) {
    if (err && err.code === 'auth/user-not-found') {
      _credentialCheck = { ok: true, checked: true };
    } else {
      _credentialCheck = { ok: false, checked: true, error: String((err && err.message) || err) };
    }
  }
  return _credentialCheck;
}

function credentialStatus() {
  return _credentialCheck || { ok: false, checked: false };
}

module.exports = {
  get app() { return _app; },
  get db() { return _db; },
  get auth() { return _auth; },
  get storage() { return _storage; },
  credentialSelfCheck,
  credentialStatus,
  FieldValue
};
