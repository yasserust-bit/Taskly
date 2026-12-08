# Voice Engine

## Status
IMPLEMENTED_BUT_NOT_LIVE_TESTED (backend session manager + provider status). Gemini Live native audio-to-audio requires GEMINI_API_KEY and a verified model id; OpenAI Realtime requires OPENAI_API_KEY.

## Endpoints
- POST /api/voice/session (creates session, returns providerStatus)
- GET /api/voice/session/:id
- POST /api/voice/session/:id/close

## Audio pipeline
Frontend captures microphone at 16kHz PCM; streams chunks to provider; plays back 24kHz output. Interruption cancels queued playback. Resources released on close. Not fully wired in this iteration; frontend uses text fallback when provider unavailable.

## Egyptian Arabic
Primary provider Gemini Live. Model configurable via GEMINI_LIVE_MODEL. Fallback Azure Speech (ar-EG) configurable via AZURE_* vars. App reports active provider honestly via /api/agent/provider-status.