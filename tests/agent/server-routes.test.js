'use strict';

/**
 * server-routes.test.js — Static route integrity checks for server.js.
 *
 * This exists because a duplicated route registration is invisible to every
 * behavioural test that talks to the agent service directly: Express simply
 * serves the first handler and the second becomes dead code. Phase 3B.2 shipped
 * two `POST /api/agent/approvals` handlers, and the first of them (a Phase 3A
 * stub that always answered 403) silently shadowed the real Phase 3B handler.
 *
 * These checks read the source; they do not start the server and are not
 * integration tests.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE_PATH = path.join(__dirname, '..', '..', 'server.js');
const source = fs.readFileSync(SOURCE_PATH, 'utf8');

/** Collect `app.<method>('<path>'` registrations with their line numbers. */
function collectRoutes(text) {
  const routes = [];
  const re = /app\.(get|post|put|patch|delete|use)\(\s*(['"`])([^'"`]+)\2/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    routes.push({
      method: match[1].toUpperCase(),
      path: match[3],
      line: text.slice(0, match.index).split('\n').length
    });
  }
  return routes;
}

test('no route is registered twice (a duplicate shadows the real handler)', () => {
  const seen = new Map();
  const duplicates = [];
  for (const route of collectRoutes(source)) {
    if (route.method === 'USE') continue;
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) duplicates.push(`${key} (lines ${seen.get(key)} and ${route.line})`);
    else seen.set(key, route.line);
  }
  assert.deepEqual(duplicates, [], `duplicate route registrations: ${duplicates.join('; ')}`);
});

test('every /api/agent route requires a verified Firebase token', () => {
  const routes = collectRoutes(source).filter(r => r.method !== 'USE' && r.path.startsWith('/api/agent'));
  assert.ok(routes.length >= 15, `expected the agent API surface, found ${routes.length} routes`);

  const unprotected = [];
  for (const route of routes) {
    const lineStart = source.split('\n')[route.line - 1] || '';
    // Handlers are registered on the same statement as the route path; anything
    // that declares a handler must also declare requireAuth before it.
    if (!lineStart.includes('requireAuth')) unprotected.push(`${route.method} ${route.path} (line ${route.line})`);
  }
  assert.deepEqual(unprotected, [], `agent routes without requireAuth: ${unprotected.join('; ')}`);
});

test('no agent route reads a client-supplied uid/userId as identity', () => {
  const agentSection = source.slice(source.indexOf('/* ── Agent Core'));
  const offenders = [];
  const re = /(?:req\.body\??\.(?:uid|userId)|req\.query\??\.(?:uid|userId))/g;
  let match;
  while ((match = re.exec(agentSection)) !== null) {
    offenders.push(match[0]);
  }
  assert.deepEqual(offenders, [], `client identity used as uid: ${offenders.join(', ')}`);
});

test('the approval issuance route is not shadowed by a write-disabled stub', () => {
  const registrations = collectRoutes(source).filter(r => r.method === 'POST' && r.path === '/api/agent/approvals');
  assert.equal(registrations.length, 1, 'exactly one POST /api/agent/approvals registration');
  const body = source.slice(source.indexOf("app.post('/api/agent/approvals'"));
  const window = body.slice(0, 600);
  assert.match(window, /writeExecutionEnabled/, 'the single handler must gate on write execution itself');
});
