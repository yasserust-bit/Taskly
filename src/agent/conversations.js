'use strict';

const { AgentError } = require('./errors');
const COLL = 'agentConversations';
const MSGS = 'messages';

function createConversationStore(getDb) {
  const db = () => { const h = getDb ? getDb() : null; if (!h) throw new AgentError('AGENT_INTERNAL', 'Firestore not initialized'); return h; };
  return {
    async list(uid, limit = 50) {
      // Filter on userId only (single-field index) and order in memory, so the
      // endpoint works without a deployed composite index.
      const cap = Math.min(100, Math.max(1, limit));
      const snap = await db().collection(COLL).where('userId', '==', uid).limit(100).get();
      return snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0))
        .slice(0, cap);
    },
    async create(uid, { title = 'محادثة جديدة', metadata = {} } = {}) {
      const id = `${uid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const now = Date.now();
      const doc = { id, userId: uid, title: String(title).slice(0, 120), createdAtMs: now, updatedAtMs: now, messageCount: 0, metadata };
      await db().collection(COLL).doc(id).set(doc);
      return doc;
    },
    async get(uid, id) {
      const snap = await db().collection(COLL).doc(id).get();
      if (!snap.exists || snap.data().userId !== uid) throw new AgentError('AGENT_NOT_FOUND', 'المحادثة غير موجودة.');
      const msgs = await db().collection(COLL).doc(id).collection(MSGS).orderBy('createdAtMs', 'asc').limit(500).get();
      return { ...snap.data(), messages: msgs.docs.map(d => ({ id: d.id, ...d.data() })) };
    },
    async appendMessage(uid, id, msg) {
      await this.get(uid, id); // ownership
      const now = Date.now();
      // Bound every field: a message document must stay far below Firestore's
      // 1 MiB document limit, and message content is untrusted client input.
      const content = String((msg && msg.content) || '').slice(0, 8000);
      if (!content.trim()) throw new AgentError('AGENT_INVALID_REQUEST', 'نص الرسالة مطلوب.');
      const role = ['user', 'assistant', 'system', 'tool'].includes(msg && msg.role) ? msg.role : 'user';
      const ref = db().collection(COLL).doc(id).collection(MSGS).doc();
      await ref.set({
        id: ref.id,
        role,
        content,
        runId: msg && msg.runId ? String(msg.runId).slice(0, 120) : null,
        toolCalls: msg && msg.toolCalls ? msg.toolCalls : null,
        createdAtMs: now
      });
      await db().collection(COLL).doc(id).set({ updatedAtMs: now, messageCount: (await db().collection(COLL).doc(id).collection(MSGS).count().get()).data().count }, { merge: true });
      return ref.id;
    },
    async rename(uid, id, title) {
      await this.get(uid, id);
      await db().collection(COLL).doc(id).update({ title: String(title).slice(0, 120), updatedAtMs: Date.now() });
    },
    async remove(uid, id) {
      await this.get(uid, id);
      const msgs = await db().collection(COLL).doc(id).collection(MSGS).get();
      const batch = db().batch();
      msgs.docs.forEach(d => batch.delete(d.ref));
      batch.delete(db().collection(COLL).doc(id));
      await batch.commit();
    }
  };
}

module.exports = { createConversationStore };