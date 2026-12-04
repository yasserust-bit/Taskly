'use strict';

/**
 * runs/memory-run-store.js — Reference implementation of the AgentRunStore port.
 *
 * Used by tests (and any isolated environment) so the full pipeline can be
 * exercised without touching Firestore. The port contract is identical to the
 * Firestore implementation, including UID scoping and duplicate-run protection.
 */

const { AgentError } = require('../errors');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createMemoryRunStore() {
  const runs = new Map(); // runId -> run record (includes steps)

  function requireOwned(runId, uid) {
    const run = runs.get(String(runId));
    // A run owned by another user is reported as not-found: the API must not
    // leak the existence of another user's execution logs.
    if (!run || run.userId !== uid) throw new AgentError('AGENT_NOT_FOUND', 'التنفيذ غير موجود.');
    return run;
  }

  return {
    async createRun(run) {
      if (runs.has(run.runId)) throw new AgentError('AGENT_DUPLICATE_RUN', 'هذا التنفيذ موجود بالفعل.', { details: { runId: run.runId } });
      runs.set(run.runId, clone({ ...run, steps: [] }));
      return clone(runs.get(run.runId));
    },

    async getRun(runId, uid) {
      return clone(requireOwned(runId, uid));
    },

    async updateRun(runId, uid, patch) {
      const run = requireOwned(runId, uid);
      Object.assign(run, clone(patch));
      return clone(run);
    },

    async appendStep(runId, uid, step) {
      const run = requireOwned(runId, uid);
      const idx = run.steps.findIndex(s => s.stepId === step.stepId);
      if (idx === -1) run.steps.push(clone(step));
      else run.steps[idx] = clone({ ...run.steps[idx], ...step });
      return clone(step);
    },

    async listRuns(uid, limit = 20) {
      return Array.from(runs.values())
        .filter(r => r.userId === uid)
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
        .slice(0, limit)
        .map(r => clone({ ...r, steps: undefined, stepCount: r.steps.length }));
    },

    // Test-only introspection helper; not part of the port contract.
    _all() { return Array.from(runs.values()).map(clone); }
  };
}

module.exports = { createMemoryRunStore };
