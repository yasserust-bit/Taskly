'use strict';

/**
 * module-paths.test.js — Guards the lazy `require()` calls in the Agent Core.
 *
 * Several production-only modules are required lazily (so tests never touch
 * Firebase). A wrong relative path there is invisible to unit tests and only
 * fails when a real request arrives — which is exactly how `../ai` and
 * `../firebase-admin` shipped broken. This test resolves every relative require
 * in src/agent without executing it.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const AGENT_DIR = path.join(ROOT, 'src', 'agent');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function relativeRequires(source) {
  const found = [];
  const re = /require\(\s*['"](\.[^'"]+)['"]\s*\)/g;
  let match;
  while ((match = re.exec(source)) !== null) found.push(match[1]);
  return found;
}

test('every relative require inside src/agent resolves', () => {
  const files = walk(AGENT_DIR);
  assert.ok(files.length >= 15, `expected the agent modules to be found, got ${files.length}`);

  const missing = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const request of relativeRequires(source)) {
      try {
        require.resolve(path.resolve(path.dirname(file), request));
      } catch (_) {
        missing.push(`${path.relative(ROOT, file)} -> ${request}`);
      }
    }
  }

  assert.deepEqual(missing, [], `unresolvable requires:\n${missing.join('\n')}`);
});

test('the production entry point can build its dependency graph', () => {
  // Resolving (not executing) each production-only dependency proves the wiring
  // paths are correct without initializing Firebase or calling a provider.
  const indexSource = fs.readFileSync(path.join(AGENT_DIR, 'index.js'), 'utf8');
  assert.ok(indexSource.includes("require('../../ai')"), 'the planner provider module must resolve to the project root ai.js');
  assert.ok(!indexSource.includes("require('../ai')"));
  assert.ok(!indexSource.includes("require('../firebase-admin')"));
  assert.ok(require.resolve(path.join(ROOT, 'ai.js')));
  assert.ok(require.resolve(path.join(ROOT, 'firebase-admin.js')));
});
