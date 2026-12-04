'use strict';

const crypto = require('node:crypto');

/** Deterministic JSON (sorted keys) — the basis of every hash the agent stores. */
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex');
}

/** Hash of a canonical JSON value; used for plan and argument binding. */
function hashOf(value) {
  return sha256Hex(stableStringify(value));
}

function hmacHex(secret, input) {
  return crypto.createHmac('sha256', String(secret)).update(String(input)).digest('hex');
}

function safeEqualHex(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function nowIso(clock = Date) {
  return new Date(clock.now()).toISOString();
}

function isoFromMs(ms) {
  return new Date(ms).toISOString();
}

/**
 * Identity arguments must never be supplied by the model. Handlers receive the
 * authenticated UID from the server request context only.
 */
const IDENTITY_ARG_PATTERN = /^(uid|user_?id|firebase_?uid|owner_?id|account_?id|email|sub|claims)$/i;

function findIdentityArg(value, path = '$', found = []) {
  if (!value || typeof value !== 'object') return found;
  if (Array.isArray(value)) {
    value.forEach((item, i) => findIdentityArg(item, `${path}[${i}]`, found));
    return found;
  }
  for (const key of Object.keys(value)) {
    if (IDENTITY_ARG_PATTERN.test(key)) found.push(`${path}.${key}`);
    findIdentityArg(value[key], `${path}.${key}`, found);
  }
  return found;
}

/** Bounds every traversal so a hostile plan cannot hang validation. */
function deepFreeze(value, depth = 0) {
  if (depth > 6 || !value || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key], depth + 1);
  return value;
}

module.exports = {
  stableStringify,
  sha256Hex,
  hashOf,
  hmacHex,
  safeEqualHex,
  nowIso,
  isoFromMs,
  findIdentityArg,
  deepFreeze
};
