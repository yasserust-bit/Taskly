'use strict';

/**
 * run-emulator-tests.js — Reproducible Firestore emulator entry point.
 *
 * Order of operations:
 *   1. preflight: Java (the emulator is a JVM process) and the Firebase CLI
 *   2. start the emulator via `firebase emulators:exec`, which sets
 *      FIRESTORE_EMULATOR_HOST for the child command
 *   3. run `node --test tests/emulator/*.test.js` inside it
 *   4. propagate the real exit status
 *
 * A missing preflight requirement is reported as a blocker with a non-zero exit
 * code. It is never reported as a passing or skipped test run.
 */

const { spawnSync, spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PROJECT = process.env.EMULATOR_PROJECT || 'demo-taskly-e2e';

function hasJava() {
  const probe = spawnSync('java', ['-version'], { stdio: 'ignore', shell: process.platform === 'win32' });
  return probe.status === 0;
}

function firebaseBin() {
  return process.platform === 'win32'
    ? path.join(ROOT, 'node_modules', '.bin', 'firebase.cmd')
    : path.join(ROOT, 'node_modules', '.bin', 'firebase');
}

function main() {
  if (!hasJava()) {
    console.error('');
    console.error('EMULATOR_BLOCKED: the Firestore emulator is a Java process and `java` is not on PATH.');
    console.error('  Observed: `java -version` could not be spawned.');
    console.error('  Fix: install a JDK 11+ (e.g. Microsoft OpenJDK or Temurin), reopen the shell, rerun.');
    console.error('  Nothing was run and no test result is claimed.');
    console.error('');
    process.exit(2);
  }

  const firebase = firebaseBin();
  const fs = require('node:fs');
  if (!fs.existsSync(firebase)) {
    console.error('EMULATOR_BLOCKED: firebase-tools is not installed. Run `npm install` first.');
    process.exit(2);
  }

  const inner = 'node --test tests/emulator/*.test.js';
  console.log(`[emulator] project=${PROJECT}`);
  console.log(`[emulator] firebase emulators:exec --only firestore --project ${PROJECT} "${inner}"`);

  const child = spawn(firebase, ['emulators:exec', '--only', 'firestore', '--project', PROJECT, inner], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, GCLOUD_PROJECT: PROJECT }
  });
  child.on('exit', code => process.exit(code === null ? 1 : code));
}

main();
