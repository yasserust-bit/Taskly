'use strict';

/**
 * create-test-user.js — Creates or deletes one throwaway Firebase Auth user for
 * browser verification. It is never used by the application and never touches an
 * existing account.
 *
 *   node scripts/e2e/create-test-user.js create <prefix>
 *   node scripts/e2e/create-test-user.js delete <uid>
 */

const path = require('node:path');
const crypto = require('node:crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });

const admin = require('../../firebase-admin');

async function main() {
  const [mode, arg] = process.argv.slice(2);
  const auth = admin.auth;
  if (!auth) {
    console.error('BLOCKED: Firebase Admin SDK is not initialized (no .env credentials).');
    process.exit(2);
  }

  if (mode === 'create') {
    const prefix = arg || 'e2e3b3';
    const stamp = Date.now();
    const email = `${prefix}_${stamp}@taskly-e2e.invalid`;
    const password = `Tk-${crypto.randomBytes(12).toString('base64url')}`;
    const user = await auth.createUser({ email, password, displayName: 'E2E 3B.3' });
    console.log(JSON.stringify({ uid: user.uid, email, password }));
    return;
  }

  if (mode === 'delete') {
    if (!arg) {
      console.error('delete requires a uid');
      process.exit(2);
    }
    await auth.deleteUser(arg).catch(err => {
      if (err && err.code === 'auth/user-not-found') return;
      throw err;
    });
    console.log(`deleted ${arg}`);
    return;
  }

  console.error('usage: create-test-user.js create|delete [value]');
  process.exit(2);
}

main().catch(err => {
  console.error('FAILED:', err && err.message ? err.message : err);
  process.exit(1);
});
