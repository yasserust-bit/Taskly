# Taskly Agent Architecture

## Overview
Taskly Agent Core is a server-side, Firebase-UID-scoped agent system. Phase 3A delivered read-only planning/execution/verification. Phase 3B adds write tools gated by approvals, conversations, memory, voice sessions, and integration adapters.

## Components
- Tool Registry (`src/agent/tools/registry.js`): single gate; validates definitions and calls.
- Read tools (`src/agent/tools/read-tools.js`), Write tools (`src/agent/tools/write-tools.js`).
- Planner (`src/agent/planner.js`): structured JSON plans, one repair attempt.
- Executor (`src/agent/executor.js`): sequential execution, timeouts, cancellation, verification.
- Verifier (`src/agent/verifier.js`): output schema + backend cross-check.
- Run store: Firestore (`src/agent/runs/firestore-run-store.js`) / memory (tests).
- Approval service (`src/agent/approvals.js`) + Firestore approval store.
- Conversations (`src/agent/conversations.js`), Memory (`src/agent/memory.js`).
- Voice session manager (`src/agent/voice.js`).
- Integration manager (`src/agent/integrations.js`).
- Context manager (`src/agent/context.js`).
- Provider config (`src/agent/provider-config.js`).

## Data flow
UI → Firebase Auth → Express (requireAuth) → Agent Service → Planner → Executor (reads auto; writes require approval) → Firestore.

## Security
- UID only from verified Firebase token (req.uid).
- Model cannot supply identity fields.
- Write execution disabled unless AGENT_WRITE_TOOLS_ENABLED=true and approval secret configured.
- Approvals bound to user, run, plan hash, step, args; single-use, expiring.
- Secrets redacted in run traces.