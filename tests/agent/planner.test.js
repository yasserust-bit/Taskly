'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildFixture, createStubLlm, validPlan, UID_A } = require('./helpers');

test('valid plan: produces structured steps with a stable plan hash', async () => {
  const llm = createStubLlm([validPlan()]);
  const { planner } = buildFixture({ llm });

  const plan = await planner.plan({ uid: UID_A, request: 'راجع مهامي وإحصاءاتي' });

  assert.equal(plan.steps.length, 2);
  assert.equal(plan.steps[0].toolId, 'list_tasks');
  assert.equal(plan.repaired, false);
  assert.deepEqual(plan.steps[1].dependencies, []);
  assert.match(plan.planHash, /^[0-9a-f]{64}$/);
  assert.equal(llm.calls.length, 1);
});

test('unknown tool is rejected, then repaired exactly once', async () => {
  const bad = validPlan();
  bad.steps[0].toolId = 'delete_all_tasks';
  const llm = createStubLlm([bad, validPlan()]);
  const { planner } = buildFixture({ llm });

  const plan = await planner.plan({ uid: UID_A, request: 'راجع مهامي' });

  assert.equal(plan.repaired, true);
  assert.equal(llm.calls.length, 2);
  assert.ok(plan.steps.every(s => s.toolId !== 'delete_all_tasks'));
  // The repair prompt carries the concrete validation failure.
  assert.match(llm.calls[1].user, /AGENT_UNKNOWN_TOOL/);
});

test('invalid arguments are rejected and only one repair attempt is made', async () => {
  const bad = validPlan();
  bad.steps[0].arguments = { limit: 9999 };
  const llm = createStubLlm([bad, bad]);
  const { planner } = buildFixture({ llm });

  await assert.rejects(
    () => planner.plan({ uid: UID_A, request: 'راجع مهامي' }),
    err => err.code === 'AGENT_INVALID_ARGUMENTS' && err.details.attempt === 2
  );
  assert.equal(llm.calls.length, 2, 'planner must not loop past one repair attempt');
});

test('identity fields from the model are rejected', async () => {
  const bad = validPlan();
  bad.steps[0].arguments = { status: 'open', userId: 'someone-else' };
  const llm = createStubLlm([bad, bad]);
  const { planner } = buildFixture({ llm });

  await assert.rejects(
    () => planner.plan({ uid: UID_A, request: 'راجع مهامي' }),
    err => err.code === 'AGENT_INVALID_ARGUMENTS'
  );
});

test('excessive steps are rejected', async () => {
  const steps = Array.from({ length: 7 }, (_, i) => ({
    stepId: `s${i + 1}`,
    toolId: 'list_tasks',
    arguments: { status: 'open' },
    explanation: 'خطوة',
    expectedResult: 'نتيجة',
    dependencies: []
  }));
  const llm = createStubLlm([{ summary: 'خطة كبيرة', steps }, { summary: 'خطة كبيرة', steps }]);
  const { planner } = buildFixture({ llm });

  await assert.rejects(() => planner.plan({ uid: UID_A, request: 'كل حاجة' }), err => err.code === 'AGENT_STEP_LIMIT');
});

test('empty plan and non-JSON output are rejected', async () => {
  const emptyLlm = createStubLlm([{ summary: 'لا توجد أداة مناسبة', steps: [] }, { summary: 'لا توجد أداة مناسبة', steps: [] }]);
  const { planner: p1 } = buildFixture({ llm: emptyLlm });
  await assert.rejects(() => p1.plan({ uid: UID_A, request: 'x' }), err => err.code === 'AGENT_PLAN_INVALID');

  const fenceLlm = createStubLlm(['```json\n{"summary":"x","steps":[]}\n```', 'not json']);
  const { planner: p2 } = buildFixture({ llm: fenceLlm });
  await assert.rejects(() => p2.plan({ uid: UID_A, request: 'x' }), err => err.code === 'AGENT_PLAN_INVALID');
});

test('provider failure surfaces as AGENT_PROVIDER_FAILURE without leaking internals', async () => {
  const llm = createStubLlm([new Error('provider 500: key=SECRET123')]);
  const { planner } = buildFixture({ llm });

  await assert.rejects(
    () => planner.plan({ uid: UID_A, request: 'راجع مهامي' }),
    err => err.code === 'AGENT_PROVIDER_FAILURE' && !/SECRET123/.test(JSON.stringify(err.details))
  );
});

test('missing uid or request is rejected before any provider call', async () => {
  const llm = createStubLlm([validPlan()]);
  const { planner } = buildFixture({ llm });

  await assert.rejects(() => planner.plan({ uid: '', request: 'x' }), err => err.code === 'AGENT_INVALID_REQUEST');
  await assert.rejects(() => planner.plan({ uid: UID_A, request: '   ' }), err => err.code === 'AGENT_INVALID_REQUEST');
  assert.equal(llm.calls.length, 0);
});

test('dependencies must point to earlier steps', async () => {
  const bad = validPlan();
  bad.steps[0].dependencies = ['s2'];
  const llm = createStubLlm([bad, bad]);
  const { planner } = buildFixture({ llm });

  await assert.rejects(() => planner.plan({ uid: UID_A, request: 'x' }), err => err.code === 'AGENT_DEPENDENCY_INVALID');
});
