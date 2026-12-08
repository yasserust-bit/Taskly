'use strict';

/**
 * write-approval-e2e.js — Phase 3B.2 Task 2: the approval workflow against a
 * REAL Firestore database (no emulator, no fake, no in-memory store).
 *
 * What this proves:
 *   - a write plan pauses with status "awaiting_approval" and writes nothing
 *   - the exact pending step can be approved and then executes once
 *   - the result is read back from Firestore and ownership + final state checked
 *   - rejection, expiry, replay, tampering and cross-user access are refused
 *   - a failed verification is never reported as success
 *
 * Safety:
 *   - writes are enabled ONLY inside this process (writeExecutionEnabled: true);
 *     the running server keeps AGENT_WRITE_TOOLS_ENABLED=false
 *   - every document is created under throwaway uids ("e2e3b2_<stamp>_*") and
 *     deleted in the finally block, including run steps and the coin ledger
 *   - no secret is printed; the approval HMAC key is generated in memory
 *
 * Usage: node scripts/e2e/write-approval-e2e.js
 */

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });

const admin = require('../../firebase-admin');
const {
  createFirestoreDataSource,
  createFirestoreRunStore,
  createFirestoreApprovalStore,
  createApprovalService,
  createRegistry,
  buildReadOnlyTools,
  buildWriteTools,
  createAgentService,
  planFingerprint,
  RUN_STATUS
} = require('../../src/agent');
const assert = require('node:assert');

const STAMP = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
const UID_A = `e2e3b2_${STAMP}_a`;
const UID_B = `e2e3b2_${STAMP}_b`;
const SECRET = crypto.randomBytes(32).toString('hex'); // in-memory only

const results = [];
const createdTaskIds = [];

function record(name, status, detail) {
  results.push({ name, status, ...detail });
  console.log(`${status === 'pass' ? 'PASS' : 'FAIL'}  ${name}${status === 'fail' ? ` — ${detail.error}` : ''}`);
}

async function run(name, fn) {
  const startedAt = Date.now();
  try {
    const detail = await fn();
    record(name, 'pass', { ms: Date.now() - startedAt, evidence: detail || null });
  } catch (err) {
    record(name, 'fail', { ms: Date.now() - startedAt, error: err && err.message, code: err && err.code });
  }
}

if (!admin.db) {
  console.error('BLOCKED: Firebase Admin SDK is not initialized. Real-Firestore evidence cannot be produced.');
  process.exit(2);
}
const db = admin.db;

function makeClock() {
  return { ms: Date.now(), now() { return this.ms; }, advance(ms) { this.ms += ms; return this.ms; } };
}

function makeService(steps, { dataSource, clock = makeClock(), tools } = {}) {
  const ds = dataSource || createFirestoreDataSource();
  const registry = createRegistry(
    tools || [...buildReadOnlyTools({ dataSource: ds }), ...buildWriteTools({ dataSource: ds })],
    { writeExecutionEnabled: true }
  );
  const runStore = createFirestoreRunStore(() => db);
  const approvalStore = createFirestoreApprovalStore(() => db);
  const approvals = createApprovalService({ store: approvalStore, secret: SECRET, ttlMs: 120000, clock });
  const planner = {
    maxSteps: 6,
    async plan() {
      return { summary: 'E2E approval plan', steps, planHash: planFingerprint(steps), provider: 'e2e-scripted', repaired: false };
    }
  };
  return {
    service: createAgentService({ registry, planner, runStore, approvals, clock }),
    approvals, registry, clock, dataSource: ds
  };
}

function planFor(toolId, args) {
  return [{
    stepId: 's1',
    toolId,
    arguments: args,
    explanation: `E2E step for ${toolId}`,
    expectedResult: 'persisted state',
    dependencies: []
  }];
}

/**
 * Full happy path for one write tool: pause → no write → approve → execute →
 * read back → verify ownership and final state.
 */
async function approvedWriteCase({ name, uid, toolId, args, seed, assertNoWrite, assertPersisted }) {
  await run(name, async () => {
    if (seed) await seed();
    const { service } = makeService(planFor(toolId, args));

    const { run: created } = await service.startRun({ uid, request: `E2E ${toolId}` });
    assert.equal(created.status, RUN_STATUS.AWAITING_APPROVAL, 'run must pause for approval');
    const pending = created.steps.find(s => s.stepId === 's1');
    assert.equal(pending.status, 'pending_approval');

    if (assertNoWrite) await assertNoWrite();

    const minted = await service.requestApproval({ uid, runId: created.runId, stepId: 's1' });
    assert.equal(minted.scope, 'write');
    assert.ok(minted.token.includes('.'), 'token is signed');

    const approved = await service.approveApproval({ uid, runId: created.runId, stepId: 's1', token: minted.token });
    assert.equal(approved.status, 'succeeded', 'step must succeed');
    assert.equal(approved.verification.verified, true, 'post-write verification must pass');

    const evidence = await assertPersisted(approved.output);
    return { runId: created.runId, approvalId: minted.approvalId, output: approved.output, ...evidence };
  });
}

async function purgeUid(uid) {
  const collections = ['tasks', 'events', 'dailyGoals', 'focusSessions', 'agentUsage'];
  for (const name of collections) {
    const snap = await db.collection(name).where('userId', '==', uid).get();
    for (const doc of snap.docs) await doc.ref.delete();
  }
  const runs = await db.collection('agentRuns').where('userId', '==', uid).get();
  for (const r of runs.docs) {
    const steps = await r.ref.collection('steps').get();
    for (const s of steps.docs) await s.ref.delete();
    await r.ref.delete();
  }
  for (const name of ['agentApprovals', 'agentConversations', 'agentMemories']) {
    const snap = await db.collection(name).where('userId', '==', uid).get();
    for (const doc of snap.docs) await doc.ref.delete();
  }
  const user = await db.collection('users').doc(uid).get();
  if (user.exists) await user.ref.delete();
}

async function purgeLedger(taskIds) {
  for (const id of taskIds) {
    const ref = db.collection('coinTransactions').doc(`task_${id}`);
    const snap = await ref.get();
    if (snap.exists) await ref.delete();
  }
}

async function countTasks(uid) {
  const snap = await db.collection('tasks').where('userId', '==', uid).get();
  return snap.size;
}

async function main() {
  const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  console.log(`[e2e] project=${process.env.FIREBASE_PROJECT_ID} branch=${branch} commit=${commit}`);
  console.log(`[e2e] isolated uids: ${UID_A} , ${UID_B}`);
  console.log(`[e2e] server write flag AGENT_WRITE_TOOLS_ENABLED=${process.env.AGENT_WRITE_TOOLS_ENABLED || 'unset'}\n`);

  const dataSource = createFirestoreDataSource();

  await db.collection('users').doc(UID_A).set({ coins: 0, xp: 0, level: 1, completedTasks: 0, createdAtMs: Date.now(), e2e: true });
  await db.collection('users').doc(UID_B).set({ coins: 0, xp: 0, level: 1, completedTasks: 0, createdAtMs: Date.now(), e2e: true });

  /* ── 1..8 every write tool ─────────────────────────────── */

  const seededTask = await dataSource.createTask(UID_A, { title: 'مهمة E2E قبل التحديث' });
  createdTaskIds.push(seededTask.id);
  const seededDeleteTask = await dataSource.createTask(UID_A, { title: 'مهمة E2E للحذف' });
  createdTaskIds.push(seededDeleteTask.id);
  const seededEvent = await dataSource.createEvent(UID_A, { title: 'حدث E2E للحذف', date: '2026-12-22', time: '10:00' });

  await approvedWriteCase({
    name: 'create_task',
    uid: UID_A,
    toolId: 'create_task',
    args: { title: 'مهمة E2E جديدة', due: '2026-12-20', importance: 2, est: 45 },
    assertNoWrite: async () => {
      assert.equal(await countTasks(UID_A), 2, 'no write may happen before approval');
    },
    assertPersisted: async output => {
      createdTaskIds.push(output.id);
      const snap = await db.collection('tasks').doc(output.id).get();
      assert.equal(snap.exists, true);
      assert.equal(snap.data().userId, UID_A, 'ownership');
      assert.equal(snap.data().title, 'مهمة E2E جديدة');
      assert.equal(snap.data().due, '2026-12-20');
      return { docPath: `tasks/${output.id}`, stored: { userId: snap.data().userId, title: snap.data().title, due: snap.data().due } };
    }
  });

  await approvedWriteCase({
    name: 'update_task',
    uid: UID_A,
    toolId: 'update_task',
    args: { taskId: seededTask.id, title: 'مهمة E2E بعد التحديث', importance: 3 },
    assertNoWrite: async () => {
      const snap = await db.collection('tasks').doc(seededTask.id).get();
      assert.equal(snap.data().title, 'مهمة E2E قبل التحديث', 'title must not change before approval');
    },
    assertPersisted: async () => {
      const snap = await db.collection('tasks').doc(seededTask.id).get();
      assert.equal(snap.data().title, 'مهمة E2E بعد التحديث');
      assert.equal(snap.data().importance, 3);
      assert.equal(snap.data().userId, UID_A);
      return { docPath: `tasks/${seededTask.id}`, stored: snap.data().title };
    }
  });

  await approvedWriteCase({
    name: 'complete_task',
    uid: UID_A,
    toolId: 'complete_task',
    args: { taskId: seededTask.id },
    assertNoWrite: async () => {
      const snap = await db.collection('tasks').doc(seededTask.id).get();
      assert.equal(snap.data().done, false, 'task must stay open before approval');
    },
    assertPersisted: async () => {
      const snap = await db.collection('tasks').doc(seededTask.id).get();
      assert.equal(snap.data().done, true);
      const user = await db.collection('users').doc(UID_A).get();
      assert.ok((user.data().coins || 0) >= 0);
      return { docPath: `tasks/${seededTask.id}`, stored: { done: snap.data().done } };
    }
  });

  await approvedWriteCase({
    name: 'create_goal',
    uid: UID_A,
    toolId: 'create_goal',
    args: { text: 'هدف E2E', date: '2026-12-20' },
    assertNoWrite: async () => {
      const snap = await db.collection('dailyGoals').where('userId', '==', UID_A).get();
      assert.equal(snap.size, 0);
    },
    assertPersisted: async output => {
      const snap = await db.collection('dailyGoals').doc(output.id).get();
      assert.equal(snap.exists, true);
      assert.equal(snap.data().userId, UID_A);
      assert.equal(snap.data().text, 'هدف E2E');
      return { docPath: `dailyGoals/${output.id}`, stored: snap.data().text };
    }
  });

  await approvedWriteCase({
    name: 'create_calendar_event',
    uid: UID_A,
    toolId: 'create_calendar_event',
    args: { title: 'حدث E2E جديد', date: '2026-12-23', time: '12:00', end: '13:00', type: 'lecture' },
    assertNoWrite: async () => {
      const snap = await db.collection('events').doc(seededEvent.id).get();
      assert.equal(snap.data().title, 'حدث E2E للحذف');
    },
    assertPersisted: async output => {
      const snap = await db.collection('events').doc(output.id).get();
      assert.equal(snap.exists, true);
      assert.equal(snap.data().userId, UID_A);
      assert.equal(snap.data().title, 'حدث E2E جديد');
      return { docPath: `events/${output.id}`, stored: snap.data().title };
    }
  });

  await approvedWriteCase({
    name: 'delete_calendar_event',
    uid: UID_A,
    toolId: 'delete_calendar_event',
    args: { eventId: seededEvent.id, confirm: true },
    assertNoWrite: async () => {
      assert.equal((await db.collection('events').doc(seededEvent.id).get()).exists, true, 'event must exist before approval');
    },
    assertPersisted: async () => {
      assert.equal((await db.collection('events').doc(seededEvent.id).get()).exists, false);
      return { docPath: `events/${seededEvent.id}`, stored: 'deleted' };
    }
  });

  await approvedWriteCase({
    name: 'delete_task',
    uid: UID_A,
    toolId: 'delete_task',
    args: { taskId: seededDeleteTask.id, confirm: true },
    assertNoWrite: async () => {
      assert.equal((await db.collection('tasks').doc(seededDeleteTask.id).get()).exists, true);
    },
    assertPersisted: async () => {
      assert.equal((await db.collection('tasks').doc(seededDeleteTask.id).get()).exists, false);
      return { docPath: `tasks/${seededDeleteTask.id}`, stored: 'deleted' };
    }
  });

  await approvedWriteCase({
    name: 'add_study_session',
    uid: UID_A,
    toolId: 'add_study_session',
    args: { minutes: 25, source: 'agent' },
    assertNoWrite: async () => {
      const snap = await db.collection('focusSessions').where('userId', '==', UID_A).get();
      assert.equal(snap.size, 0);
    },
    assertPersisted: async output => {
      const snap = await db.collection('focusSessions').doc(output.id).get();
      assert.equal(snap.exists, true);
      assert.equal(snap.data().userId, UID_A);
      assert.equal(snap.data().minutes, 25);
      return { docPath: `focusSessions/${output.id}`, stored: snap.data().minutes };
    }
  });

  /* ── 9. rejection writes nothing ───────────────────────── */

  await run('rejection_does_not_write', async () => {
    const { service } = makeService(planFor('create_task', { title: 'مرفوضة' }));
    const { run: created } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة مرفوضة' });
    assert.equal(created.status, RUN_STATUS.AWAITING_APPROVAL);
    const before = await countTasks(UID_A);
    const minted = await service.requestApproval({ uid: UID_A, runId: created.runId, stepId: 's1' });
    const rejected = await service.rejectApproval({ uid: UID_A, runId: created.runId, stepId: 's1' });
    assert.equal(rejected.status, 'rejected');
    assert.equal(await countTasks(UID_A), before, 'rejection must not write');
    // The minted token must also be unusable afterwards.
    await assert.rejects(
      () => service.approveApproval({ uid: UID_A, runId: created.runId, stepId: 's1', token: minted.token }),
      err => err.code === 'AGENT_APPROVAL_INVALID' || err.code === 'AGENT_APPROVAL_USED'
    );
    return { approvalId: minted.approvalId };
  });

  /* ── 10. expiry ─────────────────────────────────────────── */

  await run('expired_approval_is_refused', async () => {
    const { service, clock } = makeService(planFor('create_task', { title: 'منتهية' }));
    const { run: created } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة منتهية' });
    const minted = await service.requestApproval({ uid: UID_A, runId: created.runId, stepId: 's1' });
    clock.advance(121000);
    await assert.rejects(
      () => service.approveApproval({ uid: UID_A, runId: created.runId, stepId: 's1', token: minted.token }),
      err => err.code === 'AGENT_APPROVAL_EXPIRED'
    );
    const snap = await db.collection('agentApprovals').doc(minted.approvalId).get();
    assert.equal(snap.data().usedAtMs, null, 'an expired approval stays unconsumed');
    return { approvalId: minted.approvalId };
  });

  /* ── 11. replay ─────────────────────────────────────────── */

  await run('replay_is_refused', async () => {
    const { service } = makeService(planFor('create_task', { title: 'تكرار' }));
    const { run: created } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة للتكرار' });
    const minted = await service.requestApproval({ uid: UID_A, runId: created.runId, stepId: 's1' });
    const first = await service.approveApproval({ uid: UID_A, runId: created.runId, stepId: 's1', token: minted.token });
    createdTaskIds.push(first.output.id);
    await assert.rejects(
      () => service.approveApproval({ uid: UID_A, runId: created.runId, stepId: 's1', token: minted.token }),
      err => err.code === 'AGENT_APPROVAL_USED' || err.code === 'AGENT_APPROVAL_INVALID'
    );
    const tasks = await db.collection('tasks').where('userId', '==', UID_A).get();
    const matching = tasks.docs.filter(d => d.data().title === 'تكرار');
    assert.equal(matching.length, 1, 'exactly one task from one approval');
    return { approvalId: minted.approvalId, documents: matching.length };
  });

  /* ── 12. tampering with the stored plan ─────────────────── */

  await run('tampered_plan_is_refused', async () => {
    const { service, clock } = makeService(planFor('create_task', { title: 'أصلية' }));
    const { run: created } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة ثم عدّلها' });
    const minted = await service.requestApproval({ uid: UID_A, runId: created.runId, stepId: 's1' });

    const runStore = createFirestoreRunStore(() => db);
    const tampered = {
      ...created.plan,
      steps: [{ ...created.plan.steps[0], arguments: { title: 'معدّلة بعد الموافقة' } }]
    };
    await runStore.updateRun(created.runId, UID_A, { plan: tampered });

    await assert.rejects(
      () => service.approveApproval({ uid: UID_A, runId: created.runId, stepId: 's1', token: minted.token }),
      err => err.code === 'AGENT_APPROVAL_INVALID'
    );
    const tasks = await db.collection('tasks').where('userId', '==', UID_A).get();
    assert.equal(tasks.docs.some(d => d.data().title === 'معدّلة بعد الموافقة'), false, 'tampered args never execute');
    void clock;
    return { approvalId: minted.approvalId };
  });

  /* ── 13. cross-user access ──────────────────────────────── */

  await run('cross_user_access_is_refused', async () => {
    const { service } = makeService(planFor('create_task', { title: 'تابعة لمستخدم أ' }));
    const { run: created } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة' });
    const minted = await service.requestApproval({ uid: UID_A, runId: created.runId, stepId: 's1' });

    await assert.rejects(() => service.getRun({ uid: UID_B, runId: created.runId }), err => err.code === 'AGENT_NOT_FOUND');
    await assert.rejects(
      () => service.approveApproval({ uid: UID_B, runId: created.runId, stepId: 's1', token: minted.token }),
      err => err.code === 'AGENT_NOT_FOUND'
    );
    await assert.rejects(
      () => service.requestApproval({ uid: UID_B, runId: created.runId, stepId: 's1' }),
      err => err.code === 'AGENT_NOT_FOUND'
    );
    return { runId: created.runId, approvalId: minted.approvalId };
  });

  /* ── 14. verification failure is never success ──────────── */

  await run('failed_verification_is_not_success', async () => {
    const fakeTool = {
      id: 'fake_write',
      name: 'كتابة وهمية',
      description: 'أداة اختبار لا يمكن التحقق من نتيجتها.',
      scope: 'write',
      requiresApproval: true,
      permissions: ['write:tasks'],
      timeoutMs: 5000,
      inputSchema: { type: 'object', additionalProperties: false, properties: {} },
      outputSchema: { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } },
      async handler() { return { ok: true }; },
      async verify() { return { verified: false, checks: [{ name: 'state_matches', ok: false }] }; }
    };
    const { service } = makeService(planFor('fake_write', {}), { tools: [fakeTool] });
    const { run: created } = await service.startRun({ uid: UID_A, request: 'اختبار تحقق فاشل' });
    assert.equal(created.status, RUN_STATUS.AWAITING_APPROVAL);
    const minted = await service.requestApproval({ uid: UID_A, runId: created.runId, stepId: 's1' });
    const result = await service.approveApproval({ uid: UID_A, runId: created.runId, stepId: 's1', token: minted.token });
    assert.equal(result.status, 'verification_failed');
    assert.equal(result.verification.verified, false);
    const stored = await service.getRun({ uid: UID_A, runId: created.runId });
    assert.notEqual(stored.status, RUN_STATUS.COMPLETED, 'a failed verification must not close the run as completed');
    return { stepStatus: stored.steps[0].status, runStatus: stored.status };
  });

  /* ── evidence ───────────────────────────────────────────── */

  const passed = results.filter(r => r.status === 'pass').length;
  const failed = results.filter(r => r.status === 'fail').length;
  const evidence = {
    generatedAt: new Date().toISOString(),
    branch,
    commit,
    target: 'real firestore (no emulator)',
    project: process.env.FIREBASE_PROJECT_ID || null,
    isolatedUids: [UID_A, UID_B],
    summary: { total: results.length, passed, failed },
    cases: results
  };
  const outDir = path.join(__dirname, '..', '..', 'docs', 'evidence');
  fs.mkdirSync(outDir, { recursive: true });
  // Named per phase so each phase keeps its own evidence file instead of
  // overwriting the previous one.
  const outFile = path.join(outDir, `phase${(process.env.E2E_EVIDENCE_LABEL || '3b3')}-write-approval.json`);
  fs.writeFileSync(outFile, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`\n[e2e] ${passed}/${results.length} passed, ${failed} failed`);
  console.log(`[e2e] evidence: ${path.relative(path.join(__dirname, '..', '..'), outFile)}`);
  return failed === 0 ? 0 : 1;
}

main()
  .then(code => { process.exitCode = code; })
  .catch(err => {
    console.error('E2E ABORTED:', err && err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await purgeUid(UID_A);
      await purgeUid(UID_B);
      await purgeLedger(createdTaskIds);
      console.log('[e2e] test documents removed');
    } catch (err) {
      console.error('[e2e] cleanup failed:', err && err.message);
    }
    process.exit(process.exitCode || 0);
  });
