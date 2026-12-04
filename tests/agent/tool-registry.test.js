'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createRegistry } = require('../../src/agent');
const { buildReadOnlyTools } = require('../../src/agent/tools/read-tools');
const { createFixtureDataSource, fixedClock } = require('./helpers');

function makeRegistry() {
  const dataSource = createFixtureDataSource();
  return createRegistry(buildReadOnlyTools({ dataSource, clock: fixedClock() }));
}

const HANDLER = async () => ({ ok: true });
const OUT = { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } };
const IN = { type: 'object', additionalProperties: false, properties: { q: { type: 'string' } } };

test('registry registers the five Phase 3A read-only tools with full contracts', () => {
  const registry = makeRegistry();
  const ids = registry.ids();

  for (const id of ['list_tasks', 'list_subjects', 'list_upcoming_exams', 'get_study_statistics', 'get_schedule']) {
    assert.ok(ids.includes(id), `missing tool ${id}`);
    const tool = registry.get(id);
    assert.equal(tool.scope, 'read');
    assert.equal(tool.requiresApproval, false);
    assert.ok(tool.permissions.length >= 1);
    assert.ok(tool.inputSchema && tool.outputSchema);
    assert.ok(tool.timeoutMs >= 100 && tool.timeoutMs <= 60000);
    assert.equal(typeof tool.handler, 'function');
    assert.equal(tool.errorHandling.mode, 'isolate');
  }
  assert.equal(registry.writeExecutionEnabled, false);
});

test('registry rejects malformed tool definitions', () => {
  const registry = createRegistry([]);
  const base = {
    id: 'demo_tool', name: 'Demo', description: 'A demo tool for tests', scope: 'read',
    requiresApproval: false, permissions: ['read:tasks'], inputSchema: IN, outputSchema: OUT,
    handler: HANDLER, timeoutMs: 1000
  };

  assert.throws(() => registry.register({ ...base, scope: 'write' }), /must require approval/);
  assert.throws(() => registry.register({ ...base, scope: 'admin' }), /scope must be/);
  assert.throws(() => registry.register({ ...base, permissions: ['god:all'] }), /unknown permission/);
  assert.throws(() => registry.register({ ...base, timeoutMs: 5 }), /timeoutMs/);
  assert.throws(() => registry.register({ ...base, handler: null }), /handler must be/);
  assert.throws(() => registry.register({
    ...base,
    inputSchema: { type: 'object', additionalProperties: false, properties: { userId: { type: 'string' } } }
  }), /identity fields/);
  assert.throws(() => registry.register({ ...base, requiresApproval: true }), /read-only tools must not require approval/);

  registry.register(base);
  assert.throws(() => registry.register(base), /already registered/);
});

test('validateCall rejects unknown tools, invalid arguments and identity injection', () => {
  const registry = makeRegistry();

  assert.throws(() => registry.validateCall({ toolId: 'drop_database' }), err => err.code === 'AGENT_UNKNOWN_TOOL');
  assert.throws(
    () => registry.validateCall({ toolId: 'list_tasks', args: { limit: 5000 } }),
    err => err.code === 'AGENT_INVALID_ARGUMENTS' && err.details.errors.length > 0
  );
  assert.throws(
    () => registry.validateCall({ toolId: 'list_tasks', args: { status: 'archived' } }),
    err => err.code === 'AGENT_INVALID_ARGUMENTS'
  );
  assert.throws(
    () => registry.validateCall({ toolId: 'list_tasks', args: { status: 'open', userId: 'victim-uid' } }),
    err => err.code === 'AGENT_INVALID_ARGUMENTS' && /هوية/.test(err.message)
  );
  assert.throws(
    () => registry.validateCall({ toolId: 'list_tasks', args: { status: 'open', uid: 'victim-uid' } }),
    err => err.code === 'AGENT_INVALID_ARGUMENTS'
  );

  const ok = registry.validateCall({ toolId: 'list_tasks', args: { status: 'open', limit: 5 } });
  assert.equal(ok.tool.id, 'list_tasks');
  assert.deepEqual(ok.args, { status: 'open', limit: 5 });
});

test('write tools can never execute while write execution is disabled', () => {
  const registry = createRegistry([{
    id: 'create_task',
    name: 'إنشاء مهمة',
    description: 'Writes a task for the authenticated user (disabled in 3A)',
    scope: 'write',
    requiresApproval: true,
    permissions: ['write:tasks'],
    inputSchema: { type: 'object', additionalProperties: false, properties: { title: { type: 'string' } }, required: ['title'] },
    outputSchema: OUT,
    handler: HANDLER,
    timeoutMs: 5000
  }]);

  assert.equal(registry.get('create_task').requiresApproval, true);
  assert.throws(
    () => registry.validateCall({ toolId: 'create_task', args: { title: 'x' }, allowWrite: true }),
    err => err.code === 'AGENT_WRITE_DISABLED'
  );
  // Even if the registry were built with writes enabled, an unapproved call fails.
  const enabled = createRegistry([registry.get('create_task')], { writeExecutionEnabled: true });
  assert.throws(() => enabled.validateCall({ toolId: 'create_task', args: { title: 'x' } }), err => err.code === 'AGENT_WRITE_DISABLED');
});
