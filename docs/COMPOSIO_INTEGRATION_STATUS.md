# Taskly — Composio Integration Status

**Live status: UNVERIFIED.** No Composio account, API key or auth-config id is available in this environment, so no OAuth flow and no tool execution has ever run against the real provider. Everything below that is not marked *live* is a contract test against an injected `fetch`.

## 1. Implementation inventory (`src/agent/integrations.js`)

REST v3.1 client, base `https://backend.composio.dev/api/v3.1`, header `x-api-key`, `fetchImpl` injectable for tests.

| Operation | Endpoint | Notes |
| --- | --- | --- |
| List connections | `GET /connected_accounts?user_ids=<uid>&limit=50` | result filtered again by `userId === uid` |
| Status | `GET /connected_accounts` (filtered by toolkit slug) | mapped: `ACTIVE`→`connected`, `INITIALIZING/INITIATED/PENDING`→`pending_oauth`, `EXPIRED`, `FAILED`, `INACTIVE`→`disconnected` |
| Connect (OAuth) | `POST /connected_accounts/link` | body `{auth_config_id, user_id, callback_url}`; response `redirect_url`, `connected_account_id`, `link_token`, `expires_at` |
| Disconnect | `DELETE /connected_accounts/{id}?revoke_on_delete=true` | ownership re-checked before revoking |
| Execute tool | `POST /tools/execute/{tool_slug}` | body `{user_id, connected_account_id?, version:'latest', arguments}` |

Health/status is exposed as `status()` → `{composio:{configured, baseUrl}, providers:[{provider, toolkit, authConfigEnv, authConfigConfigured}]}`.

### Correction made in this phase (docs-verified)

The previous implementation called `POST /connected_accounts` with a nested `auth_config`/`connection` body. Composio's documentation states that endpoint is **retired for Composio-managed OAuth** (`OAuth1`, `OAuth2`, `DCR_OAUTH`): `400 BadRequest` from **2026-05-08** for new organizations and **2026-07-03** for all remaining organizations. Both dates are in the past. The client now uses `POST /connected_accounts/link` with the documented flat body and response shape. This is a docs-based correction; it has **not** been exercised against the provider.

Tool execution now sends `version: 'latest'`, because v3.1 resolves an explicit toolkit version for `POST /tools/execute/{slug}`.

## 2. Mocked contract tests (`tests/agent/phase3b-integrations.test.js`, 9 tests)

1. Without credentials: `configured:false`, empty list, `not_configured`, connect refuses.
2. Connect returns the redirect URL and never claims `connected`; asserts the `/connected_accounts/link` path, POST, `user_id` = authenticated uid, `auth_config_id`, `callback_url`, and the `x-api-key` header.
3. Connect fails cleanly when the auth-config env var is missing (names the variable).
4. Status maps provider states and filters another user's connection out; query is uid-scoped.
5. Disconnect revokes only owned accounts and passes `revoke_on_delete=true`.
6. Provider errors are mapped to `AGENT_PROVIDER_FAILURE` without leaking the key.
7. Unsupported provider and malformed tool slug are rejected before any request.
8. Status normalization covers the provider vocabulary.
9. Tool execution sends `version:'latest'`, the uid and the connected-account id.

Also covered elsewhere: `src/agent/provider-config.js` reports `composio.configured` from `COMPOSIO_API_KEY` only and never returns the value.

## 3. Required configuration (none present today)

```
COMPOSIO_API_KEY=
COMPOSIO_AUTH_CONFIG_GOOGLE_CALENDAR=
COMPOSIO_AUTH_CONFIG_GMAIL=
COMPOSIO_TOOLKIT_GOOGLE_CALENDAR=googlecalendar
COMPOSIO_TOOLKIT_GMAIL=gmail
```

Missing-key behaviour is fail-closed: `configured()` is false, `listConnections` returns `[]`, `getStatus` returns `not_configured`, and `connect` throws with the exact variable name.

## 4. What is NOT verified (blockers)

1. **OAuth initiation against the real API** — no key, and no auth config to reference.
2. **Redirect/callback handling in the browser** — there is no callback route or status poller in the UI. The intended flow (link → redirect → poll `getStatus`) is unimplemented on the frontend.
3. **Connection status polling** — server method exists and is tested with mocks only.
4. **Tool execution with a real connected account** — never called; no Google Calendar or Gmail tool is registered in the agent registry (deliberate: action slugs must come from the provider tool catalog, not be guessed).
5. **Disconnect/revoke** — the delete call shape follows the docs (`?revoke_on_delete=true` → `revoke_job_id`), but real revocation was never attempted.
6. **Token lifecycle** — expired/refreshed credentials are only mapped to a status string; no refresh path is implemented.
7. **Local persistence** — `agentIntegrations` is denied by rules and reserved, but no store writes to it. Composio remains the single source of truth; `userId` is always the Firebase uid.

## 4.1 Phase 3B.3 documentation re-verification (2026-12-08)

Read against `docs.composio.dev` this phase. No code change was needed.

| Item | Confirmed |
| --- | --- |
| `POST /api/v3.1/connected_accounts/link` | Present and current. `201` returns `link_token`, `redirect_url`, `expires_at`, `connected_account_id`, `account_type` (`PRIVATE`/`SHARED`) |
| `POST /api/v3.1/connected_accounts` | Retired **for Composio-managed OAuth** (`400` from 2026-07-03, now past); still valid for custom auth configs and non-OAuth schemes |
| `POST /api/v3.1/tools/execute/{tool_slug}` | Current; body takes `connected_account_id`, `user_id`, `version` (defaults to latest). Our client sends `version:'latest'` |
| Version parameter placement | `version` is a **body** field for execute and a **query** field for `GET /tools/{slug}` — the client only uses the body form, which matches |
| Auth | `x-api-key` header (or `x-user-api-key`); the client never writes the key into a URL |
| `GET /connected_accounts?user_ids=` | Used by `listConnections`, and results are filtered again by `userId === uid`. **Not confirmed** against the endpoint reference in this phase: if the field name differs, the local filter still prevents cross-user exposure but the call could return another user's rows to be discarded, or nothing at all. Verify on the first live call |

## 5. Honest summary

- Implemented and unit-tested: HTTP contract, uid scoping, ownership checks on revoke, error mapping, fail-closed configuration.
- Corrected against current provider documentation: the OAuth initiation endpoint.
- **Not proven to work**: any interaction with the real Composio service.
- **Blocked in 3B.3 as well**: no `COMPOSIO_API_KEY` and no auth-config ids exist in this environment, so no live OAuth, status poll, execution or revoke was attempted. The `user_ids` query parameter of `GET /connected_accounts` is the one contract detail that documentation reading did not settle; it is the first thing to check on a live call.
