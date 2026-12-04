'use strict';

/**
 * service.js — Agent Core orchestration facade.
 *
 * Converts the trusted server request context (uid) + a natural-language request
 * into a stored, verified run:
 *
 *   startRun → create run doc → plan (provider + 1 repair) → execute (sequential,
 *   read-only) → verify → close run
 *
 * Every run is keyed by an id derived from the authenticated uid, so a run can
 * never cross accounts, and repeated submissions with the same idempotency key
 * return the existing run instead of executing the plan twice.
 */

const crypto = require('node:crypto');
const { AgentError } = require('./errors');
const { executePlan, RUN_STATUS, STEP_STATUS } = require('./executor');
const { sha256Hex } = require('./util');

function createAgentService({ registry, planner, runStore, approvals = null, clock = Date, verify = true } = {}) {
  if (!registry || !planner || !runStore) {
    throw new AgentError('AGENT_INTERNAL', 'agent service requires registry, planner and runStore');
  }

  function deriveRunId(uid, idempotencyKey) {
    if (idempotencyKey) return `run_${sha256Hex(`${uid}:${String(idempotencyKey).slice(0, 200)}`).slice(0, 32)}`;
    return `run_${crypto.randomUUID()}`;
  }

  return {
    registry,
    planner,
    runStore,
    approvals,

    capabilities() {
      return {
        phase: '3a',
        writeExecutionEnabled: false,
        approvalsEnabled: false,
        maxSteps: planner.maxSteps,
        tools: registry.list()
      };
    },

    /** Plan only — no execution, no run record. */
    async plan({ uid, request, signal }) {
      return planner.plan({ uid, request, signal });
    },

    /**
     * Plan + execute + verify, persisted as an agentRuns record.
     * @param {{uid: string, request: string, idempotencyKey?: string, signal?: AbortSignal}} input
     */
    async startRun({ uid, request, idempotencyKey, signal }) {
      if (!uid) throw new AgentError('AGENT_INVALID_REQUEST', 'غياب هوية المستخدم الموثوقة.');
      const requestText = String(request || '').trim();
      if (!requestText) throw new AgentError('AGENT_INVALID_REQUEST', 'اكتب طلبك أولًا.');
      if (requestText.length > 2000) throw new AgentError('AGENT_INVALID_REQUEST', 'الطلب أطول من الحد (2000 حرف).');
      const runId = deriveRunId(uid, idempotencyKey);
      const createdAtMs = clock.now();

      try {
        await runStore.createRun({
          runId,
          userId: uid,
          status: RUN_STATUS.PLANNING,
          request: String(request || '').slice(0, 2000),
          idempotencyKey: idempotencyKey ? String(idempotencyKey).slice(0, 200) : null,
          createdAtMs,
          createdAt: new Date(createdAtMs).toISOString(),
          completedAtMs: null,
          completedAt: null,
          plan: null,
          planHash: null,
          provider: null,
          stepCount: 0,
          errorCount: 0,
          verificationFailures: 0,
          error: null
        });
      } catch (err) {
        if (err instanceof AgentError && err.code === 'AGENT_DUPLICATE_RUN') {
          const existing = await runStore.getRun(runId, uid);
          return { run: existing, duplicate: true };
        }
        throw err;
      }

      let plan;
      try {
        plan = await planner.plan({ uid, request, signal });
      } catch (err) {
        const closed = await runStore.updateRun(runId, uid, {
          status: RUN_STATUS.REJECTED,
          completedAtMs: clock.now(),
          completedAt: new Date(clock.now()).toISOString(),
          error: {
            code: err instanceof AgentError ? err.code : 'AGENT_INTERNAL',
            message: err instanceof AgentError ? err.message : 'تعذر بناء الخطة.',
            details: err instanceof AgentError ? err.details : null
          }
        });
        return { run: closed, duplicate: false };
      }

      await runStore.updateRun(runId, uid, {
        status: RUN_STATUS.RUNNING,
        plan: { summary: plan.summary, steps: plan.steps, repaired: plan.repaired },
        planHash: plan.planHash,
        provider: plan.provider,
        stepCount: plan.steps.length
      });

      const result = await executePlan({
        runId,
        uid,
        plan,
        registry,
        runStore,
        signal,
        verify,
        clock
      });

      const completedAtMs = result.completedAtMs;
      const run = await runStore.updateRun(runId, uid, {
        status: result.status,
        completedAtMs,
        completedAt: new Date(completedAtMs).toISOString(),
        stepCount: result.stepCount,
        succeededCount: result.succeededCount,
        errorCount: result.errorCount,
        verificationFailures: result.verificationFailures,
        counts: result.counts
      });

      return { run, duplicate: false };
    },

    async getRun({ uid, runId }) {
      if (!runId) throw new AgentError('AGENT_INVALID_REQUEST', 'معرّف التنفيذ مطلوب.');
      return runStore.getRun(runId, uid);
    },

    async listRuns({ uid, limit = 20 }) {
      return runStore.listRuns(uid, limit);
    }
  };
}

module.exports = { createAgentService, RUN_STATUS, STEP_STATUS };
