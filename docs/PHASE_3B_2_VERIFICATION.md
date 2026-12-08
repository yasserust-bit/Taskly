# Taskly — Phase 3B.2: Integration & End-to-End Verification

Branch: `feature/taskly-full-agent`
Base commit for this phase: `55b637e`
Date: 2026-12-08
Environment: Windows 10 (Git Bash), Node v24.22.3, npm 12.2.3, Firebase CLI 15.38.1 (installed as a dev dependency during this phase), **no Java on PATH**.

This document separates three kinds of evidence and never mixes them:

| Kind | Meaning here |
| --- | --- |
| **Mocked** | Injected `fetch` / in-memory stores / fake Firestore. Proves contracts and control flow only. |
| **Emulator** | A real Firestore server (the Firebase emulator). Proves rules, transactions, indexes. |
| **Live** | Real Google Cloud Firestore project, real Gemini provider, real Firebase Auth. |

## 1. What was executed, and what it proved

### 1.1 Unit / contract suites (mocked)

| Command | Result | Nature |
| --- | --- | --- |
| `npm test` | **91 / 91 pass** | Mocked |
| `npm run test:agent:phase3a` | **35 / 35 pass** | Mocked |
| `npm run test:agent:phase3b` | **54 / 54 pass** (was 53; +1 Composio contract test) | Mocked |
| `npm run test:emulator` | **exit 2 — BLOCKED** | Emulator harness, could not start |

The 91 include a new `tests/agent/module-paths.test.js` (2 tests) that resolves every relative `require()` inside `src/agent` without executing it. It exists because three production-only wiring paths were wrong and no unit test could see them.

### 1.2 Firestore emulator suite (written, NOT run)

Added:

- `tests/emulator/helpers.js` — uses the real Admin SDK reduced to the emulator via `FIRESTORE_EMULATOR_HOST`, plus the production data-source adapter.
- `tests/emulator/agent-core.emulator.test.js` — 9 tests: run persistence + step trace + uid scoping + duplicate-run rejection + redaction; concurrent single-use approval consumption; approval expiry / uid mismatch / plan tampering; conversations + messages + cascade delete; memory persistence and uid isolation; usage aggregation and quota; all eight write tools with post-write re-reads; cross-account write refusal; the full pause → approve → execute-once flow; verification failure never reported as success.
- `tests/emulator/rules.emulator.test.js` — 3 tests using `@firebase/rules-unit-testing` against the real `firestore.rules`: agent collections closed to browser clients, task ownership, and forged-owner creation.
- `scripts/run-emulator-tests.js` + `npm run test:emulator` — Java/Firebase preflight, then `firebase emulators:exec` around `node --test tests/emulator/*.test.js`, propagating the real exit status.

**Exact blocker (reproduced):**

```
EMULATOR_BLOCKED: the Firestore emulator is a Java process and `java` is not on PATH.
  Observed: `java -version` could not be spawned.
  Fix: install a JDK 11+ (e.g. Microsoft OpenJDK or Temurin), reopen the shell, rerun.
  Nothing was run and no test result is claimed.
```

Confirmed independently with the CLI itself:

```
$ npx firebase emulators:exec --only firestore --project demo-taskly "echo EMULATOR_OK"
Error: Could not spawn `java -version`. Please make sure Java is installed and on your system PATH.
```

No Java runtime exists on this machine (`JAVA_HOME` unset, no `java` on PATH, no JDK under `Program Files`), and no Docker. **The emulator tests must not be reported as passing; they were never executed.**

### 1.3 Live Firestore write-approval E2E (real project, isolated test data)

`npm run test:e2e:write-approval` runs `scripts/e2e/write-approval-e2e.js` against the real project `taskly-b0714` with throwaway uids (`e2e3b2_<stamp>_a` / `_b`), then deletes every document it created.

**Result: 14 / 14 pass.** Evidence written to `docs/evidence/phase3b2-write-approval.json`.

| Case | What the real Firestore read-back proved |
| --- | --- |
| `create_task` | run paused `awaiting_approval`; 0 tasks before approval; 1 after; `tasks/{id}` has `userId` = test uid and the requested title/due |
| `update_task` | title unchanged before approval, updated after; `userId` intact |
| `complete_task` | `done` stayed `false` before approval, `true` after |
| `create_goal` | `dailyGoals/{id}` exists with `userId` and text |
| `create_calendar_event` | `events/{id}` exists with `userId` and title |
| `delete_calendar_event` | event present before, absent after |
| `delete_task` | task present before, absent after |
| `add_study_session` | `focusSessions/{id}` exists with `minutes: 25` for the uid |
| `rejection_does_not_write` | rejected run writes nothing; its minted token is unusable afterwards |
| `expired_approval_is_refused` | `AGENT_APPROVAL_EXPIRED`; stored approval keeps `usedAtMs: null` |
| `replay_is_refused` | second approval use refused; exactly one document created |
| `tampered_plan_is_refused` | modified stored step arguments → `AGENT_APPROVAL_INVALID`; nothing written |
| `cross_user_access_is_refused` | other uid gets `AGENT_NOT_FOUND` for read, approval request and approval |
| `failed_verification_is_not_success` | step `verification_failed`, run never `completed` |

Cleanup was verified after the run: 0 leftover documents for `e2e3b2_*` across `tasks`, `events`, `dailyGoals`, `focusSessions`, `agentRuns`, `agentApprovals`, `agentUsage`, `agentConversations`, `agentMemories`, `users`.

### 1.4 Live provider (Gemini) and Firebase Auth

- A real isolated Firebase Auth user was created with the Admin SDK, signed in **through the app's own login form** in the browser, and deleted afterwards.
- The agent ran a **real** plan through Gemini (`gemini-3.5-flash-lite`) and a real read-only tool call, ending `completed` with `s1: succeeded`.
- Gemini capacity/credit state during the session: `gemini-3.8-flash` returned "experiencing high demand"; `gemini-3.5-flash-lite` answered (≈10 s). OpenAI and Anthropic rejected requests: **no credits**.

## 2. Bugs found and fixed (all by this phase's testing)

1. **`src/agent/data/firestore-data-source.js` required `../../firestore`** → `src/firestore`, which does not exist. The production data path could never load. Fixed to `../../../firestore`.
2. **`src/agent/index.js` required `../ai` and `../firebase-admin`** → likewise nonexistent. `createDefaultAgentService()` threw on the first real request (`Cannot find module '../ai'`). Fixed to `../../`.
3. **`server.js` required `./src/firebase-admin`** (twice, voice session + usage) → `/api/agent/usage` returned 500. Fixed to `./firebase-admin`.
4. **`ai.callLLM` was never exported** from `ai.js`, so the planner provider wrapper always threw `ai.callLLM is not a function`. Exported.
5. **`ai.js` called the retired `gemini-2.5-flash`.** Verified against Google's docs: retired from the Developer API (requests rerouted from 2026-12-01). Model is now `process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'`.
6. **`add_study_session` had a fake verification** (`{ verified: true }` unconditionally). It now re-reads `focusSessions` and checks the stored id and minutes; `firestore.addManualSession` returns the created document.
7. **A rejected step could still be executed** with its previously minted token. `service.approveApproval` now refuses `rejected` steps (`AGENT_APPROVAL_INVALID`) and already-succeeded steps (`AGENT_APPROVAL_USED`).
8. **Agent list queries required undeployed composite indexes** (`userId` + time ordering), so `/api/agent/usage` and `/api/agent/conversations` returned 500 on the live project. Those four queries now use a single-field filter with a bounded fetch and in-memory ordering, so they work without a deploy.
9. **Frontend: the Agent launcher was covered by the sidebar/bottom nav** (`elementFromPoint` on its centre returned a nav button), so a user could not open the chat. It is now anchored bottom-right with a media query that lifts it above the mobile nav, and its own z-index.
10. **Frontend: the panel toggle compared against `'none'` inline state** and could open into a hidden state; the launcher now toggles on `'flex'`.
11. **Frontend: no loading state, and a rejected run rendered as `الحالة: rejected` with no reason.** A pending bubble is shown during the request and `run.error.message` is displayed.

## 3. Frontend flows actually exercised

Session: test user created via Admin SDK, signed in by typing the email/password into the real login form.

| Flow | Executed | Result |
| --- | --- | --- |
| Login (email + password form) | Yes | Dashboard rendered with the user's display name |
| Session persistence across reload | Yes | Still signed in |
| Agent panel open/close | Yes (DOM `click` on the launcher after real mouse clicks proved undeliverable by the preview bridge) | Panel opens/closes |
| Send request → plan → read-only tool | Yes | `completed`, step `s1` `succeeded` with tool output rendered |
| Loading state | Yes | "⏳ جاري التخطيط والتنفيذ…" then replaced |
| Error state | Yes | Provider failure renders the run's Arabic error message |
| Approval dialog (approve/reject) | **No** | Writes are disabled: `POST /api/agent/approvals` → `403 AGENT_WRITE_DISABLED` |
| Run status updates | Yes | `completed` / `rejected` rendered |
| Conversation history UI | **No** | API exists and works (200/201), but the panel has no history UI |
| Usage display | **No** | `/api/agent/usage` returns 200 + quota, the panel does not show it |
| Unauthenticated access | Yes | 401 for agent endpoints without a token |
| Responsive layout | Partly | Exercised at 441×629 (narrow); the panel opens above the bottom nav |
| Capabilities | Yes | `writeExecutionEnabled: false`, `approvalsEnabled: false`, 13 tools |

The preview bridge's synthetic mouse clicks were not delivered to the floating launcher even though `elementFromPoint` showed it topmost (`click` listener count stayed 0); the panel was therefore driven with dispatched DOM events. Network calls, rendering and server behaviour were real. **Not verified:** a genuine OS-level mouse click on that button.

## 4. Security review findings

| Area | Finding |
| --- | --- |
| Firebase auth / uid propagation | `requireAuth` derives `req.uid` only from a verified ID token; no route accepts a client uid. Verified 401 without a token. |
| Firestore rules | Every agent collection is `allow read, write: if false`, plus a default-deny fallback. Rules tests are written but unrun (blocked). |
| Approval binding | HMAC over `{userId, runId, planHash, stepId, toolId, argsHash, expiry, nonce}`; store consumption is a Firestore transaction (emulator test written; the live test showed exactly one winner). |
| Rejection / replay | Fixed this phase (bug 7). Live-proven. |
| Cross-user access | Live-proven: `AGENT_NOT_FOUND` for run, approval request and approval from another uid; write tools re-check ownership before update/delete. |
| Composio ownership | Connections are queried by `user_ids=<uid>`, filtered again locally, and revoke re-checks `userId`. Live not verified. |
| API rate limits | `requireAuth` + `rateLimitAi` on run/plan/approve endpoints; global limiter from `API_RATE_MAX`. |
| Usage quotas | Stored-record aggregation only; missing provider numbers are surfaced as `unavailableRecords`, never counted as zero. |
| Secret handling | No secret in client code; keys read server-side only. Redaction of `token|secret|password|authorization|api_key|credential` before persisting run/step documents. `git grep` for `AIza`, `sk-`, `PRIVATE KEY` remains clean; no `.env` tracked. |
| Fail-closed config | `AGENT_APPROVAL_SECRET` < 32 chars → `approvals = null` → approval routes refuse; `COMPOSIO_API_KEY` missing → `configured:false` and every call refuses; `AGENT_WRITE_TOOLS_ENABLED` unset → write tools refused by the registry. |

## 5. Remaining blockers

1. **Firestore emulator cannot run** — no Java. The suite is written and wired; it needs a JDK 11+ to execute (`npm run test:emulator`).
2. **Rules tests unrun** — same Java blocker.
3. **Composio live OAuth and tool execution unverified** — no `COMPOSIO_API_KEY` and no auth-config ids; see `docs/COMPOSIO_INTEGRATION_STATUS.md`.
4. **Voice pipeline not implemented** — session lifecycle only; see `docs/VOICE_IMPLEMENTATION_STATUS.md`.
5. **Provider budget**: OpenAI and Anthropic have no credits; Gemini 3.8 Flash was capacity-limited during the test window. The agent depends on `GEMINI_API_KEY`.
6. **Frontend gaps**: no conversation history UI, no usage display, approval UI unreachable while writes are disabled.
7. **Firestore indexes**: the agent no longer needs composite indexes; existing `tasks`/`focusSessions` indexes are unchanged.

## 6. Production writes and deployment

- `AGENT_WRITE_TOOLS_ENABLED` is unset/`false`; the running server reported `writeExecutionEnabled: false` and `approvalsEnabled: false`.
- Write execution was enabled **only inside the offline E2E process** (`writeExecutionEnabled: true` passed to a local registry) and only for throwaway uids, which were deleted afterwards.
- Nothing was deployed: no `firebase deploy`, no Sites deployment, no index deployment.
