# Agent Security

- UID from verified Firebase ID token only.
- Cross-user isolation enforced in run store and data source.
- Identity injection rejected at registry and planner.
- Write execution disabled by default.
- Approvals: user/run/plan-hash/step/args bound, expiring, single-use, atomic consume.
- Secrets redacted in traces; never committed.
- Firestore rules deny client access to agentRuns/agentApprovals/agentConversations/agentMemories.