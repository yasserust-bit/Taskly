'use strict';

/**
 * phase3b-write-tools.test.js — Unit tests for the 8 Phase 3B write tools.
 *
 * These use the in-memory fixture data source only: no Firestore, no network and
 * no production data. Write execution is enabled for the registry so handlers can
 * be exercised; approval gating itself is covered in phase3b-approvals.test.js.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { createRegistry, buildWriteTools, verifyStep } = require('../../src/agent');
const { createFixtureDataSource, UID_A, UID_B } = require('./helpers');

function setup() {
  const dataSource = createFixtureDataSource();
  const registry = createRegistry(buildWriteTools({ dataSource }), { writeExecutionEnabled: true });
  return { dataSource, registry };
}

async function runTool(registry, id, args, uid = UID_A) {
  const checked = registry.validateCall({ toolId: id, args, allowWrite: true });
  const output = await checked.tool.handler(checked.args, { uid, runId: 'run-test', stepId: 's1' });
  const verification = await verifyStep({ tool: checked.tool, args: checked.args, output, ctx: { uid, runId: 'run-test', stepId: 's1' } });
  return { output, verification, tool: checked.tool };
}

test('write catalog declares exactly nine approval-gated tools', () => {
  const { registry } = setup();
  const writeIds = registry.list().filter(t => t.scope === 'write').map(t => t.id).sort();
  assert.deepEqual(writeIds, [
    'add_study_session',
    'complete_task',
    'create_calendar_event',
    'create_goal',
    'create_subject',
    'create_task',
    'delete_calendar_event',
    'delete_task',
    'update_task'
  ]);
  for (const tool of registry.list()) {
    assert.equal(tool.requiresApproval, true, `${tool.id} must require approval`);
  }
});

test('create_task writes under the authenticated uid and verifies backend state', async () => {
  const { dataSource, registry } = setup();
  const before = (await dataSource.getTasks(UID_A)).length;
  const { output, verification } = await runTool(registry, 'create_task', { title: 'مراجعة الفصل الثالث', importance: 2, est: 45 });

  assert.ok(output.id);
  assert.equal(output.title, 'مراجعة الفصل الثالث');
  assert.equal(verification.verified, true);

  const after = await dataSource.getTasks(UID_A);
  assert.equal(after.length, before + 1);
  assert.ok(after.some(t => t.id === output.id && t.title === 'مراجعة الفصل الثالث'));
  // Cross-user isolation: nothing was written into the other account.
  assert.equal((await dataSource.getTasks(UID_B)).length, before);
});

test('create_task rejects missing title and unknown fields', () => {
  const { registry } = setup();
  assert.throws(() => registry.validateCall({ toolId: 'create_task', args: {}, allowWrite: true }), /غير صالحة/);
  assert.throws(
    () => registry.validateCall({ toolId: 'create_task', args: { title: 'x', done: true }, allowWrite: true }),
    /غير صالحة/
  );
});

test('update_task updates an owned task and rejects unknown ids', async () => {
  const { dataSource, registry } = setup();
  const target = (await dataSource.getTasks(UID_A))[0];

  const { verification } = await runTool(registry, 'update_task', { taskId: target.id, title: 'عنوان محدّث', importance: 3 });
  assert.equal(verification.verified, true);
  const updated = (await dataSource.getTasks(UID_A)).find(t => t.id === target.id);
  assert.equal(updated.title, 'عنوان محدّث');
  assert.equal(updated.importance, 3);

  await assert.rejects(
    () => runTool(registry, 'update_task', { taskId: 'does-not-exist', title: 'x' }),
    err => err.code === 'AGENT_NOT_FOUND'
  );
});

test('update_task cannot modify a task owned by another user', async () => {
  const { dataSource, registry } = setup();
  const foreign = (await dataSource.getTasks(UID_B))[0];
  await assert.rejects(
    () => runTool(registry, 'update_task', { taskId: foreign.id, title: 'hijack' }, UID_A),
    err => err.code === 'AGENT_NOT_FOUND'
  );
  const still = (await dataSource.getTasks(UID_B)).find(t => t.id === foreign.id);
  assert.notEqual(still.title, 'hijack');
});

test('update_task verification fails when the backend silently ignores the update', async () => {
  const dataSource = createFixtureDataSource();
  // Simulate a write that resolves without persisting anything (the historical
  // "no-op verification" bug): existence alone must not be reported as success.
  const real = dataSource.updateTask;
  dataSource.updateTask = async (uid, id) => { await real(uid, id, {}); return { id }; };

  const registry = createRegistry(buildWriteTools({ dataSource }), { writeExecutionEnabled: true });
  const target = (await dataSource.getTasks(UID_A))[0];
  const { verification } = await runTool(registry, 'update_task', { taskId: target.id, title: 'لن يُحفظ' });

  assert.equal(verification.verified, false, 'an unapplied update must never verify');
  assert.ok(verification.checks.some(c => c.name === 'requested_fields_match_stored' && c.ok === false));
});

test('complete_task is idempotent and verifies the done flag', async () => {
  const { dataSource, registry } = setup();
  const target = (await dataSource.getTasks(UID_A)).find(t => !t.done);

  const first = await runTool(registry, 'complete_task', { taskId: target.id });
  assert.equal(first.verification.verified, true);

  const togglesAfterFirst = dataSource.calls.writes.filter(w => w.op === 'toggleTask').length;
  const second = await runTool(registry, 'complete_task', { taskId: target.id });
  assert.equal(second.verification.verified, true);
  assert.equal(
    dataSource.calls.writes.filter(w => w.op === 'toggleTask').length,
    togglesAfterFirst,
    'completing an already-done task must not toggle it back'
  );
  assert.equal((await dataSource.getTasks(UID_A)).find(t => t.id === target.id).done, true);
});

test('complete_task rejects a missing task', async () => {
  const { registry } = setup();
  await assert.rejects(
    () => runTool(registry, 'complete_task', { taskId: 'nope' }),
    err => err.code === 'AGENT_NOT_FOUND'
  );
});

test('delete_task requires an explicit confirm:true and removes only owned tasks', async () => {
  const { dataSource, registry } = setup();
  const target = (await dataSource.getTasks(UID_A))[0];

  assert.throws(
    () => registry.validateCall({ toolId: 'delete_task', args: { taskId: target.id }, allowWrite: true }),
    /غير صالحة/
  );

  const { verification } = await runTool(registry, 'delete_task', { taskId: target.id, confirm: true });
  assert.equal(verification.verified, true);
  assert.equal((await dataSource.getTasks(UID_A)).some(t => t.id === target.id), false);

  await assert.rejects(
    () => runTool(registry, 'delete_task', { taskId: target.id, confirm: true }),
    err => err.code === 'AGENT_NOT_FOUND'
  );
});

test('delete_task cannot delete another user\'s task', async () => {
  const { dataSource, registry } = setup();
  const foreign = (await dataSource.getTasks(UID_B))[0];
  await assert.rejects(
    () => runTool(registry, 'delete_task', { taskId: foreign.id, confirm: true }, UID_A),
    err => err.code === 'AGENT_NOT_FOUND'
  );
  assert.ok((await dataSource.getTasks(UID_B)).some(t => t.id === foreign.id));
});

test('create_goal stores a daily goal and verifies it exists', async () => {
  const { dataSource, registry } = setup();
  const { output, verification } = await runTool(registry, 'create_goal', { text: 'أنهي شيت التفاضل', date: '2026-12-04' });

  assert.ok(output.id);
  assert.equal(verification.verified, true);
  const goals = await dataSource.getDailyGoalsMap(UID_A);
  assert.ok(goals['2026-12-04'].some(g => g.id === output.id));
});

test('calendar event create + delete round-trip', async () => {
  const { dataSource, registry } = setup();
  const created = await runTool(registry, 'create_calendar_event', {
    title: 'محاضرة شبكات', date: '2026-12-09', time: '11:00', end: '12:30', type: 'lecture'
  });
  assert.equal(created.verification.verified, true);
  assert.ok((await dataSource.getEvents(UID_A)).some(e => e.id === created.output.id));

  const deleted = await runTool(registry, 'delete_calendar_event', { eventId: created.output.id, confirm: true });
  assert.equal(deleted.verification.verified, true);
  assert.equal((await dataSource.getEvents(UID_A)).some(e => e.id === created.output.id), false);

  await assert.rejects(
    () => runTool(registry, 'delete_calendar_event', { eventId: created.output.id, confirm: true }),
    err => err.code === 'AGENT_NOT_FOUND'
  );
});

test('delete_calendar_event cannot delete another user\'s event', async () => {
  const { dataSource, registry } = setup();
  const foreign = (await dataSource.getEvents(UID_B))[0];
  await assert.rejects(
    () => runTool(registry, 'delete_calendar_event', { eventId: foreign.id, confirm: true }, UID_A),
    err => err.code === 'AGENT_NOT_FOUND'
  );
  assert.ok((await dataSource.getEvents(UID_B)).some(e => e.id === foreign.id));
});

test('add_study_session verification fails when the stored minutes differ', async () => {
  const dataSource = createFixtureDataSource();
  const real = dataSource.addManualSession;
  dataSource.addManualSession = async (uid, data) => real(uid, { ...data, minutes: 5 });
  const registry = createRegistry(buildWriteTools({ dataSource }), { writeExecutionEnabled: true });

  const { verification } = await runTool(registry, 'add_study_session', { minutes: 25 });
  assert.equal(verification.verified, false);
  assert.ok(verification.checks.some(c => c.name === 'session_minutes_match' && c.ok === false));
});

test('add_study_session records minutes for the authenticated user only', async () => {
  const { dataSource, registry } = setup();
  const before = (await dataSource.getFocusSessions(UID_B)).length;
  const { output, verification } = await runTool(registry, 'add_study_session', { minutes: 25, source: 'agent' });

  assert.equal(output.ok, true);
  assert.ok(output.id, 'the recorded session id is returned');
  assert.equal(verification.verified, true);
  assert.equal((await dataSource.getFocusSessions(UID_B)).length, before, 'must not write into another account');
  const session = dataSource.calls.writes.find(w => w.op === 'addManualSession');
  assert.equal(session.uid, UID_A);
});

test('add_study_session enforces the minutes bounds', () => {
  const { registry } = setup();
  assert.throws(() => registry.validateCall({ toolId: 'add_study_session', args: { minutes: 0 }, allowWrite: true }), /غير صالحة/);
  assert.throws(() => registry.validateCall({ toolId: 'add_study_session', args: { minutes: 601 }, allowWrite: true }), /غير صالحة/);
});

test('identity fields can never be supplied to a write tool', () => {
  const { registry } = setup();
  assert.throws(
    () => registry.validateCall({ toolId: 'create_task', args: { title: 'x', uid: 'victim' }, allowWrite: true }),
    /هوية المستخدم/
  );
});

test('a write tool cannot execute while write execution is disabled', async () => {
  const dataSource = createFixtureDataSource();
  const registry = createRegistry(buildWriteTools({ dataSource }), { writeExecutionEnabled: false });
  assert.throws(
    () => registry.validateCall({ toolId: 'delete_task', args: { taskId: 'x', confirm: true }, allowWrite: true }),
    err => err.code === 'AGENT_WRITE_DISABLED'
  );
});
