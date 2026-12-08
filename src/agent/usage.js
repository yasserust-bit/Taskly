'use strict';

/**
 * usage.js — Provider-independent usage accounting.
 *
 * A usage record never invents numbers. Every numeric field is optional and the
 * record states where each one came from:
 *   usageSource: 'provider_reported' | 'estimated' | 'unavailable'
 *
 * `estimated` records must carry `estimateNotes` explaining the basis. Quotas
 * are evaluated against stored records only, so a missing provider number simply
 * does not count toward a token/duration limit (it is surfaced in the summary as
 * `unavailableRecords` rather than treated as zero usage).
 */

const { AgentError } = require('./errors');

const COLL = 'agentUsage';

const DEFAULT_LIMITS = Object.freeze({
  maxRunsPerDay: 100,
  maxTokensPerDay: 250_000,
  maxVoiceMinutesPerDay: 60
});

function limitsFromEnv(env = process.env) {
  const num = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    maxRunsPerDay: num(env.AGENT_MAX_RUNS_PER_DAY, DEFAULT_LIMITS.maxRunsPerDay),
    maxTokensPerDay: num(env.AGENT_MAX_TOKENS_PER_DAY, DEFAULT_LIMITS.maxTokensPerDay),
    maxVoiceMinutesPerDay: num(env.AGENT_MAX_VOICE_MINUTES_PER_DAY, DEFAULT_LIMITS.maxVoiceMinutesPerDay)
  };
}

const SOURCES = new Set(['provider_reported', 'estimated', 'unavailable']);

function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Build a normalized, UID-scoped usage record. Unknown fields are dropped. */
function normalizeUsage(uid, entry = {}) {
  if (!uid) throw new AgentError('AGENT_INVALID_REQUEST', 'غياب هوية المستخدم.');
  const source = SOURCES.has(entry.usageSource) ? entry.usageSource : 'unavailable';
  const estimatedCostUsd = numberOrNull(entry.estimatedCostUsd);
  if (estimatedCostUsd !== null && source !== 'estimated') {
    throw new AgentError('AGENT_INVALID_REQUEST', 'التكلفة المقدّرة يجب أن تكون مسجّلة كمصدر estimated.');
  }
  // A provider-reported cost is a different number from an estimate and is only
  // accepted when the provider actually reported it.
  const providerReportedCostUsd = numberOrNull(entry.providerReportedCostUsd);
  if (providerReportedCostUsd !== null && source !== 'provider_reported') {
    throw new AgentError('AGENT_INVALID_REQUEST', 'تكلفة المزوّد يجب أن تكون مسجّلة كمصدر provider_reported.');
  }
  return {
    userId: uid,
    provider: entry.provider ? String(entry.provider).slice(0, 40) : null,
    model: entry.model ? String(entry.model).slice(0, 80) : null,
    conversationId: entry.conversationId ? String(entry.conversationId).slice(0, 120) : null,
    runId: entry.runId ? String(entry.runId).slice(0, 120) : null,
    inputTokens: numberOrNull(entry.inputTokens),
    outputTokens: numberOrNull(entry.outputTokens),
    audioInputMs: numberOrNull(entry.audioInputMs),
    audioOutputMs: numberOrNull(entry.audioOutputMs),
    estimatedCostUsd,
    providerReportedCostUsd,
    estimateNotes: source === 'estimated' ? String(entry.estimateNotes || 'basis not stated').slice(0, 300) : null,
    usageSource: source,
    status: String(entry.status || 'completed').slice(0, 40),
    atMs: Number.isFinite(entry.atMs) ? entry.atMs : Date.now()
  };
}

/**
 * Map a finished agent run to a usage record.
 *
 * A `provider_reported` row is only produced when the provider supplied real
 * token counts; a provider that returned an empty/partial usage object yields an
 * `unavailable` row, never a reported zero. This is what keeps the quota numbers
 * honest when a provider omits usage.
 */
function usageEntryFromRun(run, { model = null } = {}) {
  const reported = run && run.plan && run.plan.usage;
  const inputTokens = reported ? numberOrNull(reported.inputTokens) : null;
  const outputTokens = reported ? numberOrNull(reported.outputTokens) : null;
  const provider = (run && run.provider) || (reported && reported.provider) || 'unknown';
  const hasCounts = inputTokens !== null || outputTokens !== null;

  if (reported && reported.source === 'provider_reported' && hasCounts) {
    return {
      provider,
      model: reported.model || model || null,
      runId: (run && run.runId) || null,
      inputTokens,
      outputTokens,
      usageSource: 'provider_reported',
      status: (run && run.status) || 'unknown'
    };
  }

  return {
    provider,
    model: model || null,
    runId: (run && run.runId) || null,
    usageSource: 'unavailable',
    status: (run && run.status) || 'unknown'
  };
}

function createUsageStore(getDb, { clock = Date } = {}) {
  const db = () => {
    const handle = getDb ? getDb() : null;
    if (!handle) throw new AgentError('AGENT_INTERNAL', 'Firestore not initialized');
    return handle;
  };
  return {
    async record(uid, entry) {
      const row = normalizeUsage(uid, { ...entry, atMs: entry && entry.atMs != null ? entry.atMs : clock.now() });
      const ref = db().collection(COLL).doc();
      await ref.set({ id: ref.id, ...row });
      return { id: ref.id, ...row };
    },
    async list(uid, { limit = 200 } = {}) {
      // Single-field filter only: no composite index to deploy, and the bound is
      // small enough to order newest-first in memory.
      const cap = Math.min(500, Math.max(1, limit));
      const snap = await db().collection(COLL).where('userId', '==', uid).limit(500).get();
      return snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.atMs || 0) - (a.atMs || 0))
        .slice(0, cap);
    },
    async summary(uid, { sinceMs = 0 } = {}) {
      const rows = (await this.list(uid, { limit: 500 })).filter(r => r.atMs >= sinceMs);
      const totals = {
        records: rows.length,
        providerReportedRecords: 0,
        estimatedRecords: 0,
        unavailableRecords: 0,
        inputTokens: 0,
        outputTokens: 0,
        audioInputMs: 0,
        audioOutputMs: 0,
        providerReportedCostUsd: 0,
        estimatedCostUsd: 0
      };
      for (const r of rows) {
        if (r.usageSource === 'provider_reported') totals.providerReportedRecords++;
        else if (r.usageSource === 'estimated') totals.estimatedRecords++;
        else totals.unavailableRecords++;
        totals.inputTokens += r.inputTokens || 0;
        totals.outputTokens += r.outputTokens || 0;
        totals.audioInputMs += r.audioInputMs || 0;
        totals.audioOutputMs += r.audioOutputMs || 0;
        if (r.estimatedCostUsd !== null && r.estimatedCostUsd !== undefined) totals.estimatedCostUsd += r.estimatedCostUsd;
        if (r.providerReportedCostUsd !== null && r.providerReportedCostUsd !== undefined) totals.providerReportedCostUsd += r.providerReportedCostUsd;
      }
      return {
        uid,
        sinceMs,
        totals,
        providerReportedTokens: rows
          .filter(r => r.usageSource === 'provider_reported')
          .reduce((sum, r) => sum + (r.inputTokens || 0) + (r.outputTokens || 0), 0)
      };
    }
  };
}

/**
 * Evaluate stored usage against per-user limits.
 * @returns {{allowed: boolean, used: object, limits: object, reasons: string[]}}
 */
function evaluateQuota({ summary, limits = DEFAULT_LIMITS, runsToday = 0 }) {
  const totals = (summary && summary.totals) || {};
  const reasons = [];
  const tokens = (totals.inputTokens || 0) + (totals.outputTokens || 0);
  const voiceMinutes = Math.ceil(((totals.audioInputMs || 0) + (totals.audioOutputMs || 0)) / 60000);
  if (runsToday >= limits.maxRunsPerDay) reasons.push('agent_runs_daily_limit');
  if (tokens >= limits.maxTokensPerDay) reasons.push('tokens_daily_limit');
  if (voiceMinutes >= limits.maxVoiceMinutesPerDay) reasons.push('voice_minutes_daily_limit');
  return {
    allowed: reasons.length === 0,
    used: { runsToday, tokens, voiceMinutes },
    limits,
    reasons
  };
}

module.exports = {
  COLL,
  DEFAULT_LIMITS,
  limitsFromEnv,
  normalizeUsage,
  usageEntryFromRun,
  createUsageStore,
  evaluateQuota
};
