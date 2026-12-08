'use strict';

/**
 * executor.js — Sequential read-only execution engine.
 *
 * Properties:
 *   - strict sequential ordering (no parallelism, deterministic traces)
 *   - per-step timeout, enforced even if the handler ignores its AbortSignal
 *   - error isolation: a failed step never aborts unrelated branches; dependent
 *     steps are skipped with an explicit reason
 *   - cancellation: an AbortSignal cancels in-flight and remaining steps
 *   - every step is written to the run store as it happens (append-only trace)
 *   - only read-only tools can execute; write tools are rejected by the registry
 */

const { AgentError } = require('./errors');
const { verifyStep } = require('./verifier');

const STEP_STATUS = Object.freeze({
  PENDING: 'pending',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  VERIFICATION_FAILED: 'verification_failed',
  FAILED: 'failed',
  TIMED_OUT: 'timed_out',
  SKIPPED: 'skipped',
  CANCELLED: 'cancelled',
  REJECTED: 'rejected',
  PENDING_APPROVAL: 'pending_approval'
});

const RUN_STATUS = Object.freeze({
  PLANNING: 'planning',
  RUNNING: 'running',
  COMPLETED: 'completed',
  COMPLETED_WITH_ERRORS: 'completed_with_errors',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  REJECTED: 'rejected',
  AWAITING_APPROVAL: 'awaiting_approval'
});

/** Runs `fn` with a hard timeout and cooperative cancellation. */
function runWithTimeout(fn, timeoutMs, parentSignal) {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    let settled = false;

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
      if (err) reject(err);
      else resolve(value);
    };

    const onParentAbort = () => {
      controller.abort();
      finish(new AgentError('AGENT_CANCELLED', 'تم إلغاء التنفيذ.'));
    };

    const timer = setTimeout(() => {
      controller.abort();
      finish(new AgentError('AGENT_TIMEOUT', `تجاوزت الخطوة الحد الزمني (${timeoutMs}ms).`));
    }, timeoutMs);

    if (parentSignal) {
      if (parentSignal.aborted) {
        onParentAbort();
        return;
      }
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }

    Promise.resolve()
      .then(() => fn(controller.signal))
      .then(value => finish(null, value), err => finish(err || new Error('unknown handler error')));
  });
}

function summarize(output) {
  try {
    const json = JSON.stringify(output);
    if (json.length <= 1200) return json;
    return `${json.slice(0, 1200)}…`;
  } catch (_) {
    return '[unserializable output]';
  }
}

/**
 * @param {{
 *   runId: string, uid: string, plan: object, registry: object, runStore: object,
 *   signal?: AbortSignal, verify?: boolean, clock?: {now: () => number}, onStep?: Function
 * }} input
 */
async function executePlan({ runId, uid, plan, registry, runStore, signal, verify = true, clock = Date, onStep, approvals = null, approvalTokens = null }) {
  if (!runId || !uid) throw new AgentError('AGENT_INTERNAL', 'execution requires runId and uid');
  const steps = plan.steps || [];
  const results = new Map();         // stepId -> recorded step
  const startedAtMs = clock.now();
  let cancelled = false;
  let awaitingApproval = false;

  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    const tool = registry.has(step.toolId) ? registry.get(step.toolId) : null;

    const record = {
      stepId: step.stepId,
      index,
      toolId: step.toolId,
      scope: tool ? tool.scope : 'unknown',
      requiresApproval: tool ? tool.requiresApproval : null,
      arguments: step.arguments,
      explanation: step.explanation,
      expectedResult: step.expectedResult,
      dependencies: step.dependencies || [],
      status: STEP_STATUS.PENDING,
      attempts: 0,
      startedAtMs: null,
      finishedAtMs: null,
      durationMs: null,
      output: null,
      outputSummary: '',
      error: null,
      verification: null
    };

    const finalize = async (patch) => {
      Object.assign(record, patch);
      record.finishedAtMs = record.finishedAtMs ?? clock.now();
      if (record.startedAtMs !== null) record.durationMs = Math.max(0, record.finishedAtMs - record.startedAtMs);
      results.set(record.stepId, record);
      await runStore.appendStep(runId, uid, record);
      if (typeof onStep === 'function') await onStep(record);
      return record;
    };

    // ── 1. Cancellation ──
    if (cancelled || signal?.aborted) {
      cancelled = true;
      await finalize({ status: STEP_STATUS.CANCELLED, error: { code: 'AGENT_CANCELLED', message: 'أُلغي قبل البدء.' } });
      continue;
    }

    // ── 2. Dependencies ──
    const blockedBy = (step.dependencies || []).find(dep => results.get(dep)?.status !== STEP_STATUS.SUCCEEDED);
    if (blockedBy) {
      await finalize({
        status: STEP_STATUS.SKIPPED,
        error: { code: 'AGENT_DEPENDENCY_FAILED', message: `تم تخطي الخطوة لأن "${blockedBy}" لم تنجح.` }
      });
      continue;
    }

    // ── 3. Registry gate (defense in depth: the plan was validated already) ──
    // Write steps require an explicit approval token. If none is supplied for
    // this step, mark it pending_approval and stop the run (awaiting approval).
    const toolPreview = registry.has(step.toolId) ? registry.get(step.toolId) : null;
    if (toolPreview && toolPreview.scope === 'write' && registry.writeExecutionEnabled) {
      const token = (approvalTokens && approvalTokens[step.stepId]) || null;
      if (!token) {
        await finalize({ status: STEP_STATUS.PENDING_APPROVAL, error: { code: 'AGENT_APPROVAL_REQUIRED', message: 'هذه الخطوة تتطلب موافقة صريحة قبل التنفيذ.' } });
        awaitingApproval = true;
        // stop processing remaining steps
        index = steps.length;
        continue;
      }
    }

    let checked;
    try {
      checked = registry.validateCall({ toolId: step.toolId, args: step.arguments, allowWrite: true });
    } catch (err) {
      const code = err instanceof AgentError ? err.code : 'AGENT_INVALID_ARGUMENTS';
      await finalize({ status: STEP_STATUS.REJECTED, error: { code, message: err.message, details: err.details || null } });
      continue;
    }

    record.startedAtMs = clock.now();
    record.status = STEP_STATUS.RUNNING;
    record.attempts = 1;

    // Consume approval token for write steps (single-use, atomic).
    if (checked.tool.scope === 'write' && approvals) {
      const token = (approvalTokens && approvalTokens[step.stepId]) || null;
      if (token) {
        try {
          await approvals.consumeApproval({ uid, token, runId, planHash: plan.planHash, step, tool: checked.tool });
        } catch (err) {
          const code = err instanceof AgentError ? err.code : 'AGENT_APPROVAL_INVALID';
          await finalize({ status: STEP_STATUS.REJECTED, error: { code, message: err.message } });
          continue;
        }
      }
    }

    // ── 4. Execute with a hard timeout ──
    let output;
    try {
      output = await runWithTimeout(
        stepSignal => checked.tool.handler(checked.args, { uid, runId, stepId: step.stepId, signal: stepSignal, clock }),
        checked.tool.timeoutMs,
        signal
      );
    } catch (err) {
      const isAgent = err instanceof AgentError;
      const code = isAgent ? err.code : 'AGENT_STEP_FAILED';
      if (code === 'AGENT_CANCELLED') cancelled = true;
      await finalize({
        status: code === 'AGENT_TIMEOUT'
          ? STEP_STATUS.TIMED_OUT
          : code === 'AGENT_CANCELLED'
            ? STEP_STATUS.CANCELLED
            : STEP_STATUS.FAILED,
        error: {
          code,
          // Error isolation: provider/SDK internals stay server-side; the trace keeps
          // only the public, structured reason.
          message: isAgent ? err.message : (checked.tool.errorHandling.publicMessage || 'تعذر تنفيذ هذه الخطوة.'),
          retryable: Boolean(checked.tool.errorHandling.retryable)
        }
      });
      continue;
    }

    // ── 5. Verification ──
    if (!verify) {
      await finalize({ status: STEP_STATUS.SUCCEEDED, output, outputSummary: summarize(output), verification: { verified: null, skipped: true, checks: [] } });
      continue;
    }

    const verification = await verifyStep({ tool: checked.tool, args: checked.args, output, ctx: { uid, runId, stepId: step.stepId } });
    await finalize({
      status: verification.verified ? STEP_STATUS.SUCCEEDED : STEP_STATUS.VERIFICATION_FAILED,
      output,
      outputSummary: summarize(output),
      verification,
      ...(verification.verified ? {} : {
        error: { code: 'AGENT_VERIFICATION_FAILED', message: 'نتيجة الأداة لا تطابق حالة الخادم الفعلية.' }
      })
    });
  }

  const stepRecords = steps.map(s => results.get(s.stepId)).filter(Boolean);
  const counts = stepRecords.reduce((acc, s) => {
    acc[s.status] = (acc[s.status] || 0) + 1;
    return acc;
  }, {});

  const succeeded = counts[STEP_STATUS.SUCCEEDED] || 0;
  const failures = stepRecords.length - succeeded;
  const verificationFailures = counts[STEP_STATUS.VERIFICATION_FAILED] || 0;
  const errorCount = failures;

  let status = RUN_STATUS.COMPLETED;
  if (awaitingApproval) status = RUN_STATUS.AWAITING_APPROVAL;
  else if (cancelled) status = RUN_STATUS.CANCELLED;
  else if (succeeded === 0) status = RUN_STATUS.FAILED;
  else if (failures > 0) status = RUN_STATUS.COMPLETED_WITH_ERRORS;

  return {
    status,
    startedAtMs,
    completedAtMs: clock.now(),
    steps: stepRecords,
    counts,
    stepCount: stepRecords.length,
    succeededCount: succeeded,
    errorCount,
    verificationFailures,
    cancelled,
    awaitingApproval
  };
}

module.exports = { executePlan, runWithTimeout, STEP_STATUS, RUN_STATUS };
