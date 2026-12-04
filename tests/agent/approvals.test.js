'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createApprovalService, createMemoryApprovalStore } = require('../../src/agent');
const { fixedClock } = require('./helpers');

const SECRET = 'test-approval-secret-with-at-least-32-chars';
const UID = 'approval-user';
const OTHER_UID = 'other-user';
const PLAN_HASH = 'a'.repeat(64);
const WRITE_TOOL = { id: 'create_task', scope: 'write' };
const READ_TOOL = { id: 'list_tasks', scope: 'read' };
const STEP = { stepId: 's1', toolId: 'create_task', arguments: { title: 'مراجعة', due: '2026-12-06' } };

function setup({ ttlMs } = {}) {
  const clock = fixedClock();
  const store = createMemoryApprovalStore();
  const service = createApprovalService({ store, secret: SECRET, clock, ttlMs });
  return { clock, store, service };
}

test('approval is bound to user, plan, step and exact arguments', async () => {
  const { service } = setup();
  const { token } = await service.requestApproval({ uid: UID, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL });

  const ok = await service.consumeApproval({ uid: UID, token, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL });
  assert.equal(ok.stepId, 's1');

  // A second, differently-bound token is required for each of these mismatches.
  const cases = [
    { name: 'other user', args: { uid: OTHER_UID, token, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL } },
    { name: 'modified plan', args: { uid: UID, token, runId: 'run-1', planHash: 'b'.repeat(64), step: STEP, tool: WRITE_TOOL } },
    { name: 'other run', args: { uid: UID, token, runId: 'run-2', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL } },
    { name: 'modified args', args: { uid: UID, token, runId: 'run-1', planHash: PLAN_HASH, step: { ...STEP, arguments: { title: 'حذف', due: '2026-12-06' } }, tool: WRITE_TOOL } },
    { name: 'different step', args: { uid: UID, token, runId: 'run-1', planHash: PLAN_HASH, step: { ...STEP, stepId: 's2' }, tool: WRITE_TOOL } }
  ];

  for (const c of cases) {
    await assert.rejects(() => service.consumeApproval(c.args), err => err.code === 'AGENT_APPROVAL_INVALID', c.name);
  }
});

test('approval expires and cannot be consumed after the TTL', async () => {
  const { service, clock } = setup({ ttlMs: 60_000 });
  const { token, expiresAtMs } = await service.requestApproval({ uid: UID, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL });
  const attempt = () => service.consumeApproval({ uid: UID, token, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL });

  // Still valid 1ms before expiry.
  clock.set(expiresAtMs - 1);
  await assert.doesNotReject(() => attempt());

  // A fresh token minted at the same instant starts a new window, then expires.
  const minted = await service.requestApproval({ uid: UID, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL });
  clock.set(minted.expiresAtMs + 1);
  await assert.rejects(
    () => service.consumeApproval({ uid: UID, token: minted.token, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL }),
    err => err.code === 'AGENT_APPROVAL_EXPIRED'
  );
});

test('approval is single-use: replay is rejected', async () => {
  const { service, store } = setup();
  const { token, approvalId } = await service.requestApproval({ uid: UID, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL });

  await service.consumeApproval({ uid: UID, token, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL });
  await assert.rejects(
    () => service.consumeApproval({ uid: UID, token, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL }),
    err => err.code === 'AGENT_APPROVAL_USED'
  );
  assert.ok((await store.get(approvalId)).usedAtMs, 'consumption is recorded');
});

test('concurrent consumption allows exactly one winner', async () => {
  const { service } = setup();
  const { token } = await service.requestApproval({ uid: UID, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL });
  const attempt = () => service.consumeApproval({ uid: UID, token, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL });

  const results = await Promise.allSettled([attempt(), attempt(), attempt()]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter(r => r.status === 'rejected' && r.reason.code === 'AGENT_APPROVAL_USED').length, 2);
});

test('a read step cannot be approved, and an approval cannot be replayed as a read', async () => {
  const { service } = setup();
  await assert.rejects(
    () => service.requestApproval({ uid: UID, runId: 'run-1', planHash: PLAN_HASH, step: { ...STEP, toolId: 'list_tasks' }, tool: READ_TOOL }),
    err => err.code === 'AGENT_INVALID_REQUEST'
  );

  const { token } = await service.requestApproval({ uid: UID, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL });
  await assert.rejects(
    () => service.consumeApproval({ uid: UID, token, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: READ_TOOL }),
    err => err.code === 'AGENT_APPROVAL_INVALID'
  );
});

test('tampered tokens are rejected and a missing secret fails closed', async () => {
  const { service } = setup();
  const { token } = await service.requestApproval({ uid: UID, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL });
  const [body, sig] = token.split('.');
  const tampered = `${body.slice(0, -2)}xx.${sig}`;

  await assert.rejects(
    () => service.consumeApproval({ uid: UID, token: tampered, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL }),
    err => err.code === 'AGENT_APPROVAL_INVALID'
  );
  await assert.rejects(
    () => service.consumeApproval({ uid: UID, token: 'garbage', runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL }),
    err => err.code === 'AGENT_APPROVAL_INVALID'
  );

  const unconfigured = createApprovalService({ store: createMemoryApprovalStore(), secret: 'short', clock: fixedClock() });
  await assert.rejects(
    () => unconfigured.requestApproval({ uid: UID, runId: 'run-1', planHash: PLAN_HASH, step: STEP, tool: WRITE_TOOL }),
    err => err.code === 'AGENT_APPROVAL_NOT_CONFIGURED'
  );
});
