# Agent Memory

User-scoped memory stored in `agentMemories`. Types: preference, study_preference, fact, goal_context, summary. Bounded retrieval (max 8). Review/delete via /api/agent/memories. Sensitive data not stored by default; memory never overrides security rules.