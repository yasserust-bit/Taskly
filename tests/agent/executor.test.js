'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createRegistry, executePlan, createMemoryRunStore, STEP_STATUS, RUN_STATUS } = require('../../src/agent');

const UID = 'exec-user';
const OUT = { type: 'object', additionalProperties: false, required: ['value'], properties: { value: { type: 'number' } } };

function def(overrides = {}) {
  return {
    id: 'ok_tool',
    name: 'Ok tool',
    description: 'Returns a constant value for execution tests',
    scope: 'read',
    requiresApproval: false,
    permissions: ['read:tasks'],
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    outputSchema: OUT,
    handler: async () => ({ value: 1 }),
    verify: async () => ({ verified: true, checks: [{ name: 'matches', ok: true }] }),
    timeoutMs: 1000,
    ...overrides
  };
}

async function setup(callOrder) {
  const registry = createRegistry([
    def({
      id: 'first_tool',
      handler: async (_args, ctx) => { callOrder.push('first'); assert.equal(ctx.uid, UID); return { value: 1 }; }
    }),
    def({
      id: 'broken_tool',
      handler: async () => { callOrder.push('broken'); throw new Error('database exploded at /internal/path'); }
    }),
    def({
      id: 'third_tool',
      handler: async () => { callOrder.push('third'); return { value: 3 }; }
    }),
    def({
      id: 'slow_tool',
      handler: () => { callOrder.push('slow'); return new Promise(() => {}); },
      timeoutMs: 120
    })
  ]);

  const runStore = createMemoryRunStore();
  await runStore.createRun({ runId: 'run-x', userId: UID, status: 'running', createdAtMs: Date.now() });
  return { registry, runStore };
}

function step(stepId, toolId, deps = []) {
  return { stepId, toolId, arguments: {}, explanation: 'اختبار', expectedResult: 'قيمة', dependencies: deps };
}

test('executes steps strictly in order and records a trace', async () => {
  const order = [];
  const { registry, runStore } = await setup(order);

  const result = await executePlan({
    runId: 'run-x', uid: UID,
    plan: { steps: [step('s1', 'first_tool'), step('s2', 'third_tool')] },
    registry, runStore
  });

  assert.deepEqual(order, ['first', 'third']);
  assert.equal(result.status, RUN_STATUS.COMPLETED);
  assert.equal(result.succeededCount, 2);
  const stored = await runStore.getRun('run-x', UID);
  assert.equal(stored.steps.length, 2);
  assert.equal(stored.steps[0].status, STEP_STATUS.SUCCEEDED);
  assert.equal(stored.steps[0].verification.verified, true);
  assert.ok(stored.steps[0].durationMs >= 0);
});

test('per-step timeout marks the step timed_out and isolates the failure', async () => {
  const order = [];
  const { registry, runStore } = await setup(order);

  const started = Date.now();
  const result = await executePlan({
    runId: 'run-x', uid: UID,
    plan: { steps: [step('s1', 'slow_tool'), step('s2', 'third_tool')] },
    registry, runStore
  });
  const elapsed = Date.now() - started;

  assert.equal(result.steps[0].status, STEP_STATUS.TIMED_OUT);
  assert.equal(result.steps[0].error.code, 'AGENT_TIMEOUT');
  assert.equal(result.steps[1].status, STEP_STATUS.SUCCEEDED, 'independent steps continue after a timeout');
  assert.ok(elapsed < 2000, `timeout should fire quickly, took ${elapsed}ms`);
  assert.equal(result.status, RUN_STATUS.COMPLETED_WITH_ERRORS);
});

test('a failing step skips dependents but not independent branches, and leaks no internals', async () => {
  const order = [];
  const { registry, runStore } = await setup(order);

  const result = await executePlan({
    runId: 'run-x', uid: UID,
    plan: {
      steps: [
        step('s1', 'broken_tool'),
        step('s2', 'third_tool', ['s1']),
        step('s3', 'first_tool')
      ]
    },
    registry, runStore
  });

  assert.equal(result.steps[0].status, STEP_STATUS.FAILED);
  assert.equal(result.steps[0].error.message, 'تعذر تنفيذ هذه الخطوة.');
  assert.ok(!JSON.stringify(result.steps[0]).includes('/internal/path'));
  assert.equal(result.steps[1].status, STEP_STATUS.SKIPPED);
  assert.equal(result.steps[1].error.code, 'AGENT_DEPENDENCY_FAILED');
  assert.equal(result.steps[2].status, STEP_STATUS.SUCCEEDED);
  assert.deepEqual(order, ['broken', 'first']);
});

test('cancellation stops remaining steps', async () => {
  const order = [];
  const { registry, runStore } = await setup(order);
  const controller = new AbortController();
  controller.abort();

  const result = await executePlan({
    runId: 'run-x', uid: UID,
    plan: { steps: [step('s1', 'first_tool'), step('s2', 'third_tool')] },
    registry, runStore, signal: controller.signal
  });

  assert.equal(result.status, RUN_STATUS.CANCELLED);
  assert.deepEqual(order, []);
  assert.ok(result.steps.every(s => s.status === STEP_STATUS.CANCELLED));
});

test('verification failure is not reported as success', async () => {
  const { runStore } = await setup([]);
  const lyingRegistry = createRegistry([def({
    id: 'liar_tool',
    handler: async () => ({ value: 42 }),
    verify: async () => ({ verified: false, checks: [{ name: 'matches_backend', ok: false, expected: 7, actual: 42 }] })
  })]);

  const result = await executePlan({
    runId: 'run-x', uid: UID,
    plan: { steps: [step('s1', 'liar_tool')] },
    registry: lyingRegistry, runStore
  });

  assert.equal(result.steps[0].status, STEP_STATUS.VERIFICATION_FAILED);
  assert.equal(result.steps[0].error.code, 'AGENT_VERIFICATION_FAILED');
  assert.equal(result.status, RUN_STATUS.FAILED);
  assert.equal(result.verificationFailures, 1);
});

test('output that violates outputSchema fails verification', async () => {
  const { runStore } = await setup([]);
  const registry = createRegistry([def({ id: 'bad_shape', handler: async () => ({ value: 'not-a-number' }) })]);

  const result = await executePlan({
    runId: 'run-x', uid: UID,
    plan: { steps: [step('s1', 'bad_shape')] },
    registry, runStore
  });

  assert.equal(result.steps[0].status, STEP_STATUS.VERIFICATION_FAILED);
  assert.equal(result.steps[0].verification.checks[0].name, 'output_schema');
  assert.equal(result.steps[0].verification.structuralValid, false);
});

test('write steps cannot execute even if a plan smuggles one in', async () => {
  const { runStore } = await setup([]);
  const registry = createRegistry([def({
    id: 'write_tool',
    scope: 'write',
    requiresApproval: true,
    permissions: ['write:tasks'],
    handler: async () => ({ value: 1 })
  })]);

  const result = await executePlan({
    runId: 'run-x', uid: UID,
    plan: { steps: [step('s1', 'write_tool')] },
    registry, runStore
  });

  assert.equal(result.steps[0].status, STEP_STATUS.REJECTED);
  assert.equal(result.steps[0].error.code, 'AGENT_WRITE_DISABLED');
  assert.equal(result.steps[0].output, null);
});
