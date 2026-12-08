# Phase 3B.1 — Verification Matrix

Status of every Phase 3B capability after the 3B.1 pass. Nothing here is marked
verified unless the corresponding test or check actually ran.

## Commands

```bash
npm test                    # Phase 3A + Phase 3B (88 tests)
npm run test:agent:phase3a  # 35 tests
npm run test:agent:phase3b  # 53 tests
node --check server.js      # syntax
PORT=3010 node server.js    # startup + /api/health
```

## Test categories

| Category | Where | What it proves |
| --- | --- | --- |
| Unit (in-memory data source) | `phase3b-write-tools.test.js` | 8 write tools: schema, UID scoping, verification, idempotency, cross-user rejection |
| Integration (in-memory stores + scripted planner) | `phase3b-approvals.test.js` | approval issue → execute → verify, replay, expiry, tampering, cross-user, transaction failure, fail-closed secret |
| Store logic (**fake Firestore**, not the emulator) | `phase3b-stores.test.js` | conversations, messages, memory, usage records and aggregation |
| Mocked provider (injected `fetch`) | `phase3b-integrations.test.js` | Composio REST request shape, uid scoping, redirect URL, revoke behavior, error mapping |
| Context / quotas | `phase3b-context-usage.test.js` | memory relevance, sensitive-data exclusion, context caps, quota evaluation |
| Session lifecycle | `phase3b-voice-session.test.js` | voice session ownership, expiry, close semantics — **not audio** |

## Not proven by any test

- **Voice end-to-end audio.** No Gemini Live connection, microphone capture,
  streaming, VAD, barge-in, transcript or playback exists. Blocked on
  `GEMINI_API_KEY` and the browser audio pipeline; not implemented in this pass.
- **Live Composio OAuth.** Requires `COMPOSIO_API_KEY` plus one auth config per
  toolkit in the Composio dashboard. The client code is written but only exercised
  against a mock.
- **Firestore emulator.** Not configured in this repo; store tests use an
  in-memory Firestore subset (`tests/agent/fake-firestore.js`).
- **Real Firestore writes.** Write tools are exercised only against the fixture
  data source.

## Write execution safety

- `AGENT_WRITE_TOOLS_ENABLED` defaults to `false`; the registry rejects write
  calls and the planner never emits a write step while disabled.
- When enabled, every write step stops at `pending_approval` until a single-use,
  HMAC-signed, UID-bound, TTL-bounded approval is consumed atomically.
- Approval secret shorter than 32 characters fails closed.
- `delete_task` / `delete_calendar_event` require `confirm: true` and verify the
  resource belongs to the caller before writing.
