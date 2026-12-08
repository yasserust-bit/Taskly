# Taskly — Voice Implementation Status

**Status: NOT IMPLEMENTED. Session lifecycle only.** No microphone capture, no realtime audio, no playback, no transcription, no barge-in exists in this repository. Nothing in this document should be read as a claim that voice works.

## 1. What actually exists today

| Piece | File | What it does |
| --- | --- | --- |
| Session registry | `src/agent/voice.js` | Creates an in-memory record `{sessionId, userId, provider, mode, createdAtMs, expiresAtMs, status}`, enforces uid ownership and an expiry (`VOICE_MAX_SESSION_MINUTES`, default 10) |
| HTTP route | `server.js` `POST /api/voice/session` | `requireAuth` + `rateLimitAi`, per-user concurrency cap (`VOICE_MAX_CONCURRENT_SESSIONS`, default 2), records an honest `usage` row with `usageSource: 'unavailable'` |
| Provider status | `src/agent/provider-config.js` | Reports whether `GEMINI_API_KEY` / `AZURE_SPEECH_KEY` are configured |
| Tests | `tests/agent/phase3b-voice-session.test.js` | 4 mocked tests: creation, uid isolation, expiry, close |

There is **no** WebSocket, no `ws` dependency, no Gemini Live client, no browser `getUserMedia`, no AudioWorklet, no PCM encoding, no VAD, no playback queue, no transcript store, and no tool-calling bridge from audio. `public/audio.js` is the existing web-audio helper for the focus timer, not a voice pipeline.

## 2. Verified provider facts (checked 2026-12-08)

Sources: `ai.google.dev/gemini-api/docs/live-api/*` and `docs.cloud.google.com/.../models/live-api`.

- **Transport:** stateful WebSocket. Server endpoint:
  `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent`
- **Auth:** API key as `?key=...` **or** an ephemeral token: `POST /v1beta/auth_tokens`, then
  `.../BidiGenerateContentConstrained?access_token={short-lived-token}`.
- **Audio formats:** input raw 16-bit PCM, 16 kHz, little-endian; output raw 16-bit PCM, 24 kHz, little-endian.
- **Models:** `gemini-3.8-live` (GA, recommended; native audio, transcription, VAD, tool use), `gemini-live-2.5-flash-native-audio` (GA), `gemini-3.1-flash-live-preview` (preview), `gemini-3.5-transcribe-live` (text only).
- **Function calling:** supported; the Live API does **not** auto-execute tools — the client must return `FunctionResponse` messages. Asynchronous (`NON_BLOCKING`) calling and interruption scheduling exist on current models.
- **Transcription:** input/output audio transcription must be enabled in the session config.

`provider-config.js` defaults `GEMINI_LIVE_MODEL` to `gemini-3.8-live`; `.env.example` must be updated to the same value (it still shows the older `gemini-2.0-flash-live-001`).

## 3. Concrete implementation plan

### 3.1 Browser capture (`public/voice.js`, new)

1. `navigator.mediaDevices.getUserMedia({audio:{channelCount:1, echoCancellation:true, noiseSuppression:true, autoGainControl:true}})` behind an explicit user gesture; handle `NotAllowedError`, `NotFoundError`, `NotReadableError` with Arabic messages.
2. `AudioContext({sampleRate: 16000})` → `AudioWorkletNode` (`public/pcm-worklet.js`) that buffers 128-sample frames, converts Float32 → Int16LE, and posts ~100 ms chunks.
3. Downsample when the device ignores 16 kHz (`OfflineAudioContext` or linear resampler) before encoding.
4. Stop tracks and close the context on hang-up; release the mic on `pagehide`.

### 3.2 Secure session establishment (server)

1. `POST /api/voice/session` keeps `requireAuth`, creates the session record (already exists) and now returns `{sessionId, expiresAtMs}` only. **No API key ever leaves the server.**
2. The server opens the upstream WebSocket itself (`ws` package) to `BidiGenerateContent?key=GEMINI_API_KEY`, sends the `setup` message (`model: models/gemini-3.8-live`, `responseModalities:['AUDIO']`, `speechConfig`, `systemInstruction`, `inputAudioTranscription`, `outputAudioTranscription`, `tools`).
3. The browser connects to the app's own WebSocket (`/ws/voice`), authenticated by the Firebase ID token in the first frame; the server binds the socket to `req.uid` and to a sessionId it created. One session per socket, server-side allowlist of what the client may send (`audio`, `end`, `tool_result`).
4. Optional later step: replace the server proxy with ephemeral tokens (`/v1beta/auth_tokens`) so audio never traverses the app server. Not before the proxy path is proven.

### 3.3 Audio in/out

- Client → server: binary frames (base64 in JSON or raw binary), forwarded as `realtimeInput.mediaChunks[{mimeType:'audio/pcm;rate=16000', data}]`.
- Server → client: `serverContent.modelTurn.parts[].inlineData` (base64 PCM 24 kHz) → client decodes Int16 → Float32 → `AudioBufferSourceNode` queue with a small jitter buffer; drop on barge-in.

### 3.4 Egyptian Arabic conversation

- `systemInstruction` written in Egyptian Arabic with an explicit tone rule (like the planner prompt), plus a `speechConfig.voiceConfig` chosen for Arabic.
- Prompt must forbid inventing tool results and require the same tool-only contract the text agent uses.

### 3.5 Barge-in / interruption

- Local VAD (RMS threshold + hangover) on the mic stream: when the user speaks while the model is playing, stop the playback queue immediately, send `activityStart`/`activityEnd`, and discard queued audio for that turn.
- Server side: honour `serverContent.interrupted` by clearing the client queue.

### 3.6 Transcription

- Enable `inputAudioTranscription` and `outputAudioTranscription`; persist final user/assistant text into the existing conversation store (`appendMessage`), so voice turns appear in the same history as text turns.

### 3.7 Tool calling through the existing Agent Core

- Advertise the **same registry catalog** (`registry.list()`) as function declarations; the Live model returns `toolCall` → server routes it through `registry.validateCall(...)` with `uid` from the socket, not from the model.
- Read tools execute directly; **write tools must never execute from audio**. A write intent returns an approval request to the UI (same `agentApprovals` flow), and audio only reports "محتاج موافقة".
- Send `FunctionResponse` back; never let the model supply identity fields.

### 3.8 Expiration and reconnect

- Session TTL from `expiresAtMs`; server closes the upstream socket at `expiresAtMs - 5s`, sends a `session_expiring` frame, and the client offers "متابعة" by creating a new session (audio context and mic stay warm).
- Reconnect with capped backoff (1s/2s/4s, max 3), each time with a **new** session id; audio during the gap is dropped, not buffered.

### 3.9 Usage tracking

- Record `audioInputMs` / `audioOutputMs` from measured frame counts with `usageSource: 'estimated'` and `estimateNotes`, or `provider_reported` if the provider reports `usageMetadata`. Feed `evaluateQuota` (`maxVoiceMinutesPerDay`); refuse a new session when the daily limit is reached.

## 3.10 Phase 3B.3 re-verification (2026-12-08)

Provider documentation was re-read this phase; nothing below changes the "not implemented" status.

| Item | Verified fact | Consequence |
| --- | --- | --- |
| Model | `gemini-3.8-live` is **GA** and documented as the recommended low-latency voice model (native audio, transcription, VAD, tool use). `provider-config.js` already defaults to it | The configured id is current — an id existing is still not proof the key has access |
| WebSocket | `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent` | Unchanged |
| Ephemeral tokens | `POST /v1beta/auth_tokens` (`uses`, `expireTime`, `newSessionExpireTime`), consumed via `BidiGenerateContentConstrained?access_token=` | Unchanged; a session must reconnect with `sessionResumption` about every 10 minutes |
| Audio formats | input 16-bit PCM 16 kHz LE; output 16-bit PCM 24 kHz LE | Unchanged |
| OpenAI realtime | `gpt-4o-realtime-preview` is **shut down** (all snapshots). Current ids are `gpt-realtime`, `gpt-realtime-2.1`, … | **Fixed in this phase:** `POST /api/ai/voice/token` now uses `OPENAI_REALTIME_MODEL` (default `gpt-realtime-2.1`) instead of the retired model |
| OpenAI endpoint | Current docs create short-lived secrets with `POST /v1/realtime/client_secrets`; `POST /v1/realtime/sessions` is still documented | The route still uses `/realtime/sessions`. Migrate when voice work starts — not changed in this hardening phase |

### Readiness checklist (all items still missing unless stated)

| # | Requirement | State |
| --- | --- | --- |
| 1 | Session lifecycle | **Exists** — in-memory record, uid ownership, TTL, concurrency cap |
| 2 | Authentication model | **Exists** — Firebase ID token → `req.uid`; server-side only |
| 3 | Provider configuration | **Exists** — `provider-config.js`, `GEMINI_LIVE_MODEL` default `gemini-3.8-live` |
| 4 | Browser audio pipeline | **Missing** — no `public/voice.js`, no AudioWorklet |
| 5 | WebSocket / realtime transport | **Missing** — no `ws` dependency, no `/ws/voice` route |
| 6 | Microphone capture | **Missing** — no `getUserMedia` in any file |
| 7 | Audio output / playback | **Missing** — no PCM decode or playback queue |
| 8 | Transcription | **Missing** — `inputAudioTranscription` was never requested |
| 9 | VAD / interruption | **Missing** |
| 10 | Reconnect / expiry behaviour | **Partial** — server-side `expiresAtMs` exists; no client reconnect, no resumption |
| 11 | Agent Core tool bridge | **Missing** — nothing maps Live `toolCall` to `registry.validateCall` |
| 12 | Realtime usage accounting | **Partial** — a session is recorded honestly as `usageSource:'unavailable'`; no audio duration or token numbers exist |

A permanent API key must never be sent to the browser: the plan in §3.2 keeps the socket server-side (or issues an ephemeral constrained token), and voice must reuse `registry`, `approvals` and `verifyStep` so audio cannot bypass the text agent's UID, permissions, approval or verification rules.

## 4. Blockers and required decisions

1. **Provider key**: `GEMINI_API_KEY` is present in this environment, but no Live-API call has been made from this repo; capacity and quota on that key are unverified.
2. **No WebSocket dependency** is installed; adding `ws` is required for the server proxy.
3. **No browser audio E2E harness**: microphone input cannot be exercised by the current preview bridge; testing requires a virtual audio device or a recorded PCM fixture replayed into the pipeline.
4. **Billing/quota**: a Live session bills per audio token; the daily voice limit must be confirmed with the owner before enabling.
5. **Not implemented, not started**: everything in §3 (items 1–3 exist, 10 and 12 are partial). `POST /api/voice/session` today only mints a record.
6. **No microphone in the test environment**: the browser automation host used in Phase 3B.3 cannot deliver mouse or audio-device input, so even a completed pipeline would need a recorded PCM fixture replayed server-side before it could be called tested.
