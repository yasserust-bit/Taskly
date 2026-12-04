'use strict';

/**
 * verifier.js — Independent verification layer.
 *
 * A step is only "succeeded" when both hold:
 *   1. the tool output satisfies the tool's declared outputSchema;
 *   2. the tool's own `verify()` re-reads the backend and agrees with the output.
 *
 * The model's `expectedResult` is never evidence. If a tool has no verifier the
 * step is reported as unverified rather than verified, and the run records
 * exactly what was and was not cross-checked.
 */

const { validateSchema } = require('./schema');

/**
 * @param {{tool: object, args: object, output: any, ctx: object}} input
 * @returns {Promise<{verified: boolean, structuralValid: boolean, checks: Array<object>, error?: string}>}
 */
async function verifyStep({ tool, args, output, ctx }) {
  const shape = validateSchema(tool.outputSchema, output);
  const checks = [{
    name: 'output_schema',
    ok: shape.valid,
    ...(shape.valid ? {} : { errors: shape.errors })
  }];

  if (!shape.valid) {
    return { verified: false, structuralValid: false, checks };
  }

  if (typeof tool.verify !== 'function') {
    checks.push({ name: 'backend_cross_check', ok: false, detail: 'no verifier declared for this tool' });
    return { verified: false, structuralValid: true, checks };
  }

  let result;
  try {
    result = await tool.verify(args, output, ctx);
  } catch (err) {
    checks.push({ name: 'backend_cross_check', ok: false, detail: `verification read failed: ${err && err.message ? err.message : 'unknown error'}` });
    return { verified: false, structuralValid: true, checks, error: 'verification_read_failed' };
  }

  const extra = Array.isArray(result?.checks) ? result.checks : [];
  checks.push(...extra.map(c => ({
    name: String(c.name || 'check'),
    ok: c.ok === true,
    ...(c.expected !== undefined ? { expected: c.expected } : {}),
    ...(c.actual !== undefined ? { actual: c.actual } : {}),
    ...(c.detail ? { detail: String(c.detail).slice(0, 300) } : {})
  })));

  const verified = result?.verified === true && checks.every(c => c.ok === true);
  return { verified, structuralValid: true, checks };
}

module.exports = { verifyStep };
