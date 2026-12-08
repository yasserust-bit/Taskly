# Taskly — Phase 3B.3: Final Hardening & Release Readiness

Branch: `feature/taskly-full-agent`
Commit at phase start: `c99f0ff`
Date: 2026-12-08
Host: Windows 10 (Git Bash) · Node v24.22.3 · npm 12.2.3 · firebase-tools 15.38.1 (dev dependency) · **Microsoft OpenJDK 21.0.13.1** (installed for this phase) · no Docker · no Playwright

This document separates evidence kinds and never mixes them:

| Kind | Meaning |
| --- | --- |
| **Static** | Source inspection only; nothing executed |
| **Mocked** | Injected `fetch` / in-memory stores; proves contracts and control flow |
| **Emulator** | A real Firestore server (Firebase emulator) |
| **Live Firestore** | The real project `taskly-b0714`, isolated throwaway uids |
| **Live provider** | The real Gemini endpoint |
| **Browser** | The real page rendered in Chromium, driven with real input events |

---

## 1. Git integrity

| Item | Result |
| --- | --- |
| Branch | `feature/taskly-full-agent` |
| HEAD at start | `c99f0ff Phase 3B.2: real-Firestore approval E2E, emulator harness, production wiring fixes` |
| Working tree at start | clean (`git status --short` empty) |
| `git merge-base --is-ancestor 51764cd HEAD` | exit **0** (ancestor) |
| `git merge-base --is-ancestor c99f0ff HEAD` | exit **0** (ancestor) |
| Graph | `c99f0ff → 55b637e → 51764cd → b30270b → 3f5fcfe (main)` — linear, no merges, no rebases |

Phase 3B.1 functionality and every Phase 3B.2 fix are present: the corrected `require()` paths, `ai.callLLM` export, the configurable Gemini text model, the real `add_study_session` verification, the rejected-step guard, the index-free list queries, and the launcher/toggle/loading-state frontend fixes were all re-read in the current source.

---

## 2. Bugs found and fixed in this phase

| # | Bug | Root cause | Regression test |
| --- | --- | --- | --- |
| 1 | `POST /api/agent/approvals` was registered **twice**; the Phase 3A stub (`403` always) shadowed the Phase 3B handler, which was dead code | A stub was left in place when the real route was added; Express serves the first match | `tests/agent/server-routes.test.js` — duplicate-route detector + "approval route is not shadowed" |
| 2 | `update_task` verification passed when the backend **ignored** the update | `verify()` only asserted the task still existed | `tests/agent/phase3b-write-tools.test.js` — silently-ignored update must not verify |
| 3 | `rejectApproval` could rewrite an already-**succeeded** step to `rejected`, and accepted any step id | No state guard, no plan/step lookup, no write-scope check | `tests/agent/phase3b-approvals.test.js` — 3 new tests |
| 4 | Daily quota was evaluated against **lifetime** usage | `/api/agent/usage` called `summary(uid, { sinceMs: 0 })` and fed it to `evaluateQuota` | `window` now returned (`startMs/endMs/timezone`); quota uses the day window |
| 5 | `totals.providerReportedCostUsd` was hard-coded `0`, readable as "actual cost is zero" | Never aggregated | `tests/agent/phase3b-stores.test.js` — provider cost is separate and validated by source |
| 6 | Text agent runs recorded **no usage at all**; provider token counts were discarded twice | `callGemini/OpenAI/Claude` dropped `usageMetadata`, and the agent's `llm` wrapper dropped it again | `tests/agent/phase3b-context-usage.test.js` — planner → run → record |
| 7 | A provider replying with a partial usage object produced a `provider_reported` row with **null** token counts | Mapping trusted `usage.source` alone | `usageEntryFromRun` requires finite counts, else `unavailable` (+ test) |
| 8 | `requireAuth` accepted `?token=` for **every** HTTP API | Legacy convenience fallback | Token now only from `Authorization: Bearer`; measured `401` for `?token=` (the WS upgrade keeps its own path) |
| 9 | `POST /api/ai/voice/token` defaulted to `gpt-4o-realtime-preview` | Model was retired upstream (all snapshots shut down) | `OPENAI_REALTIME_MODEL` env, default `gpt-realtime-2.1` (docs-verified) |
| 10 | `appendMessage` accepted unbounded client content and arbitrary roles | Only ownership was checked | content capped at 8000 chars, role validated, empty rejected |

Also added: `scripts/verify-cleanup.js` (read-only leftover check) and `scripts/e2e/purge-test-uid.js` (guarded purge; refuses any account that is not provably a throwaway).

---

## 3. Test results

| Test category | Executed | Passed | Failed | Blocked | Environment |
| --- | ---: | ---: | ---: | ---: | --- |
| Unit (`npm test`) | 104 | 104 | 0 | 0 | Mocked, in-process |
| Phase 3A (`npm run test:agent:phase3a`) | 35 | 35 | 0 | 0 | Mocked |
| Phase 3B (`npm run test:agent:phase3b`) | 63 | 63 | 0 | 0 | Mocked |
| Firestore Emulator (`npm run test:emulator`) | 30 | 30 | 0 | 0 | Real Firebase Firestore emulator, JDK 21 |
| Real Firestore E2E (`npm run test:e2e:write-approval`) | 14 | 14 | 0 | 0 | Live Firestore, throwaway uids |
| Browser E2E | 1 login + 1 reload + 12 API flows from the page session + 3 real agent runs | see §5 | 0 | launcher click, panel chat, approval dialog | Real Chromium |
| Composio Live | 0 | 0 | 0 | **9 contract tests only** | **BLOCKED — no API key / auth config** |

Nothing in the "executed" column is inferred. All suites were run at the final commit state; the command and its exit status were inspected each time.

### 3.1 Emulator execution (real, this phase)

The suite was blocked earlier in the phase because `java` was absent. With the owner's explicit approval it was unblocked and executed:

```
winget install --id Microsoft.OpenJDK.21 -e    # Microsoft Build of OpenJDK 21.0.13.103
java -version                                  # openjdk 21.0.13.1 2026-11-17 LTS
npm run test:emulator                          # exit 0
   ℹ tests 14   ℹ pass 14   ℹ fail 0   ℹ cancelled 0   ℹ skipped 0
```

That was the suite size at the moment the blocker was cleared; §3.2 extends the same suite to 30 tests, and 30/30 is the final executed result.

C: was full (0 GB free); ~1.1 GB of regenerable caches (Windows/Temp, npm cache) were cleared first, and the MSI needed administrator rights. Neither step changed project files.

Two genuine defects in the **test harness** were found only because the suite finally ran, and both were fixed without touching an assertion:

1. `scripts/run-emulator-tests.js` spawned the `firebase.cmd` shim with `shell: true`; the shell split the project path at its space (`'D:\Anti' is not recognized`) and no test could start. It now runs `node_modules/firebase-tools/lib/bin/firebase.js` with `shell: false` and passes explicit test-file paths (cmd.exe does not expand globs, and Node treats a directory argument as a module entry point).
2. `agent-core.emulator.test.js` "verification failure is never reported as success" called `executePlan` for a run that was never created (→ `AGENT_NOT_FOUND`), then, once created, stopped at `pending_approval` because no approval token was supplied. It now creates the run (as `startRun` does) and passes the executor's `approvalTokens` input. All three original assertions are unchanged.

The emulator bound to the configured pinned port `127.0.0.1:8080` from `firebase.json`, with `--project demo-taskly-e2e` — no real project was touched, and the emulator data was discarded on shutdown.

Because Windows only refreshes `PATH` for newly started processes, the JDK was invisible to the already-running shell and `npm run test:emulator` still reported `EMULATOR_BLOCKED`. The runner now locates a JDK itself (`JAVA_HOME`, then `Program Files\Microsoft`, `Eclipse Adoptium`, `Java`, `Amazon Corretto`, `Zulu`, `BellSoft`, highest version first) and puts it on the child's `PATH`, printing which `java` it used:

```
[emulator] java: C:\Program Files\Microsoft\jdk-21.0.13.103-hotspot\bin\java.exe
npm run test:emulator   →   exit 0   (tests 14 / pass 14 / fail 0)
```

It still fails closed with `EMULATOR_BLOCKED` and exit 2 when no JDK exists at all.

### 3.2 Rules coverage expansion (same phase, executed)

The first emulator run proved only 3 rules tests, and the other collections had been reviewed by reading `firestore.rules`. That gap was closed in the same phase:

```
npm run test:emulator   →   exit 0   (tests 30 / pass 30 / fail 0 / skipped 0)
```

| File | Rules tests | Collections covered by execution |
| --- | ---: | --- |
| `tests/emulator/rules.emulator.test.js` | 3 | agent collections (+ `steps`, `messages`), `tasks`, forged-owner create |
| `tests/emulator/rules-collections.emulator.test.js` (new) | 16 | `users`, `usersPublic`, `userSettings`, `subjects`, `tasks` (create invariants), `dailyGoals`, `exams`, `events`, `focusSessions`, `focusLocks`, `schedules`, `uploadedDocuments`, `aiConversations`, `coinTransactions`, `activeTimers`, `friendships`, `studyRooms`, `roomParticipants`, `roomQuizzes` (+ `/answers`), `storeItems`, `userInventory`, undeclared collections (default deny) |

One genuine harness defect surfaced only because a second rules file was added: `node --test` runs the two rules files as **separate parallel processes** against one emulator project, and each file's `clearFirestore()` deleted the other file's seeded documents. The symptom was `evaluation error … Null value error` on `resource.data` in two tests (`tasks` and `userSettings`), which reads like a rules bug but was a test-isolation bug. Each rules file now initialises its own emulator namespace (`<project>-rules`, `<project>-rules-collections`); no assertion was changed or relaxed.

---

## 4. Firestore security

### 4.1 Rules modelling (static inspection)

Read from `firestore.rules` only — no case in this subsection is claimed as tested:

- Every agent collection is explicitly closed: `agentRuns` (+ `/steps`), `agentApprovals`, `agentConversations` (+ `/messages`), `agentMemories`, `agentIntegrations` → `allow read, write: if false`.
- A default-deny fallback (`match /{document=**} { allow read, write: if false }`) closes anything undeclared.
- `tasks`, `events`, `dailyGoals`, `subjects`, `exams` are owner-scoped by `userId` with `userIdUnchanged()` on create and immutable-field checks on update; `rewarded` cannot be flipped from the client.
- `users` keeps `coins/xp/level/studyMinutes/completedTasks` immutable to the client (server Admin SDK only).
- Client SDK can never satisfy an approval: `agentApprovals` is unreadable and unwritable, so approval state exists only server-side. Client rules and Admin SDK behaviour are not conflated anywhere in the code.

### 4.2 Rules coverage matrix (emulator-executed)

19 rules tests ran against this exact rules file through `@firebase/rules-unit-testing` with the **client SDK** on the emulator — **19/19 pass**. Denials come from the rules, not the transport: the emulator log prints `PERMISSION_DENIED` together with the matching `false for 'create'|'update'|'delete'|'get' @ L…` line.

| Collection | Ownership / access model | Allowed (executed) | Denied (executed) | Remaining gap |
| --- | --- | --- | --- | --- |
| `users/{uid}` | Owner reads; owner updates profile fields; create/delete Admin SDK only | owner `get`; owner update of `displayName` + `username`/`usernameLower` | other-user `get`; anon `get`; client `create`; `delete`; `coins` write; `level` write; `email` change; `uid` change; 2-char username; `javascript:` photoURL; other-user update | `demoSeededAt` immutability and the 30-char username boundary not asserted; no list/query case |
| `usersPublic/{uid}` | Any authenticated user reads; Admin SDK writes | owner `get`; other signed-in user `get` | anon `get`; `update`; client `create`; `delete` | — |
| `userSettings/{uid}` | Owner CRUD; validated on create and update | owner `create`/`get`/`update`(theme)/`delete` with a fully valid doc | `theme:'neon'`; `dailyHours:0.2`; `focusMin:1`; `musicVolume:2`; invalid `focusMin` on update; `uid` ≠ owner; other-user create/read/delete; anon read | `weekStart`/`density` enums and every range endpoint are static-only |
| `subjects/{id}` | Owner CRUD by `userId`; `id`/`userId`/`createdAtMs`/`createdAt` immutable | owner `create`/`get`/`update`(mark)/`delete` | forged `userId` create; `id` ≠ doc id; `mark:1001`; `weekly:169`; `userId` change; `id` change; `createdAtMs` change; other-user read/update/delete; anon read | string-length bounds (`name` 60, `code` 20, `teacher` 50) static-only |
| `tasks/{id}` | Owner CRUD by `userId`; born neutral; `rewarded`/`created`/`createdAt(AtMs)` immutable | owner neutral `create`; `get`; completion (`done` + `doneAt`) update | create `done:true`; create `rewarded:true`; `id` ≠ doc id; `importance:4`; `est:0`; 1001-char notes; `rewarded` flip; `userId` change; other-user read/update/delete; forged-owner create | `due`/`created`/`subjectId` bounds and the `done`↔`doneAt` mismatch on create are static-only |
| `exams/{id}` | Owner CRUD; topics validated (≤40) | owner `create`/`get`/`update`/`delete` | forged `userId`; `id` mismatch; 101-char title; empty `date`; topic with an extra key; 41 topics; `userId` change; `createdAt` change; other-user read/update/delete | 40-topic boundary positive case; per-topic 120-char bound |
| `events/{id}` | Owner CRUD; closed `type` enum | owner `create`/`get`/`update`(type `lab`)/`delete` | forged `userId`; `type:'party'`; 101-char title; `userId` change; `createdAt` change; `type:'party'` on update; other-user read/update/delete | `time`/`end`/`subjectId` bounds |
| `dailyGoals/{id}` | Owner CRUD | owner `create`/`get`/`update`(done)/`delete` | forged `userId`; `id` mismatch; empty text; 101-char text; `userId` change; `createdAt` change; other-user read/update; anon read/create | `date` bounds |
| `focusSessions`, `focusLocks`, `schedules`, `uploadedDocuments`, `aiConversations`, `coinTransactions` | Owner read by `userId`; all writes server-only | owner `get` on each collection | other-user `get`, anon `get`, and owner `update`/`create`/`delete` on each | — (writes intentionally impossible for clients) |
| `activeTimers/{uid}` | Owner read keyed by doc id; writes server-only | owner `get` | other-user `get`; anon `get`; owner `update`/`set`/`delete` | — |
| `friendships/{pairId}` | Requester, addressee or `userIds` member reads; writes server-only | requester `get`; addressee `get`; `userIds`-member `get` | unrelated signed-in `get` (both shapes); anon `get`; requester accepts (`update`); client `create`; `delete` | — |
| `studyRooms/{roomId}` | Any authenticated user reads `status=='open'`; host always; writes server-only | non-host `get` of an open room; host `get` of a closed room | non-host `get` of a closed room; anon `get`; host `update`/`create`/`delete` | room with `hostId` but missing/null `status` not exercised |
| `roomParticipants/{id}` | Any authenticated user reads; writes server-only | signed-in `get` | anon `get`; `update` (score tampering); `create` | — |
| `roomQuizzes/{id}` (+ `/answers/{id}`) | Fully closed: the docs hold `questions[].correct` | none, by design | host `get` quiz; anon `get` quiz; host `get` answer; host `set` quiz; host `set` answer; host `delete` quiz | — |
| `storeItems/{id}` | Any authenticated user reads; writes server-only | signed-in `get` | anon `get`; `update`; `create`; `delete` | — |
| `userInventory/{id}` | Owner read via `userId` **or** `uid`; writes server-only | owner `get` (both ownership shapes) | other-user `get` (both shapes); anon `get`; owner `update`/`create`/`delete` | — |
| `agentRuns` (+`/steps`), `agentApprovals`, `agentConversations` (+`/messages`), `agentMemories`, `agentIntegrations`, `agentUsage` | Closed to every browser client | none, by design | owner and anon `get`/`set` on each; subcollection reads/writes on `steps` and `messages` | `agentUsage` has no `match` block at all — its denial is executed through the default fallback, which is the behaviour being claimed |
| *(undeclared)* | Default deny fallback | none | signed-in `get`/`set`/`update`/`delete` and anon `get` on three arbitrary collection names | — |

### 4.3 What is still *not* proven by execution

- **Query/list operations.** Every case above is a single-document `get` or write. Collection queries (for example `where('userId','==',uid)` or an unconstrained `collection('users')` read) are evaluated differently by rules and are only reasoned about statically.
- **Validation endpoints.** For each length/range validator only representative values were used, not both endpoints of every bound.
- **Admin SDK writes.** Rules tests only prove that clients are refused; the server's ability to write server-owned documents is proven separately by the agent-core emulator tests and the live E2E, not here.
- **No custom claims/roles.** The rules use none, so none are tested.

---

## 5. Write approval

`npm run test:e2e:write-approval` against the real project `taskly-b0714`, isolated uids `e2e3b2_<stamp>_a/_b`, every document deleted afterwards. **14/14 passed**; evidence: `docs/evidence/phase3b3-write-approval.json`.

> The evidence file records the HEAD at run time (`c99f0ff`) because it ran against the uncommitted working tree that this phase then committed as `81b4561`. The suite was re-run after every source change; the last run is the one recorded.

For each of the eight write tools the run captured: initial state → run paused at `awaiting_approval` → **0 documents before approval** → approved execution → Firestore re-read → verified final state → cleanup.

| Case | Live result |
| --- | --- |
| `create_task` | paused; 0 tasks before; 1 after; `userId` = test uid, requested title/due stored |
| `update_task` | title unchanged before, changed after; `userId` intact |
| `complete_task` | `done` false before, true after |
| `create_goal` | `dailyGoals/{id}` exists with `userId` + text |
| `create_calendar_event` | `events/{id}` exists with `userId` + title |
| `delete_calendar_event` | present before, absent after |
| `delete_task` | present before, absent after |
| `add_study_session` | `focusSessions/{id}` exists with `minutes: 25` for the uid |
| rejection | writes nothing; its minted token is unusable afterwards |
| expiration | `AGENT_APPROVAL_EXPIRED`; stored approval keeps `usedAtMs: null` |
| replay | second use refused; exactly one document created |
| tampering | modified stored arguments → `AGENT_APPROVAL_INVALID`; nothing written |
| cross-user | other uid gets `AGENT_NOT_FOUND` for read, request and approve |
| failed verification | step `verification_failed`; run never `completed` |

Cleanup was confirmed twice: by the script itself and by an independent read-only query (`scripts/verify-cleanup.js e2e3b2_` → `CLEAN`).

---

## 6. Frontend / browser

The page was rendered in the real browser at `http://127.0.0.1:3013` against the final server build.

| Flow | Result |
| --- | --- |
| Login through the actual form (typed email + password, submitted with a real key event) | **Pass** — dashboard rendered "مساء الخير، E2E 3B.3" |
| Session persistence across reload | **Pass** — still signed in, no auth form |
| Page console during the session | **Pass** — no console errors; no failed requests |
| `GET /api/agent/capabilities` from the page session | 200 |
| `GET /api/agent/usage` | 200, quota carries an explicit `window {startMs, endMs, timezone}` |
| `POST /api/agent/approvals` while writes are disabled | **403 `AGENT_WRITE_DISABLED`** (now served by the single real handler) |
| Conversations: list / create / get / delete / get-after-delete | 200 / 201 / 200 / 200 / **404** |
| Memories: create / delete | 201 / 200 |
| Integrations, provider status | 200 / 200 |
| `POST /api/voice/session` | 201 (session record only — no audio) |
| Real read-only agent runs through the endpoint the panel uses | 2 × `completed` (`list_tasks` succeeded and verified) |
| A request with no supporting tool ("اعرض أهدافي اليوم") | **`rejected`** with `AGENT_PLAN_INVALID` — no false success |
| Authenticated request without a token (curl) | 401 on every agent route |
| Foreign `Origin` | 403 |

**Not verified by real input — stated plainly:**

- **Mouse clicks are never delivered to the page by this automation host.** Measured: after instrumenting `document.addEventListener('click', …, true)`, `preview_click` reported coordinates on the top-most element (`elementFromPoint` confirmed `#ag-fab` / the submit button) while the capture listener stayed at **0** for both. Keyboard events were delivered but intermittently (one `Enter` reached the page and submitted the login form; later presses produced no `keydown`).
- Consequently **not exercised**: opening/closing the floating Agent panel and the chat transcript rendering inside it, the approval dialog (unreachable while writes are disabled anyway), and any click-driven interaction.
- **Conversation-history UI and usage UI do not exist** in the panel — that is a product gap, reported, not built.
- The browser viewport during the session was 441×629 (narrow); the page, sidebar and launcher rendered without overlap, but no further responsive sweep was performed.

---

## 7. Composio

| Layer | Result |
| --- | --- |
| Mocked contract tests | 9 tests pass (uid scoping, ownership on revoke, error mapping, fail-closed config, `version:'latest'`) |
| Documentation verification | `POST /api/v3.1/connected_accounts/link` is the current managed-OAuth initiation (`201` → `link_token`, `redirect_url`, `expires_at`, `connected_account_id`); `POST /connected_accounts` is retired for managed OAuth (400 since 2026-07-03). Tool execution: `POST /api/v3.1/tools/execute/{tool_slug}` with `user_id`, `connected_account_id?`, `version` (defaults to latest) |
| Live OAuth | **Not run** — no `COMPOSIO_API_KEY`, no auth-config ids |
| Live tool execution | **Not run** — and no Google Calendar/Gmail action tools are registered in the agent catalog (deliberately: slugs must come from the provider catalog, not be guessed) |

Missing key fails closed: `configured:false`, empty connection list, `not_configured` status, and `connect` refuses naming the exact env var. No connection is ever marked connected without a real provider response.

---

## 8. Voice

Unchanged architecture: session lifecycle only. `POST /api/voice/session` mints an in-memory record, enforces uid ownership, expiry and a concurrency cap, and writes one honest `usageSource:'unavailable'` row. There is **no** microphone capture, WebSocket transport, PCM pipeline, playback, transcription, VAD, tool bridge or realtime accounting. `public/audio.js` is the focus-timer helper, not a voice pipeline. See `docs/VOICE_IMPLEMENTATION_STATUS.md`.

---

## 9. Usage, quotas, memory

- Provider-reported vs estimated vs unavailable are distinct; a record cannot carry an estimated cost unless its source is `estimated`, and cannot carry a provider cost unless its source is `provider_reported` (both enforced and tested).
- Missing provider usage is recorded as `unavailable` and counted in `unavailableRecords`; it is never turned into zeros (live-verified, see §6).
- Quota is now evaluated over an explicit day window; the window is returned to the client; `AGENT_QUOTA_TZ_OFFSET_MINUTES` allows a fixed offset instead of the server's local midnight.
- Aggregation is UID-scoped (`where('userId','==',uid)`); no cross-user memory or usage read exists and the emulator/unit tests assert it.
- Memory: relevance-ranked, bounded (8 items × 500 chars), sensitive patterns excluded from model context, deletion ownership-checked.

---

## 10. Remaining blockers

1. ~~Firestore emulator + rules tests — no JDK~~ — **resolved**: JDK 21 installed; the suite grew to 30/30 (19 rules tests across every declared collection) and all pass. Single-document rules coverage is complete per the matrix in §4.2; query/list rules remain static-only (§4.3).
2. **Composio live** — no `COMPOSIO_API_KEY`, no `COMPOSIO_AUTH_CONFIG_*`.
3. **Voice** — not implemented; needs a `ws` dependency, a Live-capable key and a billing decision.
4. **Browser automation** — this host's preview bridge does not deliver mouse input, so click-driven UI paths stay unverified without a Playwright install (not present).
5. **Provider availability** — OpenAI and Anthropic have no credits; Gemini intermittently reports "high demand" (`gemini-3.5-flash-lite` answered during most of this session).
6. **Product gaps** (reported, not built): no conversation-history UI, no usage UI, no approval UI reachable while writes are disabled.

## 11. Production writes and deployment

`AGENT_WRITE_TOOLS_ENABLED` is unset; the running server reported `writeExecutionEnabled:false` and `approvalsEnabled:false`, and `POST /api/agent/approvals` returns `403 AGENT_WRITE_DISABLED`. Write execution was enabled only inside the offline E2E process. No `firebase deploy`, no rules/index/hosting deployment, no Sites deployment, no index deployment happened in this phase.
