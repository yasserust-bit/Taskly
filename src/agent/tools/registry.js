'use strict';

/**
 * registry.js — The single gate every agent tool call passes through.
 *
 * A tool definition is the whole contract: identity, schemas, permissions,
 * scope, approval requirement, timeout and failure policy. Nothing executes
 * unless the registry has accepted both the definition (at boot) and the call
 * (at run time).
 *
 * Invariants enforced at registration:
 *   - ids are snake_case and unique
 *   - scope is exactly "read" or "write"
 *   - write tools MUST declare requiresApproval: true
 *   - read tools MUST NOT declare requiresApproval: true
 *   - permissions is a non-empty array from the known permission vocabulary
 *   - inputSchema/outputSchema are objects with additionalProperties: false
 *   - timeoutMs is bounded
 *
 * Invariants enforced at call time:
 *   - the tool must exist
 *   - write tools are rejected while write execution is disabled (Phase 3A)
 *   - arguments must validate against inputSchema
 *   - model-supplied identity arguments (uid/userId/email/...) are rejected
 *     outright: the UID comes only from the trusted request context
 */

const { AgentError } = require('../errors');
const { validateSchema } = require('../schema');
const { findIdentityArg } = require('../util');

const PERMISSIONS = new Set([
  'read:profile',
  'read:tasks',
  'read:subjects',
  'read:exams',
  'read:schedule',
  'read:statistics',
  'write:tasks',
  'write:subjects',
  'write:exams',
  'write:schedule',
  'integration:read',
  'integration:write'
]);

const MAX_TIMEOUT_MS = 60_000;
const MIN_TIMEOUT_MS = 100;
const MAX_TOOL_ID_LENGTH = 48;

function assertDefinition(def) {
  if (!def || typeof def !== 'object') throw new AgentError('AGENT_INTERNAL', 'tool definition must be an object');
  const { id, name, description, inputSchema, outputSchema, permissions, scope, requiresApproval, handler, timeoutMs } = def;

  if (!id || typeof id !== 'string' || !/^[a-z][a-z0-9_]{2,47}$/.test(id) || id.length > MAX_TOOL_ID_LENGTH) {
    throw new AgentError('AGENT_INTERNAL', `tool id is invalid: ${String(id)}`);
  }
  if (!name || typeof name !== 'string') throw new AgentError('AGENT_INTERNAL', `tool ${id}: name is required`);
  if (!description || typeof description !== 'string' || description.length < 10) {
    throw new AgentError('AGENT_INTERNAL', `tool ${id}: description must be at least 10 characters`);
  }
  if (scope !== 'read' && scope !== 'write') throw new AgentError('AGENT_INTERNAL', `tool ${id}: scope must be "read" or "write"`);
  if (!Array.isArray(permissions) || permissions.length === 0) {
    throw new AgentError('AGENT_INTERNAL', `tool ${id}: permissions must be a non-empty array`);
  }
  for (const p of permissions) {
    if (!PERMISSIONS.has(p)) throw new AgentError('AGENT_INTERNAL', `tool ${id}: unknown permission "${p}"`);
  }
  if (scope === 'write' && requiresApproval !== true) {
    throw new AgentError('AGENT_INTERNAL', `tool ${id}: write tools must require approval`);
  }
  if (scope === 'read' && requiresApproval === true) {
    throw new AgentError('AGENT_INTERNAL', `tool ${id}: read-only tools must not require approval`);
  }
  if (typeof requiresApproval !== 'boolean') throw new AgentError('AGENT_INTERNAL', `tool ${id}: requiresApproval must be boolean`);
  if (typeof handler !== 'function') throw new AgentError('AGENT_INTERNAL', `tool ${id}: handler must be a function`);
  if (!inputSchema || typeof inputSchema !== 'object' || Array.isArray(inputSchema)) {
    throw new AgentError('AGENT_INTERNAL', `tool ${id}: inputSchema must be an object schema`);
  }
  if (!outputSchema || typeof outputSchema !== 'object' || Array.isArray(outputSchema)) {
    throw new AgentError('AGENT_INTERNAL', `tool ${id}: outputSchema must be an object schema`);
  }
  const ms = Number(timeoutMs);
  if (!Number.isInteger(ms) || ms < MIN_TIMEOUT_MS || ms > MAX_TIMEOUT_MS) {
    throw new AgentError('AGENT_INTERNAL', `tool ${id}: timeoutMs must be an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`);
  }
  // Fail closed on identity injection: an argument literally named userId can
  // never be part of a tool contract.
  const leaked = findIdentityArg(inputSchema.properties || {});
  if (leaked.length) {
    throw new AgentError('AGENT_INTERNAL', `tool ${id}: inputSchema must not accept identity fields (${leaked.join(', ')})`);
  }
}

class ToolRegistry {
  constructor({ writeExecutionEnabled = false } = {}) {
    this._tools = new Map();
    this._writeExecutionEnabled = Boolean(writeExecutionEnabled);
  }

  get writeExecutionEnabled() { return this._writeExecutionEnabled; }

  register(def) {
    assertDefinition(def);
    if (this._tools.has(def.id)) throw new AgentError('AGENT_INTERNAL', `tool "${def.id}" is already registered`);
    const tool = Object.freeze({
      id: def.id,
      name: def.name,
      description: def.description,
      inputSchema: def.inputSchema,
      outputSchema: def.outputSchema,
      permissions: Object.freeze([...def.permissions]),
      scope: def.scope,
      requiresApproval: def.requiresApproval,
      handler: def.handler,
      timeoutMs: Number(def.timeoutMs),
      // Failure policy is part of the contract, not an executor detail.
      errorHandling: Object.freeze({
        mode: 'isolate',
        retryable: false,
        maxRetries: 0,
        publicMessage: 'تعذر تنفيذ هذه الخطوة.',
        ...(def.errorHandling || {})
      }),
      // Optional independent backend comparison used by the verifier.
      verify: typeof def.verify === 'function' ? def.verify : null
    });
    this._tools.set(tool.id, tool);
    return tool;
  }

  has(id) { return this._tools.has(String(id)); }

  get(id) {
    const tool = this._tools.get(String(id));
    if (!tool) throw new AgentError('AGENT_UNKNOWN_TOOL', `الأداة "${String(id)}" غير مسجّلة.`, { details: { toolId: String(id) } });
    return tool;
  }

  /** Catalog shown to the planner. Never includes handlers. */
  list() {
    return Array.from(this._tools.values()).map(t => ({
      id: t.id,
      name: t.name,
      description: t.description,
      scope: t.scope,
      requiresApproval: t.requiresApproval,
      permissions: t.permissions,
      timeoutMs: t.timeoutMs,
      inputSchema: t.inputSchema
    }));
  }

  ids() { return Array.from(this._tools.keys()); }

  /**
   * Validate one tool call before execution.
   * @param {{toolId: string, args?: object, allowWrite?: boolean}} call
   */
  validateCall({ toolId, args = {}, allowWrite = false }) {
    const tool = this.get(toolId);

    if (tool.scope === 'write' && (!this._writeExecutionEnabled || !allowWrite)) {
      throw new AgentError('AGENT_WRITE_DISABLED', 'التنفيذ الكتابي معطّل في هذه المرحلة. الأدوات القرائية فقط تعمل.', {
        details: { toolId: tool.id }
      });
    }

    if (args === null || typeof args !== 'object' || Array.isArray(args)) {
      throw new AgentError('AGENT_INVALID_ARGUMENTS', 'معاملات الأداة يجب أن تكون كائن JSON.', { details: { toolId: tool.id } });
    }

    const injected = findIdentityArg(args);
    if (injected.length) {
      throw new AgentError('AGENT_INVALID_ARGUMENTS', 'لا يمكن تمرير هوية المستخدم كمعامل أداة؛ الهوية تأتي من جلسة السيرفر فقط.', {
        details: { toolId: tool.id, fields: injected }
      });
    }

    const { valid, errors } = validateSchema(tool.inputSchema, args);
    if (!valid) {
      throw new AgentError('AGENT_INVALID_ARGUMENTS', 'معاملات الأداة غير صالحة.', {
        details: { toolId: tool.id, errors }
      });
    }

    return { tool, args };
  }

  /** True when every permission needed by the tool is in the caller's grant set. */
  static permits(tool, grantedPermissions) {
    const granted = grantedPermissions instanceof Set ? grantedPermissions : new Set(grantedPermissions || []);
    return tool.permissions.every(p => granted.has(p));
  }
}

/**
 * Build a registry from a list of definitions.
 * @param {Array<object>} tools
 * @param {{writeExecutionEnabled?: boolean}} [opts]
 */
function createRegistry(tools = [], opts = {}) {
  const registry = new ToolRegistry(opts);
  for (const tool of tools) registry.register(tool);
  return registry;
}

module.exports = { ToolRegistry, createRegistry, PERMISSIONS, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS };
