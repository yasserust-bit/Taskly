'use strict';

/**
 * verify-cleanup.js — Read-only check that a temporary test-uid prefix left no
 * documents anywhere in the configured Firestore project.
 *
 * It never writes and never prints credentials or document contents.
 *   node scripts/verify-cleanup.js [prefix]
 */

const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const admin = require('../firebase-admin');

const PREFIX = process.argv[2] || 'e2e3b2_';
const COLLECTIONS = [
  'users', 'tasks', 'events', 'dailyGoals', 'focusSessions', 'agentRuns',
  'agentApprovals', 'agentUsage', 'agentConversations', 'agentMemories',
  'agentIntegrations', 'subjects', 'exams'
];

async function main() {
  const db = admin.db;
  if (!db) {
    console.error('CLEANUP_CHECK_BLOCKED: Firebase Admin SDK is not initialized (no .env credentials).');
    process.exit(2);
  }
  let total = 0;
  for (const name of COLLECTIONS) {
    const snap = await db.collection(name)
      .where('userId', '>=', PREFIX)
      .where('userId', '<', `${PREFIX}\uf8ff`)
      .limit(20)
      .get();
    if (!snap.empty) {
      total += snap.size;
      console.log(`LEFTOVER ${name}: ${snap.size} document(s) with userId starting with "${PREFIX}"`);
    }
  }
  // users are keyed by uid and also carry a `uid` field, so a field range query
  // finds them without a collection-id scan.
  const userSnap = await db.collection('users')
    .where('uid', '>=', PREFIX)
    .where('uid', '<', `${PREFIX}\uf8ff`)
    .limit(20)
    .get();
  if (!userSnap.empty) {
    total += userSnap.size;
    console.log(`LEFTOVER users: ${userSnap.size} document(s) with uid starting with "${PREFIX}"`);
  }

  console.log(total === 0 ? `CLEAN: no documents left for prefix "${PREFIX}"` : `DIRTY: ${total} leftover document(s)`);
  process.exit(total === 0 ? 0 : 1);
}

main().catch(err => {
  console.error('CLEANUP_CHECK_FAILED:', err && err.message ? err.message : err);
  process.exit(3);
});
