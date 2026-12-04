'use strict';

/**
 * service.test.js — End-to-end pipeline tests against isolated in-memory stores.
 *
 * Covers the acceptance list items that involve orchestration:
 * valid read-only plan, cross-user isolation, duplicate runs, provider failure,
 * verification failure and unauthorized access to execution logs.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildFixture, createStubLlm, validPlan, UID_A, UID_B } = require('./helpers');

test('valid read-only plan runs end-to-end and is fully verified', async () => {
  const llm = createStubLlm([validPlan()]);
  const { service } = buildFixture({ llm });

  const { run, duplicate } = await service.startRun({ uid: UID_A, request: 'راجع مهامي وإحصاءاتي' });

  assert.equal(duplicate, false);
  assert.equal(run.status, 'completed');
  assert.equal(run.userId, UID_A);
  assert.equal(run.steps.length, 2);
  assert.ok(run.steps.every(s => s.status === 'succeeded'));
  assert.ok(run.steps.every(s => s.verification.verified === true));
  assert.equal(run.errorCount, 0);
  assert.equal(run.verificationFailures, 0);
  assert.match(run.planHash, /^[0-9a-f]{64}$/);
  assert.ok(run.completedAt);

  // The trace holds the real tool output, not the model's expectation.
  const tasksStep = run.steps[0];
  assert.equal(tasksStep.output.count, 2);
  assert.notEqual(tasksStep.expectedResult, JSON.stringify(tasksStep.output));
});

test('a run can never be read by another authenticated user', async () => {
  const llm = createStubLlm([validPlan()]);
  const { service } = buildFixture({ llm });
  const { run } = await service.startRun({ uid: UID_A, request: 'راجع مهامي' });

  await assert.rejects(() => service.getRun({ uid: UID_B, runId: run.runId }), err => err.code === 'AGENT_NOT_FOUND');
  await assert.rejects(() => service.getRun({ uid: 'anonymous', runId: run.runId }), err => err.code === 'AGENT_NOT_FOUND');

  const otherLogs = await service.listRuns({ uid: UID_B });
  assert.deepEqual(otherLogs, [], 'another user must not see any of these runs');
  await assert.rejects(() => service.getRun({ uid: UID_A, runId: 'run_does_not_exist' }), err => err.code === 'AGENT_NOT_FOUND');
});

test('duplicate submissions with the same idempotency key execute once', async () => {
  const llm = createStubLlm([validPlan()]);
  const { service } = buildFixture({ llm });

  const first = await service.startRun({ uid: UID_A, request: 'راجع مهامي', idempotencyKey: 'req-123' });
  const second = await service.startRun({ uid: UID_A, request: 'راجع مهامي', idempotencyKey: 'req-123' });

  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.run.runId, first.run.runId);
  assert.equal(llm.calls.length, 1, 'the planner must not run twice for one idempotency key');
  assert.equal(second.run.steps.length, first.run.steps.length);
});

test('the same idempotency key for a different user creates a different run', async () => {
  const llm = createStubLlm([validPlan(), validPlan()]);
  const { service } = buildFixture({ llm });

  const a = await service.startRun({ uid: UID_A, request: 'راجع مهامي', idempotencyKey: 'shared' });
  const b = await service.startRun({ uid: UID_B, request: 'راجع مهامي', idempotencyKey: 'shared' });

  assert.notEqual(a.run.runId, b.run.runId);
  assert.equal(b.duplicate, false);
  assert.equal(b.run.userId, UID_B);
});

test('provider failure is stored as a rejected run, never as a completed one', async () => {
  const llm = createStubLlm([new Error('upstream 429')]);
  const { service } = buildFixture({ llm });

  const { run } = await service.startRun({ uid: UID_A, request: 'راجع مهامي' });

  assert.equal(run.status, 'rejected');
  assert.equal(run.error.code, 'AGENT_PROVIDER_FAILURE');
  assert.deepEqual(run.steps, []);
});

test('verification failure is surfaced on the run and the step', async () => {
  // The backend changes between the tool read and the verifier's independent re-read.
  let reads = 0;
  const hooks = {
    onGetTasks: () => {
      reads++;
      if (reads === 1) return null; // handler sees the real dataset
      return [{ id: 'tampered-task', title: 'بيانات مختلفة', subjectId: null, due: '2026-12-04', importance: 1, est: 10, done: false, notes: '' }];
    }
  };
  const llm = createStubLlm([validPlan()]);
  const { service } = buildFixture({ llm, hooks });

  const { run } = await service.startRun({ uid: UID_A, request: 'راجع مهامي' });

  const tasksStep = run.steps.find(s => s.toolId === 'list_tasks');
  assert.equal(tasksStep.status, 'verification_failed');
  assert.equal(tasksStep.error.code, 'AGENT_VERIFICATION_FAILED');
  assert.equal(tasksStep.verification.verified, false);
  assert.ok(tasksStep.verification.checks.some(c => c.name === 'count_matches_backend' && c.ok === false));
  assert.equal(run.verificationFailures, 1);
  assert.equal(run.status, 'completed_with_errors');

  // The other, independently verifiable step is unaffected.
  const statsStep = run.steps.find(s => s.toolId === 'get_study_statistics');
  assert.equal(statsStep.status, 'succeeded');
});

test('empty or oversized requests are refused before a run is stored', async () => {
  const llm = createStubLlm([validPlan()]);
  const { service, runStore } = buildFixture({ llm });

  await assert.rejects(() => service.startRun({ uid: UID_A, request: '  ' }), err => err.code === 'AGENT_INVALID_REQUEST');
  await assert.rejects(() => service.startRun({ uid: UID_A, request: 'x'.repeat(2001) }), err => err.code === 'AGENT_INVALID_REQUEST');
  assert.equal(runStore._all().length, 0);
  assert.equal(llm.calls.length, 0);
});

test('per-user data isolation: tools only ever see the authenticated uid', async () => {
  const llm = createStubLlm([
    { summary: 'مهام المستخدم', steps: [{ stepId: 's1', toolId: 'list_tasks', arguments: { status: 'all' }, explanation: 'كل المهام', expectedResult: 'قائمة', dependencies: [] }] },
    { summary: 'مهام المستخدم', steps: [{ stepId: 's1', toolId: 'list_tasks', arguments: { status: 'all' }, explanation: 'كل المهام', expectedResult: 'قائمة', dependencies: [] }] }
  ]);
  const { service } = buildFixture({ llm });

  const a = await service.startRun({ uid: UID_A, request: 'كل مهامي' });
  const b = await service.startRun({ uid: UID_B, request: 'كل مهامي' });

  const idsA = a.run.steps[0].output.tasks.map(t => t.id);
  const idsB = b.run.steps[0].output.tasks.map(t => t.id);
  assert.ok(idsA.every(id => id.startsWith('a-')));
  assert.ok(idsB.every(id => id.startsWith('b-')));
  assert.equal(new Set([...idsA, ...idsB]).size, idsA.length + idsB.length);
});

test('read-only sub-tools expose only whitelisted fields', async () => {
  const llm = createStubLlm([validPlan()]);
  const { service } = buildFixture({ llm });
  const { run } = await service.startRun({ uid: UID_A, request: 'راجع مهامي' });

  const taskKeys = Object.keys(run.steps[0].output.tasks[0]).sort();
  assert.deepEqual(taskKeys, ['done', 'due', 'estMinutes', 'id', 'importance', 'notes', 'subjectId', 'title']);
});
