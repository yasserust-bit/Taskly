# Taskly — Full-Stack Firebase Architecture & Technical Documentation

## 1. System Overview

Taskly is a student productivity and social learning platform built on:
- **Frontend**: Vanilla SPA (`public/index.html`, `public/app.js`, `public/audio.js`, `public/rtc.js`, `public/firebase-auth.js`) using the **Firebase Web SDK** for authentication (`GoogleAuthProvider`, Email/Password, Password Reset, persistent `onAuthStateChanged` sessions).
- **Backend**: Express + native WebSocket server (`server.js`, `ws-firebase.js`, `firebase-admin.js`, `firestore.js`, `ai.js`, `pdf.js`) running with **Firebase Admin SDK**.
- **Database**: **Cloud Firestore** (persistent across devices and sessions).
- **Storage**: **Firebase Storage** (profile pictures and optional user study files).
- **Secrets Isolation**: `FIREBASE_PRIVATE_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `YOUTUBE_API_KEY`, and `TURN_*` reside strictly in server environment variables and are never sent to the browser.

---

## 2. Cloud Firestore Data Model & Collections

| Collection | Document ID | Ownership / Access | Purpose & Key Fields |
| :--- | :--- | :--- | :--- |
| `users` | `{uid}` | Owner read; **Admin SDK write** | Private user profile & economy state (`uid`, `username`, `usernameLower`, `email`, `photoURL`, `displayName`, `major`, `uni`, `coins`, `studyMinutes`, `completedTasks`, `xp`, `level`, `demo`, `createdAtMs`, `createdAt`, `updatedAt`). |
| `usersPublic` | `{uid}` | Authenticated read; **Admin SDK write** | Non-PII public profile (`uid`, `username`, `usernameLower`, `displayName`, `photoURL`, `major`, `coins`, `studyMinutes`, `level`, `updatedAt`) used for Friends & Study Rooms without exposing private `email`. |
| `userSettings` | `{uid}` | Owner read/write | UI & timer preferences (`uid`, `theme`, `density`, `dailyHours`, `focusMin`, `breakMin`, `weekStart`, `soundEnabled`, `notifEnabled`, `vibrateEnabled`, `musicTrack`, `musicVolume`). |
| `subjects` | `{subjectId}` | Owner (`userId`) | Course metadata (`id`, `userId`, `name`, `code`, `teacher`, `mark`, `weekly`, `isHeavy`, `createdAtMs`, `createdAt`). Heavy subjects (Mathematics, Mechanics, Physics) automatically grant 60 coins per task. |
| `tasks` | `{taskId}` | Owner (`userId`); `rewarded` **server-only** | Assignments & deadlines (`id`, `userId`, `subjectId`, `title`, `due`, `importance`, `est`, `done`, `doneAt`, `notes`, `rewarded`, `created`, `createdAtMs`). |
| `exams` | `{examId}` | Owner (`userId`) | Upcoming exams & topic checklists (`id`, `userId`, `subjectId`, `title`, `date`, `time`, `place`, `topics`). |
| `events` | `{eventId}` | Owner (`userId`) | Calendar classes, study blocks, and timetable events (`id`, `userId`, `subjectId`, `title`, `date`, `time`, `end`, `type`). |
| `dailyGoals` | `{goalId}` | Owner (`userId`) | Per-date checklist goals (`id`, `userId`, `date`, `text`, `done`, `createdAt`). |
| `focusSessions` | `{sessionId}` | Owner read; **Admin SDK write** | Completed verified study sessions (`id`, `userId`, `subjectId`, `taskId`, `date`, `minutes`, `source`, `coinsEarned`, `ts`, `createdAt`). |
| `activeTimers` | `{uid}` | Owner read; **Admin SDK write** | Authoritative server-side timer session state (`id`, `userId`, `subjectId`, `taskId`, `mode`, `targetMinutes`, `startedAt`, `lastHeartbeat`, `awardedMinutes`, `watchSeconds`, `watchAwardedMinutes`, `active`) enabling reload recovery and anti-cheat clamping. |
| `focusLocks` | `{uid}_{YYYY-MM-DD}` | Owner (`userId`) | Strict focus-lock exit counter (`userId`, `date`, `used`, `active`). |
| `coinTransactions` | `{txId}` | Owner read; **Admin SDK write** | Immutable reward/spend ledger (`id`, `userId`, `type`, `amount`, `reason`, `refType`, `refId`, `status`, `createdAtMs`, `createdAt`). |
| `friendships` | `{minUid}_{maxUid}` | Participants (`userIds` array) read; **Admin SDK write** | Friend requests and accepted links (`id`, `userIds`, `requesterId`, `addresseeId`, `status`). |
| `studyRooms` | `{roomId}` | Authenticated read (`open`); **Admin SDK write** | Virtual study rooms (`id`, `code`, `title`, `subjectName`, `hostId`, `maxParticipants: 5`, `status`, `createdAtMs`, `endedAtMs`). |
| `roomParticipants` | `{roomId}_{uid}` | Authenticated read; **Admin SDK write** | Participation & interaction score (`roomId`, `userId`, `role`, `speakSeconds`, `messagesCount`, `questionsCount`, `quizPoints`, `totalScore`, `bonusAwarded`). |
| `roomQuizzes` | `{quizId}` + `/answers/{uid}_{qIndex}` | Authenticated read; **Admin SDK write** | Live room quizzes and per-user single-attempt answer records. |
| `storeItems` | `{itemId}` | Authenticated read; **Admin SDK write** | **Intentionally empty** (`[]`) until the Unity game & store items are added later. |
| `userInventory` | `{uid}_{itemId}` | Owner read; **Admin SDK write** | Future purchased skins/tickets/items collection (currently unused/empty). |
| `schedules` | `{scheduleId}` | Owner (`userId`) | Saved Smart Timetable outputs (`id`, `userId`, `title`, `explanation`, `schedule`, `createdAtMs`). |
| `uploadedDocuments` | `{docId}` | Owner (`userId`) | Extracted PDF document metadata & summaries (`id`, `userId`, `fileName`, `charCount`, `summary`, `storagePath`, `createdAtMs`). |
| `aiConversations` | `{msgId}` | Owner (`userId`) | Saved AI assistant chats, task plans, and PDF Q&A history (`id`, `userId`, `conversationId`, `kind`, `title`, `content`, `createdAtMs`). |

---

## 3. Server-Side Coin Economy & Anti-Cheat Guarantees

The browser **cannot** increment `coins`, `xp`, `studyMinutes`, or `completedTasks` directly:
1. **Task Completion**: `POST /api/tasks/:id/toggle` runs an atomic Firestore transaction (`db.runTransaction`). It inspects `task.rewarded`, checks the linked subject's `isHeavy` flag/name (`Mathematics`, `Mechanics`, `Physics`, etc.), awards **60 coins** (heavy) or **30 coins** (normal) **once**, sets `rewarded: true`, and appends a validated `coinTransactions` record.
2. **Focus Timer Verification**:
   - `POST /api/focus/start` records authoritative server wall-clock `startedAt`.
   - `POST /api/focus/heartbeat` checks `Math.floor((Date.now() - timer.startedAt) / 60000)` capped at `targetMinutes + 5` and awards **2 coins per verified minute** atomically (`awardedMinutes` prevents double counting).
   - `POST /api/focus/finish` clamps total duration to actual wall-clock elapsed time on the server, awards any remaining uncredited minutes, and writes to `focusSessions`.
   - Manual past session logging (`POST /api/sessions/manual`) records analytics minutes with **0 coins**.
3. **Store State**: `storeItems` has no seeded items and `POST /api/store/buy` returns HTTP `503` while empty — zero placeholder products or fake purchases exist.

---

## 4. Focus Rooms & WebRTC Requirements

- **Authentication**: WebSocket connections (`/ws?token=<firebaseIdToken>`) verify the Firebase ID token via `admin.auth().verifyIdToken()` before upgrading.
- **Capacity & Roles**: Enforces `maxParticipants <= 5`. Room creator joins as `teacher` (host controls mic permissions, kicks, room timer, quizzes, and room end); others join as `listener`.
- **Voice Audio (WebRTC)**: Mesh `RTCPeerConnection` audio signaling (`rtc-offer`, `rtc-answer`, `rtc-ice`) via `/ws`.
  - Default ICE config includes Google STUN (`stun.l.google.com:19302`).
  - **Production TURN Server**: Students behind symmetric NATs or strict campus firewalls require a TURN relay. Set `TURN_URL`, `TURN_USERNAME`, and `TURN_CREDENTIAL` in server `.env` (for example using Metered, Twilio NTS, or self-hosted `coturn`), and `/api/rtc/config` will serve those ICE servers to authenticated room peers.
- **Anti-Farming Score**: `speaking-tick` is throttled to >= 4.5s intervals, `room-chat` points require >= 6 characters and >= 6s cooldown, and `roomQuizzes` allow one submission per question per user.

---

## 5. AI Agents & Voice Architecture

- **LLM Provider Abstraction (`ai.js`)**: Supports Google Gemini (`GEMINI_API_KEY`), OpenAI (`OPENAI_API_KEY`), and Anthropic Claude (`ANTHROPIC_API_KEY`) behind authenticated, rate-limited endpoints (`/api/ai/*`).
- **YouTube Learning Agent**: Uses the LLM to refine educational search queries and queries the official **YouTube Data API v3** (`YOUTUBE_API_KEY`) with in-memory TTL caching (15 min) to conserve API quota. Never fabricates video results if `YOUTUBE_API_KEY` is missing.
- **Smart Timetable Agent**: Uses a deterministic constraint-based priority scheduler (`generateSchedule` in `ai.js`) weighing exam proximity, heavy subjects, open tasks, daily study caps, and existing calendar events, paired with an LLM explanation and saved to Firestore `schedules`.
- **Voice AI Agent (`POST /api/ai/voice/token`)**:
  - **OpenAI Realtime API**: Issues a short-lived ephemeral `client_secret` via `https://api.openai.com/v1/realtime/sessions` so `OPENAI_API_KEY` never reaches the browser. Requires OpenAI account billing with Realtime API enabled.
  - **Gemini Live API**: Requires `GEMINI_API_KEY` and Live Interactions API / ephemeral auth token provisioning (see `gemini-live-api-dev` / `@google/genai`).

---

## 6. Firebase Setup & Embarko Deployment Checklist

1. **Firebase Console Setup**:
   - Enable **Authentication** → **Email/Password** and **Google** providers.
   - Add `localhost` and your final `*.embarko.app` domain to **Authentication → Settings → Authorized domains** (domain only, no `https://` or port).
   - Create **Cloud Firestore** database and deploy `firestore.rules` and `firestore.indexes.json`:
     `npx -y firebase-tools@latest deploy --only firestore`
   - Enable **Firebase Storage** and deploy `storage.rules`:
     `npx -y firebase-tools@latest deploy --only storage`
2. **Environment Variables (`.env` locally or Embarko environment config — NEVER commit `.env`)**:
   - Copy `.env.example` to `.env` and populate `FIREBASE_*`, `GEMINI_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`, and `YOUTUBE_API_KEY`.
3. **Run Locally**:
   - `npm start` (binds to `0.0.0.0:${PORT:-3000}`).
4. **Embarko Deployment**:
   - `.embarkoignore` excludes `.env`, `node_modules/`, `data/`, and legacy SQLite files.
   - Configure the same environment variables in Embarko's environment/secrets settings and deploy (`package.json` uses `"start": "node server.js"` on Node >= 24).
