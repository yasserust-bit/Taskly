# Taskly — Phase 3B.3 Security Review

Scope: the Agent Core (`src/agent/**`), its HTTP surface (`server.js` `/api/agent/*`, `/api/voice/*`, `/api/integrations/*`), Firestore rules, and the browser panel.
Method: static inspection of the current source + the executed tests listed in `docs/PHASE_3B_3_VERIFICATION.md`. Nothing here is inferred from a passing mock alone.

## 1. Findings by severity

### Critical

None found. No path was found that lets one authenticated user read or modify another user's data, execute a write without approval, or obtain a server secret.

### High

None open. One high-severity defect was **found and fixed in this phase**:

| Finding | Detail | Status |
| --- | --- | --- |
| Duplicate approval route | `server.js` registered `POST /api/agent/approvals` twice. The first registration was a Phase 3A stub answering `403` unconditionally, so the real Phase 3B handler was dead code. The behaviour was still fail-closed (writes stayed impossible), but the approval API was unreachable and the write path could not be exercised or audited through HTTP. | **Fixed** — single handler that gates on `writeExecutionEnabled`; regression test `tests/agent/server-routes.test.js` |

### Medium

| # | Finding | Why it matters | Status |
| --- | --- | --- | --- |
| M1 | `requireAuth` accepted `?token=<idToken>` for every HTTP API | ID tokens in query strings leak into proxy logs, browser history and `Referer`; they are also long-lived compared with a header-only call | **Fixed** — Bearer header only; the WebSocket upgrade keeps its own `?token=` path (`ws-firebase.js`) |
| M2 | Daily quota was evaluated over lifetime usage | Once a user's lifetime tokens passed the daily cap, every request stayed blocked; a "daily" limit that never resets is both a correctness and an abuse-detection failure | **Fixed** — explicit day window, returned to the client |
| M3 | Provider token accounting was absent, then too trusting | Text runs recorded no usage at all, so the token quota was inert; a partial provider usage object could produce a `provider_reported` row with null counts | **Fixed** — usage is passed through from the provider, and `usageEntryFromRun` only emits `provider_reported` when finite counts exist |
| M4 | Usage aggregation is bounded to 500 records per user | A heavy user's `summary` silently truncates, so totals (and therefore quota decisions) under-report | **Open** — documented. Needs pagination or per-day aggregation documents before any real quota enforcement |
| M5 | Rate limiting is per-process, in-memory | With more than one server instance the effective limit multiplies, and a restart resets it | **Open** — acceptable for a single-instance deployment; must move to a shared store before horizontal scaling |
| M6 | Token quota cannot bind when the provider reports nothing | If Gemini omits usage, `maxTokensPerDay` never trips; only the run-count limit applies | **Open** — documented; `unavailableRecords` makes it visible rather than silent |
| M7 | Memory content is not filtered at write time | Sensitive-pattern exclusion happens when building model context, so a stored secret stays readable to its owner through `GET /api/agent/memories` | **Open** — owner-only exposure; filtering at write time is a product decision |
| M8 | No conversation-history, usage or approval UI | Users cannot see or revoke what the agent stored, and a write cannot be approved from the UI even if enabled | **Open** — product gap, reported not built |

### Low

| # | Finding | Status |
| --- | --- | --- |
| L1 | `voice.get()` throws `AGENT_APPROVAL_EXPIRED` when a voice session expires — a misleading code for the HTTP layer | **Open** (cosmetic; the correct status 410 is returned) |
| L2 | Run/step documents persist tool arguments and outputs; redaction only covers keys matching `token\|secret\|password\|authorization\|api_key\|credential` | **Open** — consider stricter allowlists when writes are enabled |
| L3 | `POST /api/agent/conversations/:id/messages` accepted unbounded content and arbitrary roles | **Fixed** — 8000-char cap, role validated, empty rejected |
| L4 | `GET /api/agent/approvals` returns an empty scaffold array | **Open** — it does not query anything, so it can never leak approvals, but it is also useless; leave until an approvals UI exists |

## 2. Authentication and authorization (verified)

- `req.uid` is set only from `admin.auth().verifyIdToken()` inside `requireAuth`; no route accepts a uid, userId or email from the client or the model. `findIdentityArg` rejects identity-shaped tool arguments at both registration and call time.
- Measured on the running server: **401** for no token, invalid token and query-string token; **403** for a foreign `Origin`; **400** for a malformed JSON body; **404** for an unknown agent route.
- Ownership is enforced in the data layer, not just the handler: `updateTask`, `deleteTask`, `deleteEvent`, `updateEvent` re-read the document and compare `userId` before writing. The live E2E proved a foreign id yields `AGENT_NOT_FOUND` and no mutation.
- Run, approval, conversation and memory identifiers are all read through a uid-scoped store call; a foreign id returns `AGENT_NOT_FOUND` (never `403`), so resource existence is not disclosed.
- Approval tokens are HMAC-signed over `{userId, runId, planHash, stepId, toolId, argsHash, expiry, nonce}`, consumed through an atomic store transaction, single-use, expiring, and refused if the step was rejected or already succeeded.

## 3. Fail-closed behaviour (verified)

| Missing configuration | Observed behaviour |
| --- | --- |
| `AGENT_WRITE_TOOLS_ENABLED` unset | registry refuses every write tool (`AGENT_WRITE_DISABLED`); approval minting refused (403) |
| `AGENT_APPROVAL_SECRET` < 32 chars | approval service is `null`; approval routes refuse (`503 AGENT_APPROVAL_NOT_CONFIGURED`) |
| `COMPOSIO_API_KEY` missing | `configured:false`, empty list, `not_configured`, `connect` refuses naming the variable |
| `GEMINI_API_KEY` missing / provider down | planner raises `AGENT_PROVIDER_FAILURE`; the run is stored `rejected`, never `completed` |
| Firestore error during approval consume | the transaction throws; nothing executes and nothing is written |

## 4. Secret handling

- No provider key is ever sent to the browser: the panel only receives run state, capability flags and tool catalogs. `GET /api/public-config` exposes the Firebase **web** config only.
- `COMPOSIO_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` and the approval secret are read server-side only.
- Provider errors are passed through `scrubSecrets`/`scrubProviderMessage` before logging; unknown errors return a generic Arabic message so SDK internals never reach the client.
- `server.js` logs were inspected after the API exercise: no `AIza`, `sk-`, `PRIVATE KEY` or `password` occurrence.
- `.env` is ignored (`.gitignore` covers `.env`, `.env.*` except `.env.example`, `serviceAccountKey.json`, `*-firebase-adminsdk-*.json`); no service-account JSON is tracked.

## 5. Data isolation evidence

| Assertion | How it was checked |
| --- | --- |
| No cross-user run/approval read | Live E2E `cross_user_access_is_refused` |
| No cross-user write | Live E2E (both uids) + mocked write-tool tests per tool |
| No cross-user usage/memory aggregation | Mocked store tests (UID_A vs UID_B) |
| Agent collections closed to browser clients | Static rules inspection **and** emulator rules execution (owner and anonymous denied on every agent collection, including `steps` and `messages`; `agentUsage` denied through the default fallback) |
| Collection-level ownership | Emulator rules execution, 19/19 passing: owner-scoped CRUD for `subjects`, `tasks`, `dailyGoals`, `exams`, `events`, `userSettings`; owner-only reads for `users`, `usersPublic`, server-owned collections, `activeTimers`, `friendships`, `userInventory`; host/`status=='open'` scoping for `studyRooms` and `roomParticipants`; `storeItems` signed-in read-only; `roomQuizzes` and `/answers` denied entirely |
| Forged and immutable fields | Emulator rules execution: forged `userId` create denied on `subjects`, `tasks`, `dailyGoals`, `exams`, `events`; `userId`/`id`/`createdAt`/`createdAtMs` rewrites denied; `coins`/`level`/`email`/`uid` writes on `users` denied; `rewarded` flip and `done`-on-create denied; client writes to `userInventory`, `storeItems`, `friendships`, `studyRooms`, `activeTimers`, `roomParticipants` and the server-owned collections denied |
| Anonymous access | Emulator rules execution: anonymous reads denied on every collection above; anonymous writes denied on `roomQuizzes`, undeclared collections and `dailyGoals` |
| Undeclared collections | Emulator rules execution: signed-in and anonymous read/write denied on three arbitrary collection names via the default fallback |

## 6. What this review does not cover

- Firestore rules are proven by execution for the cases enumerated in `tests/emulator/rules.emulator.test.js` and `tests/emulator/rules-collections.emulator.test.js` (19 tests, 19 passing). Every collection and subcollection declared in `firestore.rules` has at least one executed allowed case and one executed denied case, with the exceptions listed below. This is **not** complete rules coverage: `docs/PHASE_3B_3_VERIFICATION.md` §4.3 lists the gaps.
- **Query/list rules are not executed.** All tested operations are single-document reads and writes. Collection queries (`where(…)`, unconstrained collection reads) are evaluated by a different rules path and remain static-only.
- **Validation bounds are sampled, not exhaustive.** Each length/range validator was exercised with representative values (e.g. 101-char title, 41 topics, `importance:4`), not with every boundary on both sides.
- **Admin SDK write paths are out of scope here.** Rules tests prove clients are refused; they do not prove server-side writes, which are covered by the agent-core emulator tests and the live E2E.
- Composio's real authorization behaviour (token scope, revocation semantics) is unverified.
- Voice has no attack surface yet: no audio ingest exists.
- No penetration testing, fuzzing or load testing was performed.
