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
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const PROJECT = process.env.EMULATOR_PROJECT || 'demo-taskly-e2e';

function javaWorks() {
  const probe = spawnSync('java', ['-version'], { stdio: 'ignore', shell: process.platform === 'win32' });
  return probe.status === 0;
}

/**
 * Standard JDK install roots. A JDK installed while a shell is already running is
 * not on that shell's PATH (Windows only refreshes it for new processes), which
 * used to make the suite look blocked on a machine that had a working JDK.
 */
function jdkRoots() {
  const roots = [];
  if (process.env.JAVA_HOME) roots.push(process.env.JAVA_HOME);
  if (process.platform === 'win32') {
    const bases = [
      'C:\\Program Files\\Microsoft',
      'C:\\Program Files\\Eclipse Adoptium',
      'C:\\Program Files\\Java',
      'C:\\Program Files\\Amazon Corretto',
      'C:\\Program Files\\Zulu',
      'C:\\Program Files\\BellSoft'
    ];
    for (const base of bases) {
      let entries = [];
      try { entries = fs.readdirSync(base); } catch (_) { continue; }
      for (const name of entries) {
        if (!/jdk|jre/i.test(name)) continue;
        const full = path.join(base, name);
        try { if (!fs.statSync(full).isDirectory()) continue; } catch (_) { continue; }
        roots.push(full);
      }
    }
  } else {
    for (const base of ['/usr/lib/jvm', '/Library/Java/JavaVirtualMachines']) {
      let entries = [];
      try { entries = fs.readdirSync(base); } catch (_) { continue; }
      for (const name of entries) roots.push(path.join(base, name));
    }
  }
  // Prefer the highest version-looking directory name (jdk-21.0.13.103 before jdk-17).
  return roots.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

/** Put a discovered JDK on PATH for this process only. Returns the java path used. */
function ensureJava() {
  if (javaWorks()) return 'java (already on PATH)';
  for (const root of jdkRoots()) {
    const bin = path.join(root, 'bin');
    const exe = path.join(bin, process.platform === 'win32' ? 'java.exe' : 'java');
    if (!fs.existsSync(exe)) continue;
    const previous = process.env.PATH || '';
    process.env.PATH = `${bin}${path.delimiter}${previous}`;
    process.env.JAVA_HOME = root;
    if (javaWorks()) return exe;
    process.env.PATH = previous;
  }
  return null;
}

// Invoke the firebase-tools CLI entry point with Node instead of the .cmd shim.
// The shim requires `shell: true`, and a shell invocation mangles this project
// path because it contains a space ("D:\Anti 3loAia"), which made the runner
// fail before any test could start.
function firebaseScript() {
  return path.join(ROOT, 'node_modules', 'firebase-tools', 'lib', 'bin', 'firebase.js');
}

function main() {
  const java = ensureJava();
  if (!java) {
    console.error('');
    console.error('EMULATOR_BLOCKED: the Firestore emulator is a Java process and no JDK was found.');
    console.error('  Observed: `java -version` failed and no JDK exists in JAVA_HOME or the standard install roots.');
    console.error('  Fix: winget install --id Microsoft.OpenJDK.21 -e   (or any JDK 11+), then rerun.');
    console.error('  Nothing was run and no test result is claimed.');
    console.error('');
    process.exit(2);
  }
  console.log(`[emulator] java: ${java}`);

  const firebase = firebaseScript();
  if (!fs.existsSync(firebase)) {
    console.error('EMULATOR_BLOCKED: firebase-tools is not installed. Run `npm install` first.');
    process.exit(2);
  }

  // Explicit file paths, not a glob or a directory: emulators:exec runs this
  // string through the platform shell (cmd.exe does not expand globs) and Node
  // treats a directory argument as a module entry point.
  const testFiles = fs.readdirSync(path.join(ROOT, 'tests', 'emulator'))
    .filter(name => name.endsWith('.test.js'))
    .sort()
    .map(name => path.posix.join('tests', 'emulator', name));
  if (!testFiles.length) {
    console.error('EMULATOR_BLOCKED: no tests/emulator/*.test.js files found.');
    process.exit(2);
  }
  const inner = `node --test ${testFiles.join(' ')}`;
  console.log(`[emulator] project=${PROJECT}`);
  console.log(`[emulator] firebase emulators:exec --only firestore --project ${PROJECT} "${inner}"`);

  const child = spawn(process.execPath, [firebase, 'emulators:exec', '--only', 'firestore', '--project', PROJECT, inner], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: false,
    env: { ...process.env, GCLOUD_PROJECT: PROJECT }
  });
  child.on('exit', code => process.exit(code === null ? 1 : code));
}

main();
