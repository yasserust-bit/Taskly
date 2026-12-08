'use strict';

/**
 * helpers.js — Shared setup for the Firestore *emulator* suite.
 *
 * These tests talk to a real Firestore server (the emulator) through the real
 * Admin SDK and the real production stores. They never use tests/agent/
 * fake-firestore.js: a fake would hide transaction, index and rules behaviour
 * and must not be reported as emulator coverage.
 *
 * The emulator is selected by FIRESTORE_EMULATOR_HOST, which the Admin SDK
 * honours automatically.
 */

const path = require('node:path');
const fs = require('node:fs');

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-taskly-e2e';

function emulatorHost() {
  return String(process.env.FIRESTORE_EMULATOR_HOST || '').trim();
}

function assertEmulator() {
  if (!emulatorHost()) {
    throw new Error(
      'EMULATOR_NOT_CONFIGURED: FIRESTORE_EMULATOR_HOST is not set. ' +
      'Run `npm run test:emulator`, which starts the emulator and sets it.'
    );
  }
}

/** The production Admin SDK handle, redirected to the emulator by env. */
function emulatorDb() {
  assertEmulator();
  // .env is only read to give firebase-admin credentials; the emulator ignores them.
  require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });
  const admin = require('../../firebase-admin');
  if (!admin.db) {
    throw new Error(
      'EMULATOR_NOT_CONFIGURED: Firebase Admin SDK could not initialize. ' +
      'FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY are missing.'
    );
  }
  return admin.db;
}

/** Production data-source adapter, redirected to the emulator. */
function emulatorDataSource() {
  assertEmulator();
  return require('../../src/agent/data/firestore-data-source').createFirestoreDataSource();
}

function readRules() {
  return fs.readFileSync(path.join(__dirname, '..', '..', 'firestore.rules'), 'utf8');
}

/** Removes every document created by a test uid, so runs are repeatable. */
async function purgeUid(db, uid) {
  const collections = ['tasks', 'events', 'dailyGoals', 'focusSessions', 'agentUsage'];
  for (const name of collections) {
    const snap = await db.collection(name).where('userId', '==', uid).get();
    for (const doc of snap.docs) await doc.ref.delete();
  }
  const runs = await db.collection('agentRuns').where('userId', '==', uid).get();
  for (const run of runs.docs) {
    const steps = await run.ref.collection('steps').get();
    for (const step of steps.docs) await step.ref.delete();
    await run.ref.delete();
  }
  const approvals = await db.collection('agentApprovals').where('userId', '==', uid).get();
  for (const doc of approvals.docs) await doc.ref.delete();
  const conversations = await db.collection('agentConversations').where('userId', '==', uid).get();
  for (const conv of conversations.docs) {
    const msgs = await conv.ref.collection('messages').get();
    for (const msg of msgs.docs) await msg.ref.delete();
    await conv.ref.delete();
  }
  const memories = await db.collection('agentMemories').where('userId', '==', uid).get();
  for (const doc of memories.docs) await doc.ref.delete();
  const user = await db.collection('users').doc(uid).get();
  if (user.exists) await user.ref.delete();
}

module.exports = {
  PROJECT_ID,
  emulatorHost,
  assertEmulator,
  emulatorDb,
  emulatorDataSource,
  readRules,
  purgeUid
};
