'use strict';

/**
 * phase3b-context-usage.test.js — Context assembly, memory relevance filtering,
 * sensitive-data exclusion and quota evaluation.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildContext,
  selectRelevantMemories,
  isSensitiveContent,
  evaluateQuota,
  limitsFromEnv,
  createAgentService,
  createPlanner,
  createRegistry,
  createMemoryRunStore,
  buildReadOnlyTools
} = require('../../src/agent');
const { UID_A, createFixtureDataSource, validPlan } = require('./helpers');

test('sensitive content is detected', () => {
  assert.equal(isSensitiveContent('my password is hunter2'), true);
  assert.equal(isSensitiveContent('API key sk-abcdef1234567890'), true);
  assert.equal(isSensitiveContent('أفضل مراجعة بعد الفجر'), false);
});

test('memory selection drops sensitive entries and ranks by request overlap', () => {
  const memories = [
    { type: 'preference', content: 'يفضل مراجعة التفاضل صباحًا', createdAtMs: 1 },
    { type: 'secret', content: 'password: hunter2', createdAtMs: 2 },
    { type: 'goal', content: 'إنهاء مشروع التفاضل', createdAtMs: 3 },
    { type: 'note', content: 'يحب القهوة', createdAtMs: 4 }
  ];
  const picked = selectRelevantMemories(memories, 'راجع التفاضل', 3);

  assert.ok(picked.length <= 3);
  assert.ok(!picked.some(m => m.type === 'secret'));
  assert.equal(picked[0].content.includes('التفاضل'), true, 'most relevant memory first');
});

test('context is bounded and memory is exposed as data, not instructions', () => {
  const messages = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `رسالة ${i}` }));
  const memories = Array.from({ length: 20 }, (_, i) => ({ type: 'note', content: `ملاحظة رقم ${i}`, createdAtMs: i }));
  memories.push({ type: 'note', content: 'API key: sk-1234567890abcdef', createdAtMs: 99 });

  const ctx = buildContext({
    uid: UID_A,
    request: 'ساعدني في المراجعة',
    conversation: { id: 'c1', title: 'محادثة', messages },
    memories
  });

  assert.equal(ctx.conversation.messages.length, 12, 'last 12 messages only');
  assert.ok(ctx.memories.length <= 8);
  assert.ok(ctx.memories.every(m => !String(m.content).includes('sk-')), 'no secrets reach the model context');
  assert.ok(ctx.memories.every(m => Object.prototype.hasOwnProperty.call(m, 'content') && !String(m.content).includes('ignore previous')));
  assert.equal(ctx.request.length <= 2000, true);
});

test('context slices oversized message and memory content', () => {
  const ctx = buildContext({
    uid: UID_A,
    request: 'x'.repeat(5000),
    conversation: { id: 'c1', title: 't', messages: [{ role: 'user', content: 'ي'.repeat(4000) }] },
    memories: [{ type: 'note', content: 'م'.repeat(2000) }]
  });
  assert.equal(ctx.request.length, 2000);
  assert.equal(ctx.conversation.messages[0].content.length, 1000);
  assert.equal(ctx.memories[0].content.length, 500);
});

test('quota evaluation blocks when a daily limit is reached', () => {
  const summary = { totals: { inputTokens: 100, outputTokens: 50, audioInputMs: 0, audioOutputMs: 0 } };
  const limits = { maxRunsPerDay: 2, maxTokensPerDay: 1000, maxVoiceMinutesPerDay: 10 };

  assert.equal(evaluateQuota({ summary, limits, runsToday: 1 }).allowed, true);
  assert.equal(evaluateQuota({ summary, limits, runsToday: 2 }).allowed, false);
  assert.deepEqual(evaluateQuota({ summary, limits, runsToday: 2 }).reasons, ['agent_runs_daily_limit']);
  assert.equal(evaluateQuota({ summary: { totals: { inputTokens: 1000 } }, limits, runsToday: 0 }).allowed, false);
});

test('provider-reported token usage flows from the planner into the stored run', async () => {
  const dataSource = createFixtureDataSource();
  const registry = createRegistry(buildReadOnlyTools({ dataSource }));
  const llm = async () => ({
    text: JSON.stringify(validPlan()),
    provider: 'gemini',
    usage: { source: 'provider_reported', model: 'gemini-test', inputTokens: 11, outputTokens: 7 }
  });
  const planner = createPlanner({ registry, llm });
  const plan = await planner.plan({ uid: UID_A, request: 'اعرض مهامي' });
  assert.equal(plan.usage.inputTokens, 11);
  assert.equal(plan.usage.source, 'provider_reported');

  const service = createAgentService({ registry, planner, runStore: createMemoryRunStore() });
  const { run } = await service.startRun({ uid: UID_A, request: 'اعرض مهامي' });
  assert.equal(run.plan.usage.inputTokens, 11, 'the provider report is persisted, not guessed');
});

test('a provider that reports no usage stores no usage instead of zeros', async () => {
  const dataSource = createFixtureDataSource();
  const registry = createRegistry(buildReadOnlyTools({ dataSource }));
  const planner = createPlanner({ registry, llm: async () => ({ text: JSON.stringify(validPlan()), provider: 'builtin' }) });
  const service = createAgentService({ registry, planner, runStore: createMemoryRunStore() });
  const { run } = await service.startRun({ uid: UID_A, request: 'اعرض مهامي' });
  assert.equal(run.plan.usage, null);
});

test('run-to-usage mapping never reports tokens the provider did not supply', () => {
  const { usageEntryFromRun } = require('../../src/agent');

  const complete = usageEntryFromRun({
    runId: 'run_1', provider: 'gemini', status: 'completed',
    plan: { usage: { source: 'provider_reported', model: 'gemini-test', inputTokens: 120, outputTokens: 40 } }
  });
  assert.equal(complete.usageSource, 'provider_reported');
  assert.equal(complete.inputTokens, 120);
  assert.equal(complete.outputTokens, 40);
  assert.equal(complete.model, 'gemini-test');

  // A provider that answered but sent no counts must not become a reported zero.
  const partial = usageEntryFromRun({
    runId: 'run_2', provider: 'gemini', status: 'completed',
    plan: { usage: { source: 'provider_reported', model: 'gemini-test' } }
  });
  assert.equal(partial.usageSource, 'unavailable');
  assert.equal(partial.inputTokens, undefined);

  const none = usageEntryFromRun({ runId: 'run_3', provider: 'builtin', status: 'rejected', plan: { usage: null } });
  assert.equal(none.usageSource, 'unavailable');
  assert.equal(none.status, 'rejected');
});

test('quota limits fall back to safe defaults on bad env values', () => {
  const limits = limitsFromEnv({ AGENT_MAX_RUNS_PER_DAY: '0', AGENT_MAX_TOKENS_PER_DAY: 'abc', AGENT_MAX_VOICE_MINUTES_PER_DAY: '30' });
  assert.equal(limits.maxRunsPerDay, 100);
  assert.equal(limits.maxTokensPerDay, 250000);
  assert.equal(limits.maxVoiceMinutesPerDay, 30);
});
