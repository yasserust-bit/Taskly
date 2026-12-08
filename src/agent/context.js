'use strict';

/**
 * context.js — Assembles bounded context for an agent request.
 */
function buildContext({ uid, request, conversation, memories = [], tasklyData = {}, previousRun = null }) {
  const maxMemories = 8;
  const maxMessages = 12;
  return {
    uid,
    request: String(request || '').slice(0, 2000),
    conversation: conversation ? {
      id: conversation.id,
      title: conversation.title,
      messages: (conversation.messages || []).slice(-maxMessages).map(m => ({ role: m.role, content: String(m.content || '').slice(0, 1000) }))
    } : null,
    memories: (memories || []).slice(0, maxMemories).map(m => ({ type: m.type, content: String(m.content || '').slice(0, 500) })),
    tasklyData: tasklyData || {},
    previousRun: previousRun ? { runId: previousRun.runId, status: previousRun.status, planHash: previousRun.planHash } : null
  };
}

module.exports = { buildContext };