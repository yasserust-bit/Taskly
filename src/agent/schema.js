'use strict';

/**
 * schema.js — Minimal JSON-Schema (draft subset) validator.
 *
 * Deliberately dependency-free: the agent core validates every model-produced
 * tool argument and every tool output against these schemas, so the validator
 * must be small, predictable and free of coercion.
 *
 * Supported keywords:
 *   type (string | string[]), enum, const,
 *   properties, required, additionalProperties (false | schema), minProperties, maxProperties,
 *   items, minItems, maxItems, uniqueItems,
 *   minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf,
 *   minLength, maxLength, pattern, format (date, date-time, uuid)
 */

const FORMATS = {
  date: /^\d{4}-\d{2}-\d{2}$/,
  'date-time': /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
};

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function matchesType(expected, value) {
  const actual = typeOf(value);
  if (expected === 'number') return actual === 'number' || actual === 'integer';
  if (expected === 'integer') return actual === 'integer';
  return actual === expected;
}

function pushError(errors, path, message) {
  errors.push({ path, message });
}

function walk(schema, value, path, errors) {
  if (!schema || typeof schema !== 'object') return;

  if (schema.const !== undefined && value !== schema.const) {
    pushError(errors, path, `must equal ${JSON.stringify(schema.const)}`);
    return;
  }

  if (schema.enum) {
    if (!schema.enum.includes(value)) {
      pushError(errors, path, `must be one of ${schema.enum.map(v => JSON.stringify(v)).join(', ')}`);
    }
  }

  if (schema.type) {
    const expected = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!expected.some(t => matchesType(t, value))) {
      pushError(errors, path, `must be of type ${expected.join(' | ')} (received ${typeOf(value)})`);
    }
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) pushError(errors, path, `must be >= ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) pushError(errors, path, `must be <= ${schema.maximum}`);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) pushError(errors, path, `must be > ${schema.exclusiveMinimum}`);
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) pushError(errors, path, `must be < ${schema.exclusiveMaximum}`);
    if (schema.multipleOf !== undefined && Number.isFinite(schema.multipleOf) && schema.multipleOf > 0) {
      const ratio = value / schema.multipleOf;
      if (Math.abs(ratio - Math.round(ratio)) > 1e-9) pushError(errors, path, `must be a multiple of ${schema.multipleOf}`);
    }
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) pushError(errors, path, `must be at least ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) pushError(errors, path, `must be at most ${schema.maxLength} characters`);
    if (schema.pattern) {
      let re = null;
      try { re = new RegExp(schema.pattern); } catch (_) { /* invalid pattern is a registry bug, ignore at runtime */ }
      if (re && !re.test(value)) pushError(errors, path, `must match pattern ${schema.pattern}`);
    }
    if (schema.format && FORMATS[schema.format] && !FORMATS[schema.format].test(value)) {
      pushError(errors, path, `must be a valid ${schema.format}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) pushError(errors, path, `must contain at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) pushError(errors, path, `must contain at most ${schema.maxItems} items`);
    if (schema.uniqueItems === true) {
      const seen = new Set(value.map(v => JSON.stringify(v)));
      if (seen.size !== value.length) pushError(errors, path, 'must not contain duplicate items');
    }
    if (schema.items) value.forEach((item, i) => walk(schema.items, item, `${path}[${i}]`, errors));
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const props = schema.properties || {};
    const keys = Object.keys(value);
    if (schema.minProperties !== undefined && keys.length < schema.minProperties) pushError(errors, path, `must have at least ${schema.minProperties} properties`);
    if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) pushError(errors, path, `must have at most ${schema.maxProperties} properties`);

    for (const key of schema.required || []) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) pushError(errors, `${path}.${key}`, 'is required');
    }
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(props, key)) {
        walk(props[key], value[key], `${path}.${key}`, errors);
      } else if (schema.additionalProperties === false) {
        pushError(errors, `${path}.${key}`, 'is not an allowed property');
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        walk(schema.additionalProperties, value[key], `${path}.${key}`, errors);
      }
    }
  }
}

/**
 * @returns {{valid: boolean, errors: Array<{path: string, message: string}>}}
 */
function validateSchema(schema, value) {
  const errors = [];
  walk(schema, value, '$', errors);
  return { valid: errors.length === 0, errors };
}

module.exports = { validateSchema, typeOf };
