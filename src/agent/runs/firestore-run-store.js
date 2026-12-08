'use strict';

/**
 * runs/firestore-run-store.js — Durable AgentRunStore.
 *
 * Data model
 * ──────────
 * agentRuns/{runId}
 *   runId, userId, status, request, plan, planHash, provider,
 *   createdAtMs, createdAt, completedAtMs, completedAt,
 *   stepCount, errorCount, verificationFailures, usage
 *
 * agentRuns/{runId}/steps/{stepId}
 *   stepId, index, toolId, scope, status, arguments, explanation,
 *   expectedResult, dependencies, startedAtMs, finishedAtMs, durationMs,
 *   output, outputSummary, error {code, message}, verification {verified, checks},
 *   attempts
 *
 * Security:
 *   - every read/write asserts doc.userId === authenticated uid; a mismatch is
 *     reported as AGENT_NOT_FOUND (never as "forbidden") so runs cannot be
 *     enumerated across accounts
 *   - tool arguments and outputs are stored redacted; no tokens, no secrets and
 *     no raw ID tokens are ever written (see redact() below)
 *   - steps live in a subcollection, so a future rule can restrict the whole
 *     subtree to the owning run document
 */

const { AgentError } = require('../errors');

const RUNS = 'agentRuns';
const STEPS = 'steps';

const SENSITIVE_KEY = /(token|secret|password|authorization|api_?key|credential|private_?key|cookie)/i;

/** Deep-redacts anything that looks like a credential before persisting a trace. */
function redact(value, depth = 0) {
  if (depth > 6) return '[depth-limit]';
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string' && value.length > 2000) return `${value.slice(0, 2000)}…`;
    return value;
  }
  if (Array.isArray(value)) return value.slice(0, 200).map(v => redact(v, depth + 1));
  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEY.test(key)) out[key] = '[redacted]';
    else out[key] = redact(val, depth + 1);
  }
  return out;
}

function createFirestoreRunStore(getDb) {
  const db = () => {
    const handle = getDb ? getDb() : null;
    if (!handle) throw new AgentError('AGENT_INTERNAL', 'Firestore is not initialized');
    return handle;
  };

  const runRef = runId => db().collection(RUNS).doc(String(runId));

  async function ownedRun(runId, uid) {
    const snap = await runRef(runId).get();
    if (!snap.exists || snap.data().userId !== uid) throw new AgentError('AGENT_NOT_FOUND', 'التنفيذ غير موجود.');
    return snap;
  }

  return {
    async createRun(run) {
      const ref = runRef(run.runId);
      const doc = {
        ...redact(run),
        userId: run.userId,
        steps: undefined
      };
      try {
        await ref.create(doc);
      } catch (err) {
        if (err && (err.code === 6 || err.code === 'already-exists')) {
          throw new AgentError('AGENT_DUPLICATE_RUN', 'هذا التنفيذ موجود بالفعل.', { details: { runId: run.runId } });
        }
        throw err;
      }
      const snap = await ref.get();
      return { runId: snap.id, ...snap.data(), steps: [] };
    },

    async getRun(runId, uid) {
      const snap = await ownedRun(runId, uid);
      const stepsSnap = await runRef(runId).collection(STEPS).orderBy('index', 'asc').get();
      return {
        runId: snap.id,
        ...snap.data(),
        steps: stepsSnap.docs.map(d => ({ stepId: d.id, ...d.data() }))
      };
    },

    async updateRun(runId, uid, patch) {
      await ownedRun(runId, uid);
      await runRef(runId).set(redact(patch), { merge: true });
      const snap = await runRef(runId).get();
      const stepsSnap = await runRef(runId).collection(STEPS).orderBy('index', 'asc').get();
      return { runId: snap.id, ...snap.data(), steps: stepsSnap.docs.map(d => ({ stepId: d.id, ...d.data() })) };
    },

    async appendStep(runId, uid, step) {
      await ownedRun(runId, uid);
      const ref = runRef(runId).collection(STEPS).doc(String(step.stepId));
      await ref.set(redact({ ...step, userId: uid }), { merge: true });
      return { ...step };
    },

    async listRuns(uid, limit = 20) {
      // Filter on userId only and sort in memory: this query must not depend on a
      // composite index being deployed before the feature works.
      const cap = Math.min(50, Math.max(1, limit));
      const snap = await db().collection(RUNS).where('userId', '==', uid).limit(50).get();
      return snap.docs
        .slice()
        .sort((a, b) => (b.data().createdAtMs || 0) - (a.data().createdAtMs || 0))
        .slice(0, cap)
        .map(d => {
        const data = d.data();
        return {
          runId: d.id,
          status: data.status,
          request: data.request,
          planHash: data.planHash,
          createdAtMs: data.createdAtMs,
          completedAtMs: data.completedAtMs || null,
          stepCount: data.stepCount || 0,
          errorCount: data.errorCount || 0,
          verificationFailures: data.verificationFailures || 0
        };
      });
    }
  };
}

module.exports = { createFirestoreRunStore, redact };
