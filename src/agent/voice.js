'use strict';

const { AgentError } = require('./errors');
const crypto = require('node:crypto');

function createVoiceSessionManager({ clock = Date } = {}) {
  const sessions = new Map();
  return {
    create({ uid, provider = 'auto', mode = 'text' }) {
      const id = crypto.randomUUID();
      const now = clock.now();
      const maxMs = (Number(process.env.VOICE_MAX_SESSION_MINUTES) || 10) * 60 * 1000;
      const rec = { sessionId: id, userId: uid, provider, mode, createdAtMs: now, expiresAtMs: now + maxMs, status: 'created' };
      sessions.set(id, rec);
      return rec;
    },
    get(sessionId, uid) {
      const s = sessions.get(sessionId);
      if (!s || s.userId !== uid) throw new AgentError('AGENT_NOT_FOUND', 'جلسة الصوت غير موجودة.');
      if (s.expiresAtMs <= clock.now()) { s.status = 'expired'; throw new AgentError('AGENT_APPROVAL_EXPIRED', 'انتهت صلاحية جلسة الصوت.'); }
      return { ...s };
    },
    close(sessionId, uid) {
      const s = sessions.get(sessionId);
      if (s && s.userId === uid) { s.status = 'closed'; sessions.delete(sessionId); }
      return { closed: true };
    },
    listForUser(uid) {
      return Array.from(sessions.values()).filter(s => s.userId === uid).map(s => ({ ...s }));
    }
  };
}

module.exports = { createVoiceSessionManager };