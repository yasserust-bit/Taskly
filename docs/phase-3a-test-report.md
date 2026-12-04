# Phase 3A — Automated Test Report

**Date:** 2026-12-04
**Node:** v24.22.3
**Command:** `npm run test:agent` → `node --test tests/agent/*.test.js`
**Result:** **35 tests, 35 passing, 0 failing** (exit code 0, ~0.28 s)

## Isolation

* Data source: per-UID in-memory fixtures (`tests/agent/helpers.js`). Two accounts
  (`test-user-a`, `test-user-b`) with different data, so cross-user isolation is
  observable rather than assumed.
* Run store and approval store: in-memory reference implementations of the same
  ports the Firestore implementations satisfy.
* LLM: scripted stub. **No provider call is made**, so no AI credits are spent
  and no network is required.
* Firebase Emulator was not needed and not used: no test writes to Firestore or
  any production data. The Firestore run store shares its port contract with the
  in-memory store but is exercised only through review, not in this suite (see
  “Not covered”).

## Results by file

### tool-registry.test.js — 4 passing

| Test | Verifies |
|---|---|
| registers the five read-only tools with full contracts | every tool has id/name/description/schemas/permissions/scope/requiresApproval/handler/timeout/errorHandling; write execution disabled |
| rejects malformed tool definitions | write-without-approval, bad scope, unknown permission, bad timeout, missing handler, identity field in schema, duplicate id |
| validateCall rejects unknown tools, invalid arguments and identity injection | `AGENT_UNKNOWN_TOOL`, range/enum violations, `userId`/`uid` in args |
| write tools can never execute while write execution is disabled | `AGENT_WRITE_DISABLED` even with `allowWrite: true` |

### planner.test.js — 9 passing

| Test | Verifies |
|---|---|
| valid plan | structured steps, 64-char plan hash, single provider call |
| unknown tool → repair | exactly one repair call; repair prompt carries `AGENT_UNKNOWN_TOOL` |
| invalid arguments twice | `AGENT_INVALID_ARGUMENTS` with `details.attempt === 2`; no third call |
| identity fields from the model | `userId` in arguments rejected |
| excessive steps | > 6 steps → `AGENT_STEP_LIMIT` |
| empty plan / non-JSON | `AGENT_PLAN_INVALID` (markdown fences not silently stripped) |
| provider failure | `AGENT_PROVIDER_FAILURE`, key in upstream message scrubbed |
| missing uid/request | `AGENT_INVALID_REQUEST` before any provider call |
| forward dependency | `AGENT_DEPENDENCY_INVALID` |

### executor.test.js — 7 passing

| Test | Verifies |
|---|---|
| strict order + trace | call order, stored trace, `verification.verified`, `durationMs` |
| per-step timeout | `timed_out`, `AGENT_TIMEOUT`, independent step still succeeds, fires in < 2 s |
| failing step | dependent `skipped`, independent branch `succeeded`, handler internals absent from trace |
| cancellation | pre-aborted signal → every step `cancelled`, run `cancelled`, handlers never invoked |
| verification failure | `verification_failed`, run `failed`, `verificationFailures: 1` |
| output schema violation | `structuralValid: false`, first check `output_schema` |
| write step smuggled into a plan | `rejected`, `AGENT_WRITE_DISABLED`, no output |

### service.test.js — 9 passing

| Test | Verifies |
|---|---|
| valid read-only plan end-to-end | `completed`, user-bound run, all steps `succeeded` + verified, real output stored |
| cross-user read | `AGENT_NOT_FOUND` for another UID and for anonymous; other user’s `listRuns` is empty |
| duplicate idempotency key | one execution, one planner call, `duplicate: true` |
| same key, different user | different run ids, no collision |
| provider failure | run `rejected` with `AGENT_PROVIDER_FAILURE`, zero steps |
| verification failure | backend changed between read and verify → step `verification_failed`, run `completed_with_errors`, other step unaffected |
| empty/oversized request | `AGENT_INVALID_REQUEST`, no run stored, no provider call |
| per-user data isolation | each run only sees its own account’s task ids |
| field whitelisting | tool output exposes only the 8 declared task fields |

### approvals.test.js — 6 passing

| Test | Verifies |
|---|---|
| binding | user, plan hash, run, arguments and step id mismatches all `AGENT_APPROVAL_INVALID` |
| expiry | valid 1 ms before expiry; `AGENT_APPROVAL_EXPIRED` after |
| single-use | second consume → `AGENT_APPROVAL_USED`, `usedAtMs` recorded |
| concurrency | 3 parallel consumes → exactly 1 winner, 2 `AGENT_APPROVAL_USED` |
| read protection | read step cannot be approved; write token cannot be used for a read |
| tamper / fail-closed | tampered payload and garbage token rejected; short secret → `AGENT_APPROVAL_NOT_CONFIGURED` |

## Server wiring check (manual, executed)

Started `PORT=3999 node server.js` against the existing configured project:

| Request | Result |
|---|---|
| `GET /api/health` | `200 {"ok":true,"firebaseConfigured":true,"webConfigReady":true}` |
| `GET /api/agent/capabilities` (no token) | `401` |
| `POST /api/agent/plan` (no token) | `401` |
| `POST /api/agent/approvals` (no token) | `401` |
| `GET /api/agent/runs` (no token) | `401` |

No authenticated agent call was made, and no Firestore document was written.

## Not covered (honest limits)

* No Firebase Emulator run: the Firestore run store (`agentRuns` +
  subcollection) was not executed against a real database in this phase. Its
  behaviour is covered by design review and by sharing the port contract with the
  in-memory store; it should be exercised in 3B before any write tool ships.
* No live LLM run: the planner was tested only with a stub. Real model output
  reliability (JSON adherence, tool selection quality) is unmeasured.
* No HTTP-level authenticated tests of `/api/agent/runs`; the route simply calls
  the tested service with `req.uid` from `requireAuth`.
* Frontend untouched and not exercised.
