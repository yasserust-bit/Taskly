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
const { buildWriteTools } = require('./tools/write-tools');
const { createPlanner, planFingerprint } = require('./planner');
const { executePlan, STEP_STATUS, RUN_STATUS } = require('./executor');
const { verifyStep } = require('./verifier');
const { createApprovalService, createMemoryApprovalStore } = require('./approvals');
const { createMemoryRunStore } = require('./runs/memory-run-store');
const { createFirestoreRunStore } = require('./runs/firestore-run-store');
const { createFirestoreApprovalStore } = require('./runs/firestore-approval-store');
// exported below for durable (emulator / real Firestore) approval tests
const { createAgentService } = require('./service');
const { createVoiceSessionManager } = require('./voice');
const { createIntegrationManager } = require('./integrations');
const { createConversationStore } = require('./conversations');
const { createMemoryStore } = require('./memory');
const { createUsageStore, evaluateQuota, limitsFromEnv, normalizeUsage, usageEntryFromRun } = require('./usage');
const { buildContext, selectRelevantMemories, isSensitiveContent } = require('./context');

// Required lazily so importing the agent (e.g. in tests) never initializes Firebase.
const createFirestoreDataSource = () => require('./data/firestore-data-source').createFirestoreDataSource();

let _service = null;

/** Production wiring: Firestore data layer + ai.callLLM as the planner provider. */
function createDefaultAgentService() {
  const ai = require('../../ai');
  const dataSource = createFirestoreDataSource();
  const writeExecutionEnabled = process.env.AGENT_WRITE_TOOLS_ENABLED === 'true' && Boolean(process.env.AGENT_APPROVAL_SECRET && process.env.AGENT_APPROVAL_SECRET.trim().length >= 32);
  const tools = [...buildReadOnlyTools({ dataSource }), ...buildWriteTools({ dataSource })];
  const registry = createRegistry(tools, { writeExecutionEnabled });
  const runStore = createFirestoreRunStore(() => require('../../firebase-admin').db);
  const approvalStore = createFirestoreApprovalStore(() => require('../../firebase-admin').db);
  const approvals = (process.env.AGENT_APPROVAL_SECRET && process.env.AGENT_APPROVAL_SECRET.trim().length >= 32)
    ? createApprovalService({ store: approvalStore, secret: process.env.AGENT_APPROVAL_SECRET, ttlMs: Number(process.env.AGENT_APPROVAL_TTL_MS) || 300000 })
    : null;

  const llm = async ({ system, user }) => {
    const res = await ai.callLLM(system, [{ role: 'user', content: String(user) }], true);
    if (!res || typeof res.text !== 'string' || !res.text.trim()) {
      throw new Error('no AI provider configured');
    }
    // Pass the provider's own token report through (or nothing) so usage
    // accounting never has to guess a number.
    return { text: res.text, provider: res.provider, usage: res.usage || null };
  };

  const planner = createPlanner({
    registry,
    llm,
    maxSteps: Number(process.env.AGENT_MAX_STEPS) || 6
  });

  const svc = createAgentService({ registry, planner, runStore, approvals, dataSource });
  const getDb = () => require('../../firebase-admin').db;
  svc.voice = createVoiceSessionManager();
  svc.integrations = createIntegrationManager();
  svc.conversations = createConversationStore(getDb);
  svc.memories = createMemoryStore(getDb);
  svc.providerConfig = require('./provider-config');
  return svc;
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
  createFirestoreApprovalStore,
  createFirestoreDataSource,
  createConversationStore,
  createMemoryStore,
  createUsageStore,
  createIntegrationManager,
  evaluateQuota,
  limitsFromEnv,
  normalizeUsage,
  usageEntryFromRun,
  buildContext,
  selectRelevantMemories,
  isSensitiveContent,
  buildReadOnlyTools,
  buildWriteTools,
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
