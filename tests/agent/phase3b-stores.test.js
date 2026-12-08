'use strict';

/**
 * phase3b-stores.test.js — Conversation, memory and usage store tests.
 *
 * Uses an in-memory Firestore subset (tests/agent/fake-firestore.js): these are
 * store-logic tests, not Firestore-emulator tests and not live-database tests.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { createConversationStore, createMemoryStore, createUsageStore } = require('../../src/agent');
const { createFakeFirestore } = require('./fake-firestore');
const { UID_A, UID_B } = require('./helpers');

function stores() {
  const db = createFakeFirestore();
  return {
    db,
    conversations: createConversationStore(() => db),
    memories: createMemoryStore(() => db),
    usage: createUsageStore(() => db)
  };
}

test('conversation create + list + retrieve is uid-scoped', async () => {
  const { conversations } = stores();
  const conv = await conversations.create(UID_A, { title: 'مراجعة التفاضل' });

  const list = await conversations.list(UID_A);
  assert.equal(list.length, 1);
  assert.equal(list[0].title, 'مراجعة التفاضل');

  const got = await conversations.get(UID_A, conv.id);
  assert.equal(got.id, conv.id);
  assert.deepEqual(got.messages, []);

  assert.equal((await conversations.list(UID_B)).length, 0);
  await assert.rejects(() => conversations.get(UID_B, conv.id), err => err.code === 'AGENT_NOT_FOUND');
});

test('messages persist in order and bump the message count', async () => {
  const { conversations } = stores();
  const conv = await conversations.create(UID_A);
  await conversations.appendMessage(UID_A, conv.id, { role: 'user', content: 'السلام عليكم' });
  await conversations.appendMessage(UID_A, conv.id, { role: 'assistant', content: 'أهلًا بك' });

  const got = await conversations.get(UID_A, conv.id);
  assert.equal(got.messages.length, 2);
  assert.deepEqual(got.messages.map(m => m.content), ['السلام عليكم', 'أهلًا بك']);
  assert.equal(got.messageCount, 2);
});

test('appending to another user\'s conversation is refused', async () => {
  const { conversations } = stores();
  const conv = await conversations.create(UID_A);
  await assert.rejects(
    () => conversations.appendMessage(UID_B, conv.id, { role: 'user', content: 'intrusion' }),
    err => err.code === 'AGENT_NOT_FOUND'
  );
  assert.equal((await conversations.get(UID_A, conv.id)).messages.length, 0);
});

test('conversation rename and delete are uid-scoped', async () => {
  const { conversations } = stores();
  const conv = await conversations.create(UID_A);
  await conversations.appendMessage(UID_A, conv.id, { role: 'user', content: 'x' });

  await conversations.rename(UID_A, conv.id, 'عنوان جديد');
  assert.equal((await conversations.get(UID_A, conv.id)).title, 'عنوان جديد');
  await assert.rejects(() => conversations.rename(UID_B, conv.id, 'hijack'), err => err.code === 'AGENT_NOT_FOUND');

  await conversations.remove(UID_A, conv.id);
  assert.equal((await conversations.list(UID_A)).length, 0);
  await assert.rejects(() => conversations.get(UID_A, conv.id), err => err.code === 'AGENT_NOT_FOUND');
});

test('memory create + list + delete is uid-scoped', async () => {
  const { memories } = stores();
  const mem = await memories.create(UID_A, { type: 'preference', content: 'يفضل المذاكرة صباحًا' });

  const list = await memories.list(UID_A);
  assert.equal(list.length, 1);
  assert.equal(list[0].content, 'يفضل المذاكرة صباحًا');
  assert.equal((await memories.list(UID_B)).length, 0);

  await assert.rejects(() => memories.remove(UID_B, mem.id), err => err.code === 'AGENT_NOT_FOUND');
  await memories.remove(UID_A, mem.id);
  assert.equal((await memories.list(UID_A)).length, 0);
});

test('memory rejects empty content and caps stored length', async () => {
  const { memories } = stores();
  await assert.rejects(() => memories.create(UID_A, { content: '   ' }), err => err.code === 'AGENT_INVALID_REQUEST');
  const long = await memories.create(UID_A, { content: 'ا'.repeat(5000) });
  assert.equal(long.content.length, 2000);
});

test('usage record normalizes fields and rejects an estimated cost without a stated basis', async () => {
  const { usage } = stores();
  const rec = await usage.record(UID_A, {
    provider: 'gemini',
    model: 'gemini-2.0-flash-live-001',
    runId: 'run_1',
    inputTokens: 120,
    outputTokens: 40,
    usageSource: 'provider_reported',
    status: 'completed'
  });
  assert.equal(rec.inputTokens, 120);
  assert.equal(rec.usageSource, 'provider_reported');

  await assert.rejects(
    () => usage.record(UID_A, { estimatedCostUsd: 0.01, usageSource: 'provider_reported' }),
    err => err.code === 'AGENT_INVALID_REQUEST'
  );

  const estimated = await usage.record(UID_A, { estimatedCostUsd: 0.02, usageSource: 'estimated', estimateNotes: 'env price table' });
  assert.equal(estimated.estimatedCostUsd, 0.02);
});

test('provider-reported cost is a separate number and is never invented', async () => {
  const { usage } = stores();
  await assert.rejects(
    () => usage.record(UID_A, { providerReportedCostUsd: 0.5, usageSource: 'estimated', estimateNotes: 'x' }),
    err => err.code === 'AGENT_INVALID_REQUEST'
  );
  await assert.rejects(
    () => usage.record(UID_A, { providerReportedCostUsd: 0.5, usageSource: 'unavailable' }),
    err => err.code === 'AGENT_INVALID_REQUEST'
  );

  await usage.record(UID_A, { providerReportedCostUsd: 0.25, usageSource: 'provider_reported' });
  await usage.record(UID_A, { inputTokens: 10, usageSource: 'estimated', estimatedCostUsd: 0.001, estimateNotes: 'price/env' });
  await usage.record(UID_A, { usageSource: 'unavailable' });

  const summary = await usage.summary(UID_A);
  assert.equal(summary.totals.providerReportedCostUsd, 0.25, 'only the provider-reported cost counts');
  assert.equal(summary.totals.estimatedCostUsd, 0.001);
});

test('usage summary separates provider-reported from estimated values', async () => {
  const { usage } = stores();
  await usage.record(UID_A, { inputTokens: 100, outputTokens: 50, usageSource: 'provider_reported' });
  await usage.record(UID_A, { inputTokens: 10, outputTokens: 5, usageSource: 'estimated', estimatedCostUsd: 0.001, estimateNotes: 'price/env' });
  await usage.record(UID_A, { usageSource: 'unavailable', status: 'failed' });
  await usage.record(UID_B, { inputTokens: 999, outputTokens: 999, usageSource: 'provider_reported' });

  const summary = await usage.summary(UID_A);
  assert.equal(summary.totals.records, 3);
  assert.equal(summary.totals.providerReportedRecords, 1);
  assert.equal(summary.totals.estimatedRecords, 1);
  assert.equal(summary.totals.unavailableRecords, 1);
  assert.equal(summary.totals.inputTokens, 110);
  assert.equal(summary.totals.outputTokens, 55);
  assert.equal(summary.totals.estimatedCostUsd, 0.001);
  assert.equal(summary.providerReportedTokens, 150, 'must not count estimated or other users');
});
