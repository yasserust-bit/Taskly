'use strict';

/**
 * errors.js — Agent Core error taxonomy.
 *
 * Every failure raised by the agent pipeline uses one of these codes so the HTTP
 * layer can map it to a status without pattern-matching on messages, and so tests
 * can assert on stable codes rather than prose.
 */

const STATUS_BY_CODE = {
  AGENT_INVALID_REQUEST: 400,
  AGENT_PLAN_INVALID: 422,
  AGENT_UNKNOWN_TOOL: 422,
  AGENT_INVALID_ARGUMENTS: 422,
  AGENT_STEP_LIMIT: 422,
  AGENT_DEPENDENCY_INVALID: 422,
  AGENT_WRITE_DISABLED: 403,
  AGENT_FORBIDDEN: 403,
  AGENT_NOT_FOUND: 404,
  AGENT_DUPLICATE_RUN: 409,
  AGENT_TIMEOUT: 504,
  AGENT_PROVIDER_FAILURE: 502,
  AGENT_VERIFICATION_FAILED: 502,
  AGENT_CANCELLED: 499,
  AGENT_APPROVAL_INVALID: 403,
  AGENT_APPROVAL_EXPIRED: 410,
  AGENT_APPROVAL_USED: 409,
  AGENT_APPROVAL_NOT_CONFIGURED: 503,
  AGENT_INTERNAL: 500
};

class AgentError extends Error {
  /**
   * @param {string} code stable AGENT_* code
   * @param {string} message short, user-safe description
   * @param {{details?: any, cause?: Error}} [opts]
   */
  constructor(code, message, opts = {}) {
    super(message);
    this.name = 'AgentError';
    this.code = code;
    this.status = STATUS_BY_CODE[code] || 500;
    this.details = opts.details || null;
    if (opts.cause) this.cause = opts.cause;
  }

  toJSON() {
    return { code: this.code, message: this.message, details: this.details };
  }
}

function isAgentError(err) {
  return Boolean(err && err.name === 'AgentError' && typeof err.code === 'string');
}

function statusFor(err, fallback = 500) {
  return isAgentError(err) ? err.status : fallback;
}

module.exports = { AgentError, isAgentError, statusFor, STATUS_BY_CODE };
