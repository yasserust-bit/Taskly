'use strict';

/**
 * src/agent/index.js — Public entry point for the Taskly Agent Core.
 *
 * Exports the building blocks (for tests and future phases) plus a lazily built
 * production service that uses the existing Firestore data layer and the existing
 * ai.callLLM provider abstraction. Nothing is required until getAgentService() is
 * called, so importing this module in a test has no Firebase side effects.
 */

const { AgentError, isAgentError, statusFor } = require('./errors');
const { createRegistry, ToolRegistry, PERMISSIONS } = require('./tools/registry');
const { buildReadOnlyTools } = require('./tools/read-tools');
const { createPlanner, planFingerprint } = require('./planner');
const { executePlan, STEP_STATUS, RUN_STATUS } = require('./executor');
const { verifyStep } = require('./verifier');
const { createApprovalService, createMemoryApprovalStore } = require('./approvals');
const { createMemoryRunStore } = require('./runs/memory-run-store');
const { createFirestoreRunStore } = require('./runs/firestore-run-store');
const { createAgentService } = require('./service');

// Required lazily so importing the agent (e.g. in tests) never initializes Firebase.
const createFirestoreDataSource = () => require('./data/firestore-data-source').createFirestoreDataSource();

let _service = null;

/** Production wiring: Firestore data layer + ai.callLLM as the planner provider. */
function createDefaultAgentService() {
  const ai = require('../ai');
  const dataSource = createFirestoreDataSource();
  const registry = createRegistry(buildReadOnlyTools({ dataSource }), { writeExecutionEnabled: false });
  const runStore = createFirestoreRunStore(() => require('../firebase-admin').db);

  const llm = async ({ system, user }) => {
    const res = await ai.callLLM(system, [{ role: 'user', content: String(user) }], true);
    if (!res || typeof res.text !== 'string' || !res.text.trim()) {
      throw new Error('no AI provider configured');
    }
    return { text: res.text, provider: res.provider };
  };

  const planner = createPlanner({
    registry,
    llm,
    maxSteps: Number(process.env.AGENT_MAX_STEPS) || 6
  });

  return createAgentService({ registry, planner, runStore, dataSource });
}

function getAgentService() {
  if (!_service) _service = createDefaultAgentService();
  return _service;
}

module.exports = {
  // Composition
  createAgentService,
  createRegistry,
  createPlanner,
  createApprovalService,
  createMemoryApprovalStore,
  createMemoryRunStore,
  createFirestoreRunStore,
  createFirestoreDataSource,
  buildReadOnlyTools,
  executePlan,
  verifyStep,
  planFingerprint,
  getAgentService,
  // Constants / types
  AgentError,
  isAgentError,
  statusFor,
  ToolRegistry,
  PERMISSIONS,
  STEP_STATUS,
  RUN_STATUS
};
