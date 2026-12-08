'use strict';

/**
 * phase3b-approvals.test.js — Integration tests for approval-gated execution.
 *
 * The planner, executor, approval service and write tools are exercised together
 * over an in-memory data source and in-memory approval store. No Firestore and no
 * provider calls are involved; these are not live-provider tests.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createAgentService,
  createPlanner,
  createRegistry,
  createMemoryRunStore,
  createMemoryApprovalStore,
  createApprovalService,
  buildWriteTools,
  buildReadOnlyTools
} = require('../../src/agent');
const { createFixtureDataSource, createStubLlm, fixedClock, UID_A, UID_B } = require('./helpers');

const SECRET = 'phase3b-test-secret-0123456789abcdef';

function writePlan(title = 'مهمة من الاختبار') {
  return {
    summary: 'سأنشئ مهمة جديدة.',
    steps: [{
      stepId: 'w1',
      toolId: 'create_task',
      arguments: { title },
      explanation: 'طلب المستخدم إنشاء مهمة',
      expectedResult: 'مهمة جديدة',
      dependencies: []
    }]
  };
}

function setup({ clock = fixedClock(), secret = SECRET, store = null, title } = {}) {
  const dataSource = createFixtureDataSource();
  const registry = createRegistry(buildWriteTools({ dataSource }), { writeExecutionEnabled: true });
  const approvalStore = store || createMemoryApprovalStore();
  const approvals = createApprovalService({ store: approvalStore, secret, clock, ttlMs: 5 * 60 * 1000 });
  const llm = createStubLlm([JSON.stringify(writePlan(title))]);
  const planner = createPlanner({ registry, llm, clock });
  const runStore = createMemoryRunStore();
  const service = createAgentService({ registry, planner, runStore, approvals, clock });
  return { dataSource, registry, approvals, approvalStore, runStore, service, clock, llm };
}

test('a write plan stops at pending_approval and writes nothing', async () => {
  const { dataSource, service } = setup();
  const before = (await dataSource.getTasks(UID_A)).length;

  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة جديدة' });
  assert.equal(run.status, 'awaiting_approval');
  assert.equal(run.steps[0].status, 'pending_approval');
  assert.equal(run.steps[0].error.code, 'AGENT_APPROVAL_REQUIRED');
  assert.equal((await dataSource.getTasks(UID_A)).length, before, 'no backend write before approval');
});

test('an accepted approval executes exactly once and verifies the write', async () => {
  const { dataSource, service } = setup();
  const before = (await dataSource.getTasks(UID_A)).length;
  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة جديدة' });

  const approval = await service.requestApproval({ uid: UID_A, runId: run.runId, stepId: 'w1' });
  assert.ok(approval.token);

  const result = await service.approveApproval({ uid: UID_A, runId: run.runId, stepId: 'w1', token: approval.token });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.verification.verified, true);
  assert.equal((await dataSource.getTasks(UID_A)).length, before + 1);
});

test('an approval token cannot be replayed (duplicate execution)', async () => {
  const { dataSource, service } = setup();
  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة جديدة' });
  const approval = await service.requestApproval({ uid: UID_A, runId: run.runId, stepId: 'w1' });

  await service.approveApproval({ uid: UID_A, runId: run.runId, stepId: 'w1', token: approval.token });
  const afterFirst = (await dataSource.getTasks(UID_A)).length;

  await assert.rejects(
    () => service.approveApproval({ uid: UID_A, runId: run.runId, stepId: 'w1', token: approval.token }),
    err => err.code === 'AGENT_APPROVAL_USED'
  );
  assert.equal((await dataSource.getTasks(UID_A)).length, afterFirst, 'replay must not write again');
});

test('an expired approval is refused', async () => {
  const { service, clock } = setup();
  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة جديدة' });
  const approval = await service.requestApproval({ uid: UID_A, runId: run.runId, stepId: 'w1' });

  clock.advance(6 * 60 * 1000);
  await assert.rejects(
    () => service.approveApproval({ uid: UID_A, runId: run.runId, stepId: 'w1', token: approval.token }),
    err => err.code === 'AGENT_APPROVAL_EXPIRED'
  );
});

test('tampered step arguments invalidate the approval', async () => {
  const { service, approvals, registry } = setup();
  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة جديدة' });
  const approval = await service.requestApproval({ uid: UID_A, runId: run.runId, stepId: 'w1' });

  const step = run.plan.steps[0];
  const tool = registry.get(step.toolId);
  await assert.rejects(
    () => approvals.consumeApproval({
      uid: UID_A,
      token: approval.token,
      runId: run.runId,
      planHash: run.planHash,
      step: { ...step, arguments: { title: 'عنوان مختلف تمامًا' } },
      tool
    }),
    err => err.code === 'AGENT_APPROVAL_INVALID'
  );
});

test('an approval belongs to one user and one run', async () => {
  const { service, approvals, registry, dataSource } = setup();
  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة جديدة' });
  const approval = await service.requestApproval({ uid: UID_A, runId: run.runId, stepId: 'w1' });
  const step = run.plan.steps[0];
  const tool = registry.get(step.toolId);

  await assert.rejects(
    () => approvals.consumeApproval({ uid: UID_B, token: approval.token, runId: run.runId, planHash: run.planHash, step, tool }),
    err => err.code === 'AGENT_APPROVAL_INVALID'
  );

  await assert.rejects(
    () => approvals.consumeApproval({ uid: UID_A, token: approval.token, runId: 'run_other', planHash: run.planHash, step, tool }),
    err => err.code === 'AGENT_APPROVAL_INVALID'
  );

  // Another account cannot even read the run.
  await assert.rejects(() => service.getRun({ uid: UID_B, runId: run.runId }), err => err.code === 'AGENT_NOT_FOUND');
  assert.equal((await dataSource.getTasks(UID_A)).length, 3);
});

test('a rejected approval executes nothing', async () => {
  const { dataSource, service } = setup();
  const before = (await dataSource.getTasks(UID_A)).length;
  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة جديدة' });

  const result = await service.rejectApproval({ uid: UID_A, runId: run.runId, stepId: 'w1' });
  assert.equal(result.status, 'rejected');
  assert.equal((await dataSource.getTasks(UID_A)).length, before);
});

test('an executed step cannot be rejected afterwards and keeps its trace', async () => {
  const { service } = setup();
  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة جديدة' });
  const approval = await service.requestApproval({ uid: UID_A, runId: run.runId, stepId: 'w1' });
  await service.approveApproval({ uid: UID_A, runId: run.runId, stepId: 'w1', token: approval.token });

  await assert.rejects(
    () => service.rejectApproval({ uid: UID_A, runId: run.runId, stepId: 'w1' }),
    err => err.code === 'AGENT_APPROVAL_USED'
  );
  const stored = await service.getRun({ uid: UID_A, runId: run.runId });
  assert.equal(stored.steps.find(s => s.stepId === 'w1').status, 'succeeded');
});

test('rejecting a step that is not in the plan is refused', async () => {
  const { service } = setup();
  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة جديدة' });
  await assert.rejects(
    () => service.rejectApproval({ uid: UID_A, runId: run.runId, stepId: 'nope' }),
    err => err.code === 'AGENT_NOT_FOUND'
  );
});

test('rejecting a read-only step is refused', async () => {
  const clock = fixedClock();
  const dataSource = createFixtureDataSource();
  const registry = createRegistry(
    [...buildReadOnlyTools({ dataSource, clock }), ...buildWriteTools({ dataSource })],
    { writeExecutionEnabled: true }
  );
  const readPlan = {
    summary: 'قراءة فقط',
    steps: [{ stepId: 'r1', toolId: 'list_tasks', arguments: { status: 'open' }, explanation: 'قراءة', expectedResult: 'قائمة', dependencies: [] }]
  };
  const planner = createPlanner({ registry, llm: createStubLlm([JSON.stringify(readPlan)]), clock });
  const approvals = createApprovalService({ store: createMemoryApprovalStore(), secret: SECRET, clock });
  const service = createAgentService({ registry, planner, runStore: createMemoryRunStore(), approvals, clock });

  const { run } = await service.startRun({ uid: UID_A, request: 'اعرض مهامي' });
  await assert.rejects(
    () => service.rejectApproval({ uid: UID_A, runId: run.runId, stepId: 'r1' }),
    err => err.code === 'AGENT_INVALID_REQUEST'
  );
});

test('a failing approval-store transaction fails closed and writes nothing', async () => {
  const memory = createMemoryApprovalStore();
  const failingStore = {
    create: record => memory.create(record),
    get: id => memory.get(id),
    consume: async () => { throw new Error('injected transaction failure'); }
  };
  const { dataSource, service } = setup({ store: failingStore });
  const before = (await dataSource.getTasks(UID_A)).length;

  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة جديدة' });
  const approval = await service.requestApproval({ uid: UID_A, runId: run.runId, stepId: 'w1' });

  await assert.rejects(
    () => service.approveApproval({ uid: UID_A, runId: run.runId, stepId: 'w1', token: approval.token }),
    /injected transaction failure/
  );
  assert.equal((await dataSource.getTasks(UID_A)).length, before);
});

test('a short approval secret fails closed', async () => {
  const approvals = createApprovalService({ store: createMemoryApprovalStore(), secret: 'too-short', clock: fixedClock() });
  await assert.rejects(
    () => approvals.requestApproval({
      uid: UID_A,
      runId: 'run_x',
      planHash: 'hash',
      step: { stepId: 's1', toolId: 'create_task', arguments: { title: 'x' } },
      tool: { scope: 'write' }
    }),
    err => err.code === 'AGENT_APPROVAL_NOT_CONFIGURED'
  );
});

test('a forged approval signature is rejected', async () => {
  const { service, approvals, registry } = setup();
  const { run } = await service.startRun({ uid: UID_A, request: 'أنشئ مهمة جديدة' });
  const step = run.plan.steps[0];
  const tool = registry.get(step.toolId);
  const forged = `${Buffer.from(JSON.stringify({ v: 1 })).toString('base64url')}.deadbeef`;

  await assert.rejects(
    () => approvals.consumeApproval({ uid: UID_A, token: forged, runId: run.runId, planHash: run.planHash, step, tool }),
    err => err.code === 'AGENT_APPROVAL_INVALID'
  );
});

test('with write execution disabled the planner never emits a write step', async () => {
  const dataSource = createFixtureDataSource();
  const registry = createRegistry(buildWriteTools({ dataSource }), { writeExecutionEnabled: false });
  const llm = createStubLlm([JSON.stringify(writePlan()), JSON.stringify({ summary: 'غير متاح', steps: [
    { stepId: 's1', toolId: 'create_task', arguments: { title: 'x' }, explanation: 'x', expectedResult: 'x', dependencies: [] }
  ] })]);
  const planner = createPlanner({ registry, llm, clock: fixedClock() });
  await assert.rejects(() => planner.plan({ uid: UID_A, request: 'أنشئ مهمة' }), err => err.code === 'AGENT_WRITE_DISABLED');
});
