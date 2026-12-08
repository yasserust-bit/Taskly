'use strict';

const { AgentError } = require('../errors');

const APPROVALS = 'agentApprovals';

function createFirestoreApprovalStore(getDb) {
  const db = () => {
    const handle = getDb ? getDb() : null;
    if (!handle) throw new AgentError('AGENT_INTERNAL', 'Firestore is not initialized');
    return handle;
  };
  return {
    async create(record) {
      const ref = db().collection(APPROVALS).doc(record.approvalId);
      await ref.create(record);
      return { ...record };
    },
    async get(approvalId) {
      const snap = await db().collection(APPROVALS).doc(approvalId).get();
      return snap.exists ? { ...snap.data() } : null;
    },
    async consume(approvalId, { uid, nowMs }) {
      const ref = db().collection(APPROVALS).doc(approvalId);
      let won = false;
      await db().runTransaction(async t => {
        const snap = await t.get(ref);
        if (!snap.exists) { won = false; return; }
        const row = snap.data();
        if (row.userId !== uid) { won = false; return; }
        if (row.usedAtMs) { won = false; return; }
        if (row.expiresAtMs <= nowMs) { won = false; return; }
        t.update(ref, { usedAtMs: nowMs, status: 'used' });
        won = true;
      });
      return won;
    }
  };
}

module.exports = { createFirestoreApprovalStore };