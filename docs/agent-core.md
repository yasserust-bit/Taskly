# Taskly — Agent Core (Phase 3A)

Foundation for a tool-using agent: a validated registry, a structured planner, a
read-only execution engine, an independent verification layer, a UID-scoped run
model and a complete (inactive) approval design.

**Phase 3A executes read-only tools only.** No integrations, no writes, no
frontend changes, no economy changes.

---

## 1. Architecture

```
Browser (unchanged SPA)
  │  Authorization: Bearer <Firebase ID token>
  ▼
Express (server.js)
  │  requireAuth → verifyIdToken → req.uid  ← the ONLY identity the agent trusts
  ▼
┌───────────────────────────── Agent Core (src/agent) ─────────────────────────────┐
│                                                                                  │
│  AgentService (service.js)                                                       │
│    │                                                                             │
│    ├─► Planner (planner.js) ──► llm({system,user}) ──► ai.callLLM (Gemini/OpenAI/ │
│    │        │                                          Claude, existing abstraction)│
│    │        ├─ strict JSON parse (no fences, no prose)                            │
│    │        ├─ validatePlan(): step count, ids, deps, unknown keys               │
│    │        ├─ ToolRegistry.validateCall(): schema + identity-injection guard     │
│    │        └─ exactly ONE repair attempt, then hard reject                       │
│    │                                                                             │
│    ├─► Executor (executor.js)                                                    │
│    │        sequential · per-step timeout · dependency skip · error isolation     │
│    │        cancellation (AbortSignal) · append-only step trace                   │
│    │                                                                             │
│    ├─► Verifier (verifier.js)                                                    │
│    │        outputSchema check + tool.verify() independent backend re-read       │
│    │        model's "expectedResult" is never evidence                            │
│    │                                                                             │
│    ├─► RunStore (runs/firestore-run-store.js | runs/memory-run-store.js)         │
│    │        agentRuns/{runId} + agentRuns/{runId}/steps/{stepId}, UID-scoped      │
│    │                                                                             │
│    └─► Approvals (approvals.js)  ── designed + tested, NOT exposed, NOT active    │
│                                                                                  │
│  ToolRegistry (tools/registry.js) ──► tools/read-tools.js                        │
│        ↓ read-only port                                                          │
│  DataSource (data/firestore-data-source.js) ──► firestore.js (existing layer)     │
└──────────────────────────────────────────────────────────────────────────────────┘
                              │
                              ▼
                    Cloud Firestore (existing)
```

Mermaid equivalent:

```mermaid
flowchart TD
  UI[SPA · unchanged] -->|Bearer ID token| API[Express requireAuth]
  API -->|req.uid| SVC[AgentService]
  SVC --> PL[Planner]
  PL -->|strict JSON| LLM[ai.callLLM existing providers]
  PL --> VAL[ToolRegistry.validateCall]
  VAL --> REG[(Tool Registry)]
  SVC --> EX[Executor]
  EX --> REG
  EX --> VF[Verifier]
  VF -->|independent re-read| DS[DataSource port]
  EX --> RUN[RunStore]
  RUN --> FS[(agentRuns + steps)]
  SVC -.inactive.-> AP[Approvals HMAC]
```

Key architectural rule: **the UID is bound at `requireAuth` and passed down as
`ctx.uid`. It is never a tool argument, never in the prompt, and never trusted
from the model.** The registry rejects any argument named `uid`, `userId`,
`user_id`, `firebaseUid`, `email`, `sub`, etc. — at registration time (schema)
and at call time (payload).

---

## 2. File structure

```
src/agent/
├── index.js                     public entry point + lazy production wiring
├── service.js                   orchestration facade (plan → execute → persist)
├── planner.js                   LLM → strict validated plan (+1 repair)
├── executor.js                  sequential engine, timeouts, isolation, cancellation
├── verifier.js                  schema + backend cross-check
├── approvals.js                 approval model (HMAC, expiry, single-use)
├── errors.js                    AGENT_* error taxonomy → HTTP status
├── schema.js                    dependency-free JSON-Schema subset validator
├── util.js                      hashing, canonical JSON, identity-arg detection
├── tools/
│   ├── registry.js              the gate: definitions + every call
│   └── read-tools.js             list_tasks, list_subjects, list_upcoming_exams,
│                                 get_study_statistics, get_schedule (+verifiers)
├── data/
│   └── firestore-data-source.js narrow read-only port over firestore.js
└── runs/
    ├── firestore-run-store.js   durable, UID-scoped, redacted
    └── memory-run-store.js      reference implementation for isolated tests

tests/agent/
├── helpers.js                   per-UID fixtures, stub LLM, fixed clock
├── tool-registry.test.js
├── planner.test.js
├── executor.test.js
├── service.test.js
└── approvals.test.js
```

No new runtime dependencies.

---

## 3. Tool registry

Every definition declares exactly: `id`, `name`, `description`, `inputSchema`,
`outputSchema`, `permissions`, `scope` (`read|write`), `requiresApproval`,
`handler`, `timeoutMs`, `errorHandling`, and an optional `verify`.

Registration invariants (fail fast at boot):

| Rule | Why |
|---|---|
| `scope` ∈ {read, write} | no implicit scope |
| write ⇒ `requiresApproval: true` | a write can never be approval-free |
| read ⇒ `requiresApproval: false` | a read can never quietly require (or bypass) approval |
| permissions from a closed vocabulary | no ad-hoc strings |
| `timeoutMs` 100–60 000 | bounded execution |
| schema must not declare `uid`/`userId`/`email` | identity cannot be a parameter |
| unique id | no shadowing |

Call-time checks, in order: exists → scope gate (`writeExecutionEnabled=false`
⇒ `AGENT_WRITE_DISABLED`) → identity-argument scan → schema validation.

Phase 3A tools (all `scope: read`, `requiresApproval: false`):

| id | arguments | verifier cross-check |
|---|---|---|
| `list_tasks` | `status`, `subjectId`, `dueWithinDays`, `limit` | re-read tasks, compare count + ids |
| `list_subjects` | `limit` | re-read subjects/tasks, compare open-task counts |
| `list_upcoming_exams` | `daysAhead`, `limit` | re-read exams, compare `daysUntil` |
| `get_study_statistics` | `days` | recompute minutes/sessions/coins from backend |
| `get_schedule` | `days` | re-read events + latest saved schedule, compare ids |

---

## 4. Planner contract

Output shape (JSON only):

```json
{
  "summary": "…",
  "steps": [
    { "stepId": "s1", "toolId": "list_tasks", "arguments": { "status": "open" },
      "explanation": "…", "expectedResult": "…", "dependencies": [] }
  ]
}
```

Rejected as a plan: unknown step keys, non-JSON/markdown output, missing
`explanation`/`expectedResult`, > `AGENT_MAX_STEPS` (default 6) steps, duplicate
or self-referencing `stepId`s, forward dependencies, unknown tools, invalid
arguments, unregistered write tools, empty `steps`.

One repair attempt only: the second prompt carries the exact `AGENT_*` code and
message. A second failure returns that error with `details.attempt = 2` — the
planner never loops.

`planHash = sha256(canonical{stepId, toolId, arguments, dependencies})`. It is the
execution-relevant fingerprint an approval is bound to; re-wording the
explanation does not change it, changing a tool or argument does.

---

## 5. Execution engine

* **Sequential** — deterministic traces, no parallel writes in the future.
* **Per-step timeout** — `runWithTimeout` races a hard timer *and* aborts the
  step's `AbortSignal`, so a non-cooperative handler still terminates.
* **Dependency handling** — a step runs only if every dependency is `succeeded`;
  otherwise it is `skipped` with `AGENT_DEPENDENCY_FAILED`.
* **Error isolation** — a failed/timed-out step never aborts unrelated branches.
* **Cancellation** — an `AbortSignal` cancels in-flight and remaining steps.
* **Trace** — each step is appended to the store as it completes, with
  `startedAtMs/finishedAtMs/durationMs`, redacted arguments, structured error
  and verification result.

Statuses: `pending · running · succeeded · verification_failed · failed ·
timed_out · skipped · cancelled · rejected`.

Run statuses: `planning · running · completed · completed_with_errors · failed ·
cancelled · rejected`.

Step errors keep only an `AGENT_*` code and a public Arabic message; handler
internals (stack, paths, provider bodies) never enter the trace.

---

## 6. Verification layer

A step is `succeeded` only when **both** hold:

1. the output validates against the tool's `outputSchema`;
2. the tool's `verify()` re-reads backend state and agrees.

Otherwise the step is `verification_failed` and the run records
`verificationFailures`. A tool with no verifier is recorded as unverified, never
as verified. The model's `expectedResult` is displayed in the trace but is never
evidence of success.

---

## 7. Data model

```
agentRuns/{runId}
  runId, userId, status
  request                     (client text, ≤2000 chars)
  plan {summary, steps[], repaired}
  planHash, provider
  createdAtMs, createdAt, completedAtMs, completedAt
  stepCount, succeededCount, errorCount, verificationFailures, counts
  idempotencyKey, error {code, message, details}

agentRuns/{runId}/steps/{stepId}
  stepId, index, toolId, scope, requiresApproval, status
  arguments, explanation, expectedResult, dependencies
  startedAtMs, finishedAtMs, durationMs, attempts
  output, outputSummary, error {code, message, retryable}, verification {verified, checks}
```

* **Strictly UID-scoped**: every read/write asserts `doc.userId === uid`; a
  mismatch and a missing document both return `AGENT_NOT_FOUND`, so runs cannot
  be enumerated across accounts.
* **Run id derivation**: `run_<sha256(uid + ':' + idempotencyKey)>` — the same
  key from another account produces a different run; the same key from the same
  account returns the stored run with `duplicate: true` and does not re-execute.
* **No secrets in logs**: `redact()` replaces token/secret/password/apiKey/
  credential/authorization/cookie fields and truncates long strings before
  persistence. No ID tokens are stored anywhere in the agent model.

HTTP surface (all `requireAuth`, AI rate limit):

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/agent/capabilities` | tool catalog + `writeExecutionEnabled: false` |
| POST | `/api/agent/plan` | plan preview (no run, no execution) |
| POST | `/api/agent/runs` | plan + execute + verify (supports `Idempotency-Key`) |
| GET | `/api/agent/runs` | caller's runs only |
| GET | `/api/agent/runs/:id` | caller's run + step trace |
| POST | `/api/agent/approvals` | **always `403 AGENT_WRITE_DISABLED`** in 3A |

---

## 8. Approval architecture (designed, tested, inactive)

Token = `base64url(canonical payload) . HMAC-SHA256(payload, AGENT_APPROVAL_SECRET)`.

Payload: `approvalId, userId, runId, planHash, stepId, toolId, argsHash, scope,
issuedAtMs, expiresAtMs, nonce`.

| Requirement | Mechanism |
|---|---|
| bound to the authenticated user | `userId` in payload + HMAC + store row check |
| bound to the stored plan | `planHash` compared on consume |
| bound to exact step arguments | `argsHash = sha256(canonical(arguments))` |
| time-limited | `expiresAtMs`, TTL clamped 30 s–15 min (default 5 min) |
| single-use | atomic `store.consume()` compare-and-set on `usedAtMs` |
| replay / duplicate execution | second consume fails `AGENT_APPROVAL_USED` |
| modified plan needs new approval | any plan/step/arg mismatch fails `AGENT_APPROVAL_INVALID` |
| read can't become write | approvals minted only for `scope: write`; consume re-checks tool scope |
| fail closed | secret < 32 chars ⇒ `AGENT_APPROVAL_NOT_CONFIGURED`, no token minted |

Activation is deliberately absent: no route mints or consumes tokens, so
production write execution is unreachable. Tests exercise mint, expiry, replay,
concurrency, tampering and scope escalation.

---

## 9. Security review (Phase 3A)

| Threat | Control | Status |
|---|---|---|
| Model-supplied identity escalation | UID only from `requireAuth`; identity args rejected at registration and call time; recursive scan of nested args | mitigated, tested |
| Tool injection / prompt-injected tool call | closed registry; unknown tool ⇒ `AGENT_UNKNOWN_TOOL`; arguments re-validated at execution | mitigated, tested |
| Write escalation from a read plan | registry write gate + no write tools registered + `/api/agent/approvals` 403 | mitigated, tested |
| Cross-user data access | tool handlers receive `ctx.uid`; run store asserts ownership; mismatch ⇒ `AGENT_NOT_FOUND` | mitigated, tested |
| Cross-user log enumeration | `listRuns` filters by `userId`; `getRun` ownership check | mitigated, tested |
| Hallucinated success | output-schema + independent backend re-read; `expectedResult` not evidence | mitigated, tested |
| Runaway cost / infinite loops | max 6 steps, 8–10 s per-tool timeouts, one repair attempt, per-user AI rate limit (40/10 min) | mitigated |
| Denial of service via huge payloads | request ≤ 2000 chars, `limit` caps on every tool, bounded traversal in validator | mitigated |
| Secret leakage into traces/logs | `redact()` on persist; provider errors scrubbed (`key=***`, `Bearer ***`); no tokens in model | mitigated, tested |
| Approval replay / reuse | HMAC + atomic single-use consume + short TTL | mitigated, tested (inactive) |
| Prompt injection via stored study data | tool outputs are data structures, never re-fed as instructions; planner prompt contains only the tool catalog | mitigated by design |

Residual risks / carried into 3B:

1. `agentRuns` is written with the Admin SDK, so Firestore rules do not restrict
   it; the guarantee is application-level (UID scoping). Add explicit
   `agentRuns` and `agentRuns/*/steps` deny rules for clients now that the
   collection exists.
2. Verification re-reads are best-effort against a moving dataset; a legitimate
   concurrent edit can produce `verification_failed` (fail-closed by design).
3. Rate limiting is in-process (`Map`); multi-instance deployments need a shared
   store.
4. No cost accounting yet for prompt size or per-user run quotas beyond the AI
   limiter.

---

## 10. Automated test report

Command: `npm run test:agent` (`node --test tests/agent/*.test.js`)

Isolation: in-memory per-UID fixtures, in-memory run/approval stores, scripted
LLM stub. No Firestore, no network, no production data. Provider calls are never
made, so no AI credits are spent.

Run on 2026-12-04, Node v24.22.3 — **35/35 passing** (see
`docs/phase-3a-test-report.md` for the per-test mapping).

Coverage of the required scenarios:

| # | Scenario | Test |
|---|---|---|
| 1 | Valid read-only plan | `service.test.js` › valid read-only plan runs end-to-end |
| 2 | Unknown tool rejection | `planner.test.js` › unknown tool is rejected, then repaired once |
| 3 | Invalid argument rejection | `planner.test.js` › invalid arguments… / `tool-registry.test.js` |
| 4 | Cross-user access rejection | `service.test.js` › a run can never be read by another user |
| 5 | Execution timeout | `executor.test.js` › per-step timeout marks the step timed_out |
| 6 | Provider failure | `planner.test.js` + `service.test.js` provider failure |
| 7 | Verification failure | `executor.test.js` + `service.test.js` verification failure |
| 8 | Duplicate run handling | `service.test.js` › duplicate submissions… |
| 9 | Unauthorized access to logs | `service.test.js` › cross-user + `listRuns` empty |
| 10 | Approval expiration & replay | `approvals.test.js` (expiry, replay, concurrent, tamper) |

---

## 11. Phase 3B proposal (awaiting approval)

1. **Write tools behind approvals** — `create_task`, `update_task`, `add_focus_session`
   (no coin changes), registered with `writeExecutionEnabled` flipped by an
   explicit env flag. Mint/consume HTTP routes,Firestore `agentApprovals` store,
   one-use enforced in a transaction.
2. **Approval UI** — plan card showing exact args, approve/reject, expiry countdown.
   Frontend work requires explicit sign-off (Phase 3A froze the UI).
3. **Composio-backed read tools** — Gmail/Calendar read-only via Composio, each
   wrapped as a tool with its own schema, permissions and verifier. No writes.
4. **Durable execution** — resume interrupted runs, per-step idempotency keys,
   dead-letter handling for provider timeouts.
5. **Rules & observability** — deploy `agentRuns` deny rules, add per-user run
   quotas, trace sampling, and a redacted audit view for support.
6. **Model hardening** — schema-constrained decoding where the provider supports
   it, golden-plan regression tests, and prompt-injection tests using hostile
   study notes as tool output.
