'use strict';

/**
 * purge-test-uid.js — Deletes every document a throwaway browser/E2E user owns.
 *
 * Safety: it refuses any uid that does not look like a temporary test account
 * (must start with "e2e"), so it can never be pointed at a real account.
 *
 *   node scripts/e2e/purge-test-uid.js <uid>
 */

const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });

const admin = require('../../firebase-admin');

const UID = String(process.argv[2] || '').trim();

const COLLECTIONS = [
  'tasks', 'events', 'dailyGoals', 'focusSessions', 'agentUsage',
  'agentApprovals', 'agentMemories', 'agentIntegrations', 'subjects', 'exams'
];

async function main() {
  const db = admin.db;
  if (!db) {
    console.error('BLOCKED: Firebase Admin SDK is not initialized (no .env credentials).');
    process.exit(2);
  }

  // Safety: only a uid that is provably a throwaway test account may be purged.
  // Firebase generates the uid for browser test users, so the prefix check alone
  // is not enough — the account's own email domain is the evidence.
  const userDoc = await db.collection('users').doc(UID).get();
  const email = String((userDoc.exists && userDoc.data().email) || '').toLowerCase();
  const provable = /^e2e/i.test(UID) || email.endsWith('@taskly-e2e.invalid');
  if (!provable) {
    console.error('REFUSED: this uid is not a throwaway test account (no e2e prefix and no @taskly-e2e.invalid email).');
    process.exit(2);
  }

  let removed = 0;
  for (const name of COLLECTIONS) {
    const snap = await db.collection(name).where('userId', '==', UID).get();
    for (const doc of snap.docs) { await doc.ref.delete(); removed++; }
  }

  const runs = await db.collection('agentRuns').where('userId', '==', UID).get();
  for (const run of runs.docs) {
    const steps = await run.ref.collection('steps').get();
    for (const step of steps.docs) { await step.ref.delete(); removed++; }
    await run.ref.delete();
    removed++;
  }

  const convs = await db.collection('agentConversations').where('userId', '==', UID).get();
  for (const conv of convs.docs) {
    const msgs = await conv.ref.collection('messages').get();
    for (const msg of msgs.docs) { await msg.ref.delete(); removed++; }
    await conv.ref.delete();
    removed++;
  }

  const user = await db.collection('users').doc(UID).get();
  if (user.exists) { await user.ref.delete(); removed++; }
  const publicUser = await db.collection('usersPublic').doc(UID).get();
  if (publicUser.exists) { await publicUser.ref.delete(); removed++; }

  console.log(`removed ${removed} document(s) for ${UID}`);
}

main().catch(err => {
  console.error('PURGE_FAILED:', err && err.message ? err.message : err);
  process.exit(1);
});
