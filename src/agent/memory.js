'use strict';

const { AgentError } = require('./errors');
const COLL = 'agentMemories';

function createMemoryStore(getDb) {
  const db = () => { const h = getDb ? getDb() : null; if (!h) throw new AgentError('AGENT_INTERNAL', 'Firestore not initialized'); return h; };
  return {
    async list(uid, limit = 100) {
      // Single-field filter + in-memory ordering: no composite index to deploy.
      const cap = Math.min(200, Math.max(1, limit));
      const snap = await db().collection(COLL).where('userId', '==', uid).limit(200).get();
      return snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
        .slice(0, cap);
    },
    async create(uid, { type = 'preference', content, source = 'user' }) {
      if (!content || !String(content).trim()) throw new AgentError('AGENT_INVALID_REQUEST', 'محتوى الذاكرة مطلوب.');
      const id = `${uid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const doc = { id, userId: uid, type: String(type).slice(0, 40), content: String(content).trim().slice(0, 2000), source: String(source).slice(0, 40), createdAtMs: Date.now() };
      await db().collection(COLL).doc(id).set(doc);
      return doc;
    },
    async remove(uid, id) {
      const snap = await db().collection(COLL).doc(id).get();
      if (!snap.exists || snap.data().userId !== uid) throw new AgentError('AGENT_NOT_FOUND', 'الذاكرة غير موجودة.');
      await db().collection(COLL).doc(id).delete();
    }
  };
}

module.exports = { createMemoryStore };