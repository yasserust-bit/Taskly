'use strict';

/**
 * context.js — Assembles bounded, relevance-filtered context for an agent request.
 *
 * Memory is untrusted data: it is only ever placed in the `memories` data slot,
 * never concatenated into instructions, it is length-capped, and anything that
 * looks like a credential or secret is excluded from the model context entirely.
 */

const SENSITIVE_PATTERNS = [
  /\bpassword\b/i,
  /\bpasscode\b/i,
  /\bapi[\s_-]?key\b/i,
  /\bsecret\b/i,
  /\baccess[\s_-]?token\b/i,
  /\brefresh[\s_-]?token\b/i,
  /\bbearer\s+[a-z0-9._-]{10,}/i,
  /\bsk-[a-z0-9_-]{10,}/i,
  /\b(?:cvv|ssn|iban)\b/i,
  /\b\d{16}\b/
];

function isSensitiveContent(text) {
  const value = String(text || '');
  return SENSITIVE_PATTERNS.some(re => re.test(value));
}

function tokenize(text) {
  const words = String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return new Set(words.filter(w => w.length >= 3));
}

/**
 * Pick the most relevant memories for a request.
 * Sensitive content is dropped even if it matches; ties break deterministically.
 */
function selectRelevantMemories(memories, request, max = 8) {
  const requestTokens = tokenize(request);
  const scored = [];
  for (const memory of Array.isArray(memories) ? memories : []) {
    const content = String(memory && memory.content ? memory.content : '');
    if (!content.trim()) continue;
    if (isSensitiveContent(content)) continue;
    const tokens = tokenize(content);
    let score = 0;
    for (const token of tokens) if (requestTokens.has(token)) score++;
    scored.push({ memory, score, at: Number(memory.createdAtMs) || 0 });
  }
  scored.sort((a, b) => (b.score - a.score) || (b.at - a.at));
  return scored.slice(0, Math.max(0, max)).map(s => s.memory);
}

function buildContext({ uid, request, conversation, memories = [], tasklyData = {}, previousRun = null }) {
  const maxMemories = 8;
  const maxMessages = 12;
  return {
    uid,
    request: String(request || '').slice(0, 2000),
    conversation: conversation ? {
      id: conversation.id,
      title: conversation.title,
      messages: (conversation.messages || []).slice(-maxMessages).map(m => ({
        role: m.role,
        content: String(m.content || '').slice(0, 1000)
      }))
    } : null,
    memories: selectRelevantMemories(memories, request, maxMemories).map(m => ({
      type: String(m.type || '').slice(0, 40),
      content: String(m.content || '').slice(0, 500)
    })),
    tasklyData: tasklyData || {},
    previousRun: previousRun ? { runId: previousRun.runId, status: previousRun.status, planHash: previousRun.planHash } : null
  };
}

module.exports = { buildContext, selectRelevantMemories, isSensitiveContent };
