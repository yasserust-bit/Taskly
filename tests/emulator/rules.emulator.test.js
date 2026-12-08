'use strict';

/**
 * rules.emulator.test.js — Firestore security rules, executed against the
 * emulator with the real firestore.rules file.
 *
 * Client SDK rules is the only way to actually evaluate rules; the Admin SDK
 * bypasses them entirely, so it cannot prove anything here.
 */

const test = require('node:test');
const assert = require('node:assert');
const { emulatorHost, readRules } = require('./helpers');

const hasEmulator = Boolean(emulatorHost());
const skip = hasEmulator ? false : 'EMULATOR_BLOCKED: FIRESTORE_EMULATOR_HOST not set — start the emulator first';

let env = null;
let assertFails;
let assertSucceeds;

test.before(async () => {
  if (!hasEmulator) return;
  const rules = require('@firebase/rules-unit-testing');
  assertFails = rules.assertFails;
  assertSucceeds = rules.assertSucceeds;
  const [host, port] = emulatorHost().split(':');
  // A dedicated emulator namespace: test files run as separate parallel
  // processes, and each file clears Firestore in beforeEach, so sharing one
  // project id would let one file delete another file's seeded documents.
  env = await rules.initializeTestEnvironment({
    projectId: `${process.env.GCLOUD_PROJECT || 'demo-taskly-e2e'}-rules`,
    firestore: { host, port: Number(port), rules: readRules() }
  });
});

test.after(async () => {
  if (env) await env.cleanup();
});

test.beforeEach(async () => {
  if (env) await env.clearFirestore();
});

test('agent collections are unreadable and unwritable from the browser', { skip }, async () => {
  const owner = env.authenticatedContext('user-a').firestore();
  const anon = env.unauthenticatedContext().firestore();

  for (const collectionName of ['agentRuns', 'agentApprovals', 'agentConversations', 'agentMemories', 'agentIntegrations', 'agentUsage']) {
    await assertFails(owner.collection(collectionName).doc('x').get());
    await assertFails(owner.collection(collectionName).doc('x').set({ userId: 'user-a' }));
    await assertFails(anon.collection(collectionName).doc('x').get());
  }

  await assertFails(owner.collection('agentRuns').doc('r1').collection('steps').doc('s1').get());
  await assertFails(owner.collection('agentConversations').doc('c1').collection('messages').doc('m1').set({ content: 'x' }));
});

test('tasks are readable only by their owner', { skip }, async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().collection('tasks').doc('task-a').set({ id: 'task-a', userId: 'user-a', title: 'خاص' });
  });

  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();

  await assertSucceeds(owner.collection('tasks').doc('task-a').get());
  await assertFails(other.collection('tasks').doc('task-a').get());
  await assertFails(other.collection('tasks').doc('task-a').update({ title: 'مسروق' }));
  await assertFails(other.collection('tasks').doc('task-a').delete());

  // The owner cannot flip the reward flag or move the task's createdAt either:
  // both are server/immutable fields, not user preferences.
  await assertFails(owner.collection('tasks').doc('task-a').update({ rewarded: true }));
  await assertFails(owner.collection('tasks').doc('task-a').update({ userId: 'user-b' }));
});

test('a user cannot create a document owned by someone else', { skip }, async () => {
  const owner = env.authenticatedContext('user-a').firestore();
  await assertFails(owner.collection('tasks').doc('forged').set({ id: 'forged', userId: 'user-b', title: 'انتحال' }));
});
