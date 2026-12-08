'use strict';

/**
 * agent-core.emulator.test.js — Phase 3B.2 Firestore *emulator* integration.
 *
 * Runs the production stores and the production Firestore data-source adapter
 * against a real Firestore server. Nothing here is mocked: no fake-firestore,
 * no in-memory store, no stubbed provider.
 *
 * Coverage:
 *   - AgentRun persistence, retrieval, append-only step trace, uid scoping
 *   - Approval creation, atomic single-use consumption, expiry, replay
 *   - Conversation + message persistence and ownership
 *   - Memory persistence and uid isolation
 *   - Usage records, aggregation and quota evaluation
 *   - Write operations and post-write verification through the tool catalog
 *
 * Everything is namespaced per run under a unique uid and deleted afterwards.
 */

const test = require('node:test');
const assert = require('node:assert');

const {
  emulatorDb,
  emulatorDataSource,
  purgeUid,
  emulatorHost
} = require('./helpers');

const {
  createFirestoreRunStore,
  createFirestoreApprovalStore,
  createApprovalService,
  createConversationStore,
  createMemoryStore,
  createUsageStore,
  createRegistry,
  buildWriteTools,
  createAgentService,
  executePlan,
  planFingerprint,
  evaluateQuota,
  limitsFromEnv,
  RUN_STATUS
} = require('../../src/agent');

const hasEmulator = Boolean(emulatorHost());
const skip = hasEmulator ? false : 'EMULATOR_BLOCKED: FIRESTORE_EMULATOR_HOST not set — start the emulator first';

const RUN = `emu_${Date.now()}`;
const UID_A = `${RUN}_a`;
const UID_B = `${RUN}_b`;

let db;

test.before(async () => {
  if (!hasEmulator) return;
  db = emulatorDb();
  // toggleTask / getUserSummary require a user document.
  await db.collection('users').doc(UID_A).set({ coins: 0, xp: 0, level: 1, completedTasks: 0, createdAtMs: Date.now() });
  await db.collection('users').doc(UID_B).set({ coins: 0, xp: 0, level: 1, completedTasks: 0, createdAtMs: Date.now() });
});

test.after(async () => {
  if (!hasEmulator) return;
  await purgeUid(db, UID_A);
  await purgeUid(db, UID_B);
});

/* ── Agent runs ─────────────────────────────────────────────── */

test('agent runs persist, retrieve with step trace, and stay uid-scoped', { skip }, async () => {
  const store = createFirestoreRunStore(() => db);
  const created = await store.createRun({
    runId: `${RUN}_run1`,
    userId: UID_A,
    status: 'planning',
    request: 'اعرض مهامي',
    createdAtMs: Date.now(),
    stepCount: 0
  });
  assert.equal(created.runId, `${RUN}_run1`);

  await store.appendStep(`${RUN}_run1`, UID_A, {
    stepId: 's1', index: 0, toolId: 'list_tasks', status: 'succeeded',
    arguments: { status: 'open' }, output: { count: 2 }, userId: UID_A
  });

  const fetched = await store.getRun(`${RUN}_run1`, UID_A);
  assert.equal(fetched.userId, UID_A);
  assert.equal(fetched.steps.length, 1);
  assert.equal(fetched.steps[0].toolId, 'list_tasks');

  // Cross-user read is reported as "not found", never "forbidden".
  await assert.rejects(() => store.getRun(`${RUN}_run1`, UID_B), err => err.code === 'AGENT_NOT_FOUND');
  await assert.rejects(() => store.updateRun(`${RUN}_run1`, UID_B, { status: 'failed' }), err => err.code === 'AGENT_NOT_FOUND');

  // Duplicate run id is rejected by the atomic create().
  await assert.rejects(
    () => store.createRun({ runId: `${RUN}_run1`, userId: UID_A, status: 'planning' }),
    err => err.code === 'AGENT_DUPLICATE_RUN'
  );

  // Credential-shaped fields are redacted before persistence.
  const redacted = await store.createRun({
    runId: `${RUN}_redact`, userId: UID_A, status: 'planning', request: 'x',
    apiKey: 'should-never-be-stored', nested: { authorization: 'Bearer abc' }
  });
  assert.equal(redacted.apiKey, '[redacted]');
  assert.equal(redacted.nested.authorization, '[redacted]');

  const list = await store.listRuns(UID_A, 10);
  assert.ok(list.every(r => r.runId.startsWith(RUN)));
});

test('run status transitions are persisted atomically in order', { skip }, async () => {
  const store = createFirestoreRunStore(() => db);
  await store.createRun({ runId: `${RUN}_run2`, userId: UID_A, status: 'planning', request: 'x', createdAtMs: Date.now() });
  await store.updateRun(`${RUN}_run2`, UID_A, { status: 'running', planHash: 'h1' });
  const after = await store.updateRun(`${RUN}_run2`, UID_A, { status: 'completed', succeededCount: 1 });
  assert.equal(after.status, 'completed');
  assert.equal(after.planHash, 'h1');
});

/* ── Approvals ──────────────────────────────────────────────── */

test('approvals are single-use under concurrent consumption', { skip }, async () => {
  const store = createFirestoreApprovalStore(() => db);
  const svc = createApprovalService({ store, secret: 'x'.repeat(48), ttlMs: 120000 });
  const step = { stepId: 's1', toolId: 'create_task', arguments: { title: 't' } };
  const tool = { scope: 'write', id: 'create_task' };

  const minted = await svc.requestApproval({ uid: UID_A, runId: `${RUN}_run1`, planHash: 'ph1', step, tool });
  const attempts = await Promise.all(
    Array.from({ length: 5 }, () => svc.consumeApproval({
      uid: UID_A, token: minted.token, runId: `${RUN}_run1`, planHash: 'ph1', step, tool
    }).then(() => true).catch(err => err.code))
  );
  assert.equal(attempts.filter(a => a === true).length, 1, 'exactly one consumer may win');
  assert.equal(attempts.filter(a => a === 'AGENT_APPROVAL_USED').length, 4, 'replay is refused');

  const row = await store.get(minted.approvalId);
  assert.ok(row.usedAtMs, 'usage is recorded in Firestore');
  assert.equal(row.status, 'used');
});

test('approval expiry, uid mismatch and plan tampering are refused', { skip }, async () => {
  const store = createFirestoreApprovalStore(() => db);
  let now = Date.now();
  const clock = { now: () => now };
  const svc = createApprovalService({ store, secret: 'y'.repeat(48), ttlMs: 60000, clock });
  const step = { stepId: 's1', toolId: 'create_task', arguments: { title: 't' } };
  const tool = { scope: 'write', id: 'create_task' };

  const expired = await svc.requestApproval({ uid: UID_A, runId: `${RUN}_run1`, planHash: 'ph1', step, tool });
  now += 61000;
  await assert.rejects(
    () => svc.consumeApproval({ uid: UID_A, token: expired.token, runId: `${RUN}_run1`, planHash: 'ph1', step, tool }),
    err => err.code === 'AGENT_APPROVAL_EXPIRED'
  );

  const other = await svc.requestApproval({ uid: UID_A, runId: `${RUN}_run1`, planHash: 'ph1', step, tool });
  await assert.rejects(
    () => svc.consumeApproval({ uid: UID_B, token: other.token, runId: `${RUN}_run1`, planHash: 'ph1', step, tool }),
    err => err.code === 'AGENT_APPROVAL_INVALID'
  );

  const tampered = { ...step, arguments: { title: 'something else' } };
  await assert.rejects(
    () => svc.consumeApproval({ uid: UID_A, token: other.token, runId: `${RUN}_run1`, planHash: 'ph1', step: tampered, tool }),
    err => err.code === 'AGENT_APPROVAL_INVALID'
  );

  const current = await store.get(other.approvalId);
  assert.equal(current.usedAtMs, null, 'failed attempts must not consume the approval');
});

/* ── Conversations and messages ─────────────────────────────── */

test('conversations and messages persist and are uid-scoped', { skip }, async () => {
  const store = createConversationStore(() => db);
  const conv = await store.create(UID_A, { title: 'محادثة اختبار' });
  await store.appendMessage(UID_A, conv.id, { role: 'user', content: 'اعرض مهامي' });
  await store.appendMessage(UID_A, conv.id, { role: 'assistant', content: 'تمام' });

  const got = await store.get(UID_A, conv.id);
  assert.equal(got.messages.length, 2);
  assert.equal(got.messageCount, 2);
  assert.equal(got.messages[0].role, 'user');

  await assert.rejects(() => store.get(UID_B, conv.id), err => err.code === 'AGENT_NOT_FOUND');
  await assert.rejects(() => store.appendMessage(UID_B, conv.id, { role: 'user', content: 'x' }), err => err.code === 'AGENT_NOT_FOUND');

  await store.rename(UID_A, conv.id, 'اسم جديد');
  assert.equal((await store.get(UID_A, conv.id)).title, 'اسم جديد');

  const list = await store.list(UID_A, 10);
  assert.ok(list.some(c => c.id === conv.id));

  await store.remove(UID_A, conv.id);
  await assert.rejects(() => store.get(UID_A, conv.id), err => err.code === 'AGENT_NOT_FOUND');
  const orphan = await db.collection('agentConversations').doc(conv.id).collection('messages').get();
  assert.equal(orphan.size, 0, 'messages are deleted with their conversation');
});

/* ── Memory ─────────────────────────────────────────────────── */

test('memories persist per uid and never leak across accounts', { skip }, async () => {
  const store = createMemoryStore(() => db);
  const mem = await store.create(UID_A, { type: 'preference', content: 'أفضل المذاكرة صباحًا' });
  assert.equal(mem.userId, UID_A);

  const mine = await store.list(UID_A, 50);
  assert.ok(mine.some(m => m.id === mem.id));
  assert.equal((await store.list(UID_B, 50)).length, 0);

  await assert.rejects(() => store.remove(UID_B, mem.id), err => err.code === 'AGENT_NOT_FOUND');
  await store.remove(UID_A, mem.id);
  assert.equal((await store.list(UID_A, 50)).length, 0);
});

/* ── Usage and quota ────────────────────────────────────────── */

test('usage records aggregate per uid and drive quota decisions', { skip }, async () => {
  const store = createUsageStore(() => db, { clock: { now: () => Date.now() } });
  await store.record(UID_A, { provider: 'gemini', inputTokens: 1000, outputTokens: 500, usageSource: 'provider_reported' });
  await store.record(UID_A, { provider: 'gemini', audioInputMs: 30000, audioOutputMs: 30000, usageSource: 'estimated', estimateNotes: 'session length' });
  await store.record(UID_A, { provider: 'gemini', usageSource: 'unavailable' });
  await store.record(UID_B, { provider: 'gemini', inputTokens: 9, outputTokens: 1, usageSource: 'provider_reported' });

  const summary = await store.summary(UID_A);
  assert.equal(summary.totals.records, 3);
  assert.equal(summary.totals.inputTokens, 1000);
  assert.equal(summary.totals.outputTokens, 500);
  assert.equal(summary.totals.audioInputMs, 30000);
  assert.equal(summary.totals.estimatedRecords, 1);
  assert.equal(summary.totals.unavailableRecords, 1);

  const other = await store.summary(UID_B);
  assert.equal(other.totals.inputTokens, 9, 'usage never aggregates across users');

  const limits = { maxRunsPerDay: 2, maxTokensPerDay: 1000, maxVoiceMinutesPerDay: 1 };
  const blocked = evaluateQuota({ summary, limits, runsToday: 2 });
  assert.equal(blocked.allowed, false);
  assert.deepEqual(blocked.reasons.sort(), ['agent_runs_daily_limit', 'tokens_daily_limit', 'voice_minutes_daily_limit']);

  const allowed = evaluateQuota({ summary: { totals: {} }, limits: limitsFromEnv({}), runsToday: 0 });
  assert.equal(allowed.allowed, true);
});

/* ── Write operations through the tool catalog ──────────────── */

test('write tools persist to Firestore and are verified by re-reading it', { skip }, async () => {
  const dataSource = emulatorDataSource();
  const registry = createRegistry(buildWriteTools({ dataSource }), { writeExecutionEnabled: true });

  const runTool = async (id, args) => {
    const checked = registry.validateCall({ toolId: id, args, allowWrite: true });
    const output = await checked.tool.handler(args, { uid: UID_A });
    const verification = await checked.tool.verify(args, output, { uid: UID_A });
    return { output, verification };
  };

  const created = await runTool('create_task', { title: 'مهمة emulator', due: '2026-12-20', importance: 2, est: 30 });
  assert.equal(created.verification.verified, true);
  const taskDoc = await db.collection('tasks').doc(created.output.id).get();
  assert.equal(taskDoc.data().userId, UID_A);
  assert.equal(taskDoc.data().title, 'مهمة emulator');

  const updated = await runTool('update_task', { taskId: created.output.id, title: 'مهمة محدّثة' });
  assert.equal(updated.verification.verified, true);
  assert.equal((await db.collection('tasks').doc(created.output.id).get()).data().title, 'مهمة محدّثة');

  const completed = await runTool('complete_task', { taskId: created.output.id });
  assert.equal(completed.verification.verified, true);
  assert.equal((await db.collection('tasks').doc(created.output.id).get()).data().done, true);

  const goal = await runTool('create_goal', { text: 'هدف emulator' });
  assert.equal(goal.verification.verified, true);
  assert.equal((await db.collection('dailyGoals').doc(goal.output.id).get()).data().userId, UID_A);

  const event = await runTool('create_calendar_event', { title: 'حدث emulator', date: '2026-12-21', time: '10:00' });
  assert.equal(event.verification.verified, true);
  assert.equal((await db.collection('events').doc(event.output.id).get()).data().userId, UID_A);

  const session = await runTool('add_study_session', { minutes: 25 });
  assert.equal(session.verification.verified, true);
  assert.equal((await db.collection('focusSessions').doc(session.output.id).get()).data().minutes, 25);

  const deletedEvent = await runTool('delete_calendar_event', { eventId: event.output.id, confirm: true });
  assert.equal(deletedEvent.verification.verified, true);
  assert.equal((await db.collection('events').doc(event.output.id).get()).exists, false);

  const deletedTask = await runTool('delete_task', { taskId: created.output.id, confirm: true });
  assert.equal(deletedTask.verification.verified, true);
  assert.equal((await db.collection('tasks').doc(created.output.id).get()).exists, false);
});

test('a write tool cannot touch another account\'s document', { skip }, async () => {
  const dataSource = emulatorDataSource();
  const registry = createRegistry(buildWriteTools({ dataSource }), { writeExecutionEnabled: true });

  const foreign = await dataSource.createTask(UID_B, { title: 'خاص بمستخدم آخر' });
  const checked = registry.validateCall({ toolId: 'delete_task', args: { taskId: foreign.id, confirm: true }, allowWrite: true });

  await assert.rejects(() => checked.tool.handler({ taskId: foreign.id, confirm: true }, { uid: UID_A }), err => err.code === 'AGENT_NOT_FOUND');
  assert.equal((await db.collection('tasks').doc(foreign.id).get()).exists, true, 'the foreign task must survive');
});

/* ── Full approval workflow against the emulator ────────────── */

test('a write step pauses, then executes exactly once after approval', { skip }, async () => {
  const dataSource = emulatorDataSource();
  const registry = createRegistry(
    [...buildWriteTools({ dataSource }), ...require('../../src/agent').buildReadOnlyTools({ dataSource })],
    { writeExecutionEnabled: true }
  );
  const runStore = createFirestoreRunStore(() => db);
  const approvalStore = createFirestoreApprovalStore(() => db);
  const clock = { now: () => Date.now() };
  const approvals = createApprovalService({ store: approvalStore, secret: 'z'.repeat(48), ttlMs: 120000, clock });

  const steps = [{
    stepId: 's1', toolId: 'create_task', arguments: { title: 'موافقة emulator' },
    explanation: 'إنشاء مهمة', expectedResult: 'مهمة', dependencies: []
  }];
  const planner = {
    maxSteps: 6,
    plan: async () => ({ summary: 'إنشاء مهمة', steps, planHash: planFingerprint(steps), provider: 'scripted', repaired: false })
  };
  const service = createAgentService({ registry, planner, runStore, approvals, clock });

  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة' });
  assert.equal(run.status, RUN_STATUS.AWAITING_APPROVAL);
  let tasks = await db.collection('tasks').where('userId', '==', UID_A).get();
  assert.equal(tasks.size, 0, 'no write may happen before approval');

  const minted = await service.requestApproval({ uid: UID_A, runId: run.runId, stepId: 's1' });
  const result = await service.approveApproval({ uid: UID_A, runId: run.runId, stepId: 's1', token: minted.token });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.verification.verified, true);

  tasks = await db.collection('tasks').where('userId', '==', UID_A).get();
  assert.equal(tasks.size, 1);
  assert.equal(tasks.docs[0].data().title, 'موافقة emulator');

  const finalRun = await service.getRun({ uid: UID_A, runId: run.runId });
  assert.equal(finalRun.status, RUN_STATUS.COMPLETED);

  // Replay: the same token can never execute again.
  await assert.rejects(
    () => service.approveApproval({ uid: UID_A, runId: run.runId, stepId: 's1', token: minted.token }),
    err => err.code === 'AGENT_APPROVAL_USED' || err.code === 'AGENT_APPROVAL_EXPIRED'
  );
  tasks = await db.collection('tasks').where('userId', '==', UID_A).get();
  assert.equal(tasks.size, 1, 'replay must not create a second task');
});

test('verification failure is never reported as success', { skip }, async () => {
  const runStore = createFirestoreRunStore(() => db);
  const registry = createRegistry([{
    id: 'fake_write',
    name: 'كتابة وهمية',
    description: 'أداة اختبار تكتب شيئًا لا يمكن التحقق منه.',
    scope: 'write',
    requiresApproval: true,
    permissions: ['write:tasks'],
    timeoutMs: 5000,
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    outputSchema: { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } },
    async handler() { return { ok: true }; },
    async verify() { return { verified: false, checks: [{ name: 'state_matches', ok: false }] }; }
  }], { writeExecutionEnabled: true });

  const plan = {
    summary: 'كتابة تفشل في التحقق',
    steps: [{ stepId: 's1', toolId: 'fake_write', arguments: {}, explanation: 'اختبار', expectedResult: 'x', dependencies: [] }]
  };

  // executePlan appends to a stored run, so the run has to exist first — exactly
  // as createAgentService.startRun creates it before executing.
  const runId = `${RUN}_verify_fail`;
  const createdAtMs = Date.now();
  await runStore.createRun({
    runId,
    userId: UID_A,
    status: RUN_STATUS.RUNNING,
    request: 'اختبار فشل التحقق',
    plan: null,
    planHash: null,
    createdAtMs,
    createdAt: new Date(createdAtMs).toISOString()
  });

  const result = await executePlan({
    runId, uid: UID_A, plan, registry, runStore,
    verify: true, clock: { now: () => Date.now() },
    // The write gate stops a write step that arrives without an approval token,
    // so one is supplied here to reach the verifier. Token authenticity is not
    // what this test covers — approval issuance/consumption are asserted in the
    // approval tests above and in the real-Firestore E2E suite.
    approvalTokens: { s1: 'verify-fail-test-token' }
  });

  assert.equal(result.steps[0].status, 'verification_failed');
  assert.notEqual(result.status, RUN_STATUS.COMPLETED);
  assert.equal(result.verificationFailures, 1);
  const stored = await runStore.getRun(runId, UID_A);
  assert.equal(stored.steps[0].verification.verified, false);
});
