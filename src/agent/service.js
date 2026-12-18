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
const { executePlan, runWithTimeout, RUN_STATUS, STEP_STATUS } = require('./executor');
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
        phase: '3b',
        writeExecutionEnabled: registry.writeExecutionEnabled,
        approvalsEnabled: Boolean(approvals),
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
        // `usage` is the provider's own report (or null when it reported none);
        // it is stored so accounting never has to guess.
        plan: { summary: plan.summary, steps: plan.steps, repaired: plan.repaired, usage: plan.usage || null },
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
        clock,
        approvals,
        approvalTokens: null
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

    /**
     * Execute one registry tool directly (voice function calling). Read tools
     * run immediately; write tools go through the same stored-run approval flow
     * as chat plans, so nothing is written without an explicit approval token.
     */
    async callTool({ uid, toolId, args = {} }) {
      if (!uid) throw new AgentError('AGENT_INVALID_REQUEST', 'غياب هوية المستخدم الموثوقة.');
      const id = String(toolId || '').trim();
      const tool = registry.get(id);
      const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
      const checked = registry.validateCall({ toolId: id, args: safeArgs, allowWrite: registry.writeExecutionEnabled });
      if (tool.scope === 'read') {
        const output = await runWithTimeout(
          signal => checked.tool.handler(checked.args, { uid, runId: null, stepId: 'tool', signal, clock }),
          checked.tool.timeoutMs
        );
        const verification = await (require('./verifier').verifyStep)({
          tool: checked.tool, args: checked.args, output, ctx: { uid, runId: null, stepId: 'tool' }
        });
        return {
          status: verification.verified ? 'succeeded' : 'verification_failed',
          toolId: id, toolName: checked.tool.name, output, verification
        };
      }
      const step = {
        stepId: 's1',
        toolId: id,
        arguments: checked.args,
        explanation: checked.tool.name || id,
        expectedResult: 'تنفيذ الأداة بعد الموافقة',
        dependencies: []
      };
      const plan = { summary: checked.tool.name || id, steps: [step] };
      const planHash = require('./planner').planFingerprint(plan.steps);
      const runId = deriveRunId(uid);
      const createdAtMs = clock.now();
      await runStore.createRun({
        runId,
        userId: uid,
        status: RUN_STATUS.RUNNING,
        request: `voice:${id}`,
        idempotencyKey: null,
        createdAtMs,
        createdAt: new Date(createdAtMs).toISOString(),
        completedAtMs: null,
        completedAt: null,
        plan: { summary: plan.summary, steps: plan.steps, repaired: false, usage: null },
        planHash,
        provider: 'voice-live',
        stepCount: 1,
        errorCount: 0,
        verificationFailures: 0,
        error: null
      });
      const result = await executePlan({
        runId, uid, plan: { ...plan, planHash }, registry, runStore, verify: true, clock, approvals, approvalTokens: null
      });
      const completedAtMs = result.completedAtMs;
      await runStore.updateRun(runId, uid, {
        status: result.status,
        completedAtMs,
        completedAt: new Date(completedAtMs).toISOString(),
        stepCount: result.stepCount,
        succeededCount: result.succeededCount,
        errorCount: result.errorCount,
        verificationFailures: result.verificationFailures,
        counts: result.counts
      });
      const rec = (result.steps || [])[0] || null;
      return {
        status: result.status,
        runId,
        stepId: step.stepId,
        toolId: id,
        toolName: checked.tool.name,
        explanation: checked.tool.name || id,
        requiresApproval: checked.tool.requiresApproval,
        arguments: checked.args,
        output: rec ? rec.output : null,
        verification: rec ? rec.verification : null,
        error: rec ? rec.error : null
      };
    },

    async getRun({ uid, runId }) {
      if (!runId) throw new AgentError('AGENT_INVALID_REQUEST', 'معرّف التنفيذ مطلوب.');
      return runStore.getRun(runId, uid);
    },

    async listRuns({ uid, limit = 20 }) {
      return runStore.listRuns(uid, limit);
    },

    /**
     * Mint an approval token for one pending write step of a stored run.
     */
    async requestApproval({ uid, runId, stepId }) {
      if (!approvals) throw new AgentError('AGENT_APPROVAL_NOT_CONFIGURED', 'الموافقات غير مُعدّة على السيرفر.');
      const run = await runStore.getRun(runId, uid);
      const plan = run.plan;
      if (!plan || !Array.isArray(plan.steps)) throw new AgentError('AGENT_NOT_FOUND', 'الخطة غير موجودة.');
      const step = plan.steps.find(s => s.stepId === stepId);
      if (!step) throw new AgentError('AGENT_NOT_FOUND', 'الخطوة غير موجودة في الخطة.');
      const tool = registry.get(step.toolId);
      if (tool.scope !== 'write') throw new AgentError('AGENT_INVALID_REQUEST', 'الموافقات تُطلب فقط لأدوات الكتابة.');
      const rec = await approvals.requestApproval({ uid, runId, planHash: run.planHash, step, tool });
      // persist approval record reference in run store? store minimal
      await runStore.updateRun(runId, uid, { lastApprovalId: rec.approvalId });
      return rec;
    },

    /**
     * Consume an approval and execute the corresponding single step.
     */
    async approveApproval({ uid, runId, stepId, token }) {
      if (!approvals) throw new AgentError('AGENT_APPROVAL_NOT_CONFIGURED', 'الموافقات غير مُعدّة على السيرفر.');
      const run = await runStore.getRun(runId, uid);
      const plan = run.plan;
      if (!plan || !Array.isArray(plan.steps)) throw new AgentError('AGENT_NOT_FOUND', 'الخطة غير موجودة.');
      const step = plan.steps.find(s => s.stepId === stepId);
      if (!step) throw new AgentError('AGENT_NOT_FOUND', 'الخطوة غير موجودة في الخطة.');
      const tool = registry.get(step.toolId);
      if (tool.scope !== 'write') throw new AgentError('AGENT_INVALID_REQUEST', 'الخطوة ليست كتابية.');

      // A rejected or already-finished step can never be (re)executed, even with a
      // valid, unexpired token that was minted before the rejection.
      const existing = (run.steps || []).find(s => s.stepId === stepId);
      if (existing && existing.status === 'rejected') {
        throw new AgentError('AGENT_APPROVAL_INVALID', 'تم رفض هذه الخطوة، ولا يمكن تنفيذها بعد الرفض.');
      }
      if (existing && existing.status === 'succeeded') {
        throw new AgentError('AGENT_APPROVAL_USED', 'تم تنفيذ هذه الخطوة بالفعل.');
      }

      // validate args
      const checked = registry.validateCall({ toolId: step.toolId, args: step.arguments, allowWrite: true });

      // consume approval (throws on mismatch/expired/used)
      await approvals.consumeApproval({ uid, token, runId, planHash: run.planHash, step, tool: checked.tool });

      // execute single step
      const record = {
        stepId: step.stepId,
        index: plan.steps.indexOf(step),
        toolId: step.toolId,
        scope: checked.tool.scope,
        requiresApproval: checked.tool.requiresApproval,
        arguments: step.arguments,
        explanation: step.explanation,
        expectedResult: step.expectedResult,
        dependencies: step.dependencies || [],
        status: 'running',
        attempts: 1,
        startedAtMs: clock.now(),
        finishedAtMs: null,
        durationMs: null,
        output: null,
        outputSummary: '',
        error: null,
        verification: null
      };

      let output;
      try {
        output = await (async () => {
          return await new Promise((resolve, reject) => {
            const ctrl = new AbortController();
            const t = setTimeout(() => { ctrl.abort(); reject(new AgentError('AGENT_TIMEOUT', 'تجاوزت الخطوة الحد الزمني.')); }, checked.tool.timeoutMs);
            Promise.resolve().then(() => checked.tool.handler(checked.args, { uid, runId, stepId: step.stepId, signal: ctrl.signal, clock }))
              .then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
          });
        })();
      } catch (err) {
        const isAgent = err instanceof AgentError;
        record.status = isAgent && err.code === 'AGENT_TIMEOUT' ? 'timed_out' : 'failed';
        record.error = { code: isAgent ? err.code : 'AGENT_STEP_FAILED', message: isAgent ? err.message : 'تعذر تنفيذ هذه الخطوة.' };
        record.finishedAtMs = clock.now();
        record.durationMs = record.finishedAtMs - record.startedAtMs;
        await runStore.appendStep(runId, uid, record);
        throw err;
      }

      // verify
      let verification = { verified: true, checks: [] };
      try {
        verification = await (require('./verifier').verifyStep)({ tool: checked.tool, args: checked.args, output, ctx: { uid, runId, stepId: step.stepId } });
      } catch (e) {
        verification = { verified: false, checks: [], error: 'verification_read_failed' };
      }
      record.status = verification.verified ? 'succeeded' : 'verification_failed';
      record.output = output;
      record.outputSummary = JSON.stringify(output).slice(0, 1200);
      record.verification = verification;
      record.finishedAtMs = clock.now();
      record.durationMs = record.finishedAtMs - record.startedAtMs;
      await runStore.appendStep(runId, uid, record);

      // update run status based on remaining pending steps
      const freshRun = await runStore.getRun(runId, uid);
      const pending = (plan.steps || []).filter(s => {
        const rec = (freshRun.steps || []).find(r => r.stepId === s.stepId);
        return !rec || rec.status === 'pending_approval' || rec.status === 'pending';
      });
      const allDone = (plan.steps || []).every(s => {
        const rec = (freshRun.steps || []).find(r => r.stepId === s.stepId);
        return rec && rec.status === 'succeeded';
      });
      const newStatus = allDone ? 'completed' : (pending.length ? 'awaiting_approval' : 'completed_with_errors');
      await runStore.updateRun(runId, uid, { status: newStatus });

      return { runId, stepId, status: record.status, output, verification };
    },

    /**
     * Reject a pending approval (no execution).
     */
    async rejectApproval({ uid, runId, stepId }) {
      const run = await runStore.getRun(runId, uid);
      const plan = run.plan;
      if (!plan || !Array.isArray(plan.steps)) throw new AgentError('AGENT_NOT_FOUND', 'الخطة غير موجودة.');
      const step = plan.steps.find(s => s.stepId === stepId);
      if (!step) throw new AgentError('AGENT_NOT_FOUND', 'الخطوة غير موجودة في الخطة.');
      const tool = registry.get(step.toolId);
      // A rejection is only meaningful for a write step that has not run yet.
      // Without this guard a rejection could overwrite an executed step's trace.
      if (tool.scope !== 'write') throw new AgentError('AGENT_INVALID_REQUEST', 'الخطوة ليست كتابية.');
      const stepRec = (run.steps || []).find(s => s.stepId === stepId);
      if (stepRec && (stepRec.status === 'succeeded' || stepRec.status === 'verification_failed')) {
        throw new AgentError('AGENT_APPROVAL_USED', 'تم تنفيذ هذه الخطوة بالفعل، ولا يمكن رفضها بعد التنفيذ.');
      }
      if (stepRec && stepRec.status === 'rejected') {
        return { runId, stepId, status: 'rejected', alreadyRejected: true };
      }
      if (stepRec && stepRec.status !== 'pending_approval' && stepRec.status !== 'pending') {
        throw new AgentError('AGENT_APPROVAL_INVALID', 'لا يمكن رفض خطوة في هذه الحالة.');
      }
      await runStore.appendStep(runId, uid, {
        ...(stepRec || {
          stepId,
          index: plan.steps.indexOf(step),
          toolId: step.toolId,
          scope: tool.scope,
          requiresApproval: tool.requiresApproval,
          arguments: step.arguments,
          explanation: step.explanation,
          expectedResult: step.expectedResult,
          dependencies: step.dependencies || [],
          attempts: 0,
          startedAtMs: null,
          finishedAtMs: null,
          durationMs: null,
          output: null,
          outputSummary: '',
          verification: null
        }),
        status: 'rejected',
        error: { code: 'AGENT_APPROVAL_REJECTED', message: 'رفض المستخدم تنفيذ هذه الخطوة.' }
      });
      await runStore.updateRun(runId, uid, { status: 'completed_with_errors' });
      return { runId, stepId, status: 'rejected' };
    }
  };
}

module.exports = { createAgentService, RUN_STATUS, STEP_STATUS };
