'use strict';

/**
 * approvals.js — Approval architecture for future write tools (NOT activated).
 *
 * Design goals, all enforced here:
 *   bound to the authenticated user .... payload.userId + HMAC + store check
 *   bound to the stored plan .......... payload.planHash (execution-relevant hash)
 *   bound to the exact step arguments .. payload.argsHash
 *   time-limited ..................... payload.expiresAtMs, checked at consume time
 *   single-use ....................... atomic store.consume(); replay -> AGENT_APPROVAL_USED
 *   replay / duplicate execution ...... same atomic consume guard
 *   modified plan requires new approval  planHash / stepId / toolId / argsHash compare
 *   read cannot become write ......... approvals are only issued for scope==="write"
 *                                       and consumption re-checks the tool's scope
 *
 * Phase 3A ships the model and its tests only. No HTTP route mints or consumes a
 * token, so production write execution remains impossible.
 */

const crypto = require('node:crypto');
const { AgentError } = require('./errors');
const { hashOf, hmacHex, safeEqualHex, stableStringify } = require('./util');

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MIN_TTL_MS = 30 * 1000;
const MAX_TTL_MS = 15 * 60 * 1000;

function encodePayload(payload) {
  return Buffer.from(stableStringify(payload), 'utf8').toString('base64url');
}

function decodePayload(encoded) {
  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch (_) {
    return null;
  }
}

function createMemoryApprovalStore() {
  const rows = new Map();
  return {
    async create(record) {
      if (rows.has(record.approvalId)) throw new AgentError('AGENT_APPROVAL_INVALID', 'معرّف موافقة مكرر.');
      rows.set(record.approvalId, { ...record });
      return { ...record };
    },
    async get(approvalId) {
      const row = rows.get(approvalId);
      return row ? { ...row } : null;
    },
    /** Atomic compare-and-set: exactly one caller can win. */
    async consume(approvalId, { uid, nowMs }) {
      const row = rows.get(approvalId);
      if (!row || row.userId !== uid) return false;
      if (row.usedAtMs) return false;
      if (row.expiresAtMs <= nowMs) return false;
      row.usedAtMs = nowMs;
      return true;
    },
    _rows() { return Array.from(rows.values()).map(r => ({ ...r })); }
  };
}

function createApprovalService({ store, secret, ttlMs = DEFAULT_TTL_MS, clock = Date } = {}) {
  if (!store) throw new AgentError('AGENT_INTERNAL', 'approval service requires a store');
  const ttl = Math.max(MIN_TTL_MS, Math.min(MAX_TTL_MS, Number(ttlMs) || DEFAULT_TTL_MS));

  function requireSecret() {
    const value = String(secret || '').trim();
    if (value.length < 32) throw new AgentError('AGENT_APPROVAL_NOT_CONFIGURED', 'مفتاح الموافقات غير مُعدّ على السيرفر.');
    return value;
  }

  return {
    ttlMs: ttl,

    /**
     * Mint a single-use approval token for one write step of one stored plan.
     * @param {{uid: string, runId: string, planHash: string, step: object, tool: object}} input
     */
    async requestApproval({ uid, runId, planHash, step, tool }) {
      if (!uid) throw new AgentError('AGENT_INVALID_REQUEST', 'غياب هوية المستخدم.');
      if (!tool || tool.scope !== 'write') {
        throw new AgentError('AGENT_INVALID_REQUEST', 'الموافقات تُطلب فقط لأدوات الكتابة.');
      }
      requireSecret();

      const nowMs = clock.now();
      const approvalId = crypto.randomUUID();
      const payload = {
        v: 1,
        approvalId,
        userId: uid,
        runId: String(runId || ''),
        planHash: String(planHash || ''),
        stepId: String(step.stepId || ''),
        toolId: String(step.toolId || ''),
        argsHash: hashOf(step.arguments || {}),
        scope: tool.scope,
        issuedAtMs: nowMs,
        expiresAtMs: nowMs + ttl,
        nonce: crypto.randomBytes(16).toString('hex')
      };

      const body = encodePayload(payload);
      const token = `${body}.${hmacHex(requireSecret(), body)}`;
      await store.create({ ...payload, status: 'pending', usedAtMs: null, createdAtMs: nowMs });
      return { approvalId, token, expiresAtMs: payload.expiresAtMs, scope: tool.scope };
    },

    /**
     * Atomically consume an approval. Throws on any mismatch; never returns a
     * token to a second caller.
     * @param {{uid: string, token: string, runId: string, planHash: string, step: object, tool: object}} input
     */
    async consumeApproval({ uid, token, runId, planHash, step, tool }) {
      const key = requireSecret();
      const raw = String(token || '');
      const dot = raw.lastIndexOf('.');
      if (dot <= 0) throw new AgentError('AGENT_APPROVAL_INVALID', 'رمز الموافقة غير صالح.');

      const body = raw.slice(0, dot);
      const signature = raw.slice(dot + 1);
      if (!safeEqualHex(hmacHex(key, body), signature)) {
        throw new AgentError('AGENT_APPROVAL_INVALID', 'توقيع الموافقة غير صالح.');
      }

      const payload = decodePayload(body);
      if (!payload || payload.v !== 1) throw new AgentError('AGENT_APPROVAL_INVALID', 'محتوى الموافقة غير صالح.');
      if (payload.userId !== uid) throw new AgentError('AGENT_APPROVAL_INVALID', 'الموافقة تخص مستخدمًا آخر.');
      if (payload.scope !== 'write' || !tool || tool.scope !== 'write') {
        throw new AgentError('AGENT_APPROVAL_INVALID', 'لا يمكن استخدام موافقة الكتابة لخطوة قراءة.');
      }
      if (payload.runId !== String(runId || '') || payload.planHash !== String(planHash || '')) {
        throw new AgentError('AGENT_APPROVAL_INVALID', 'الموافقة لا تطابق الخطة المخزّنة؛ يلزم اعتماد جديد.');
      }
      if (payload.stepId !== String(step.stepId || '') || payload.toolId !== String(step.toolId || '')) {
        throw new AgentError('AGENT_APPROVAL_INVALID', 'الموافقة لا تطابق الخطوة المطلوبة.');
      }
      if (payload.argsHash !== hashOf(step.arguments || {})) {
        throw new AgentError('AGENT_APPROVAL_INVALID', 'تغيّرت معاملات الخطوة؛ يلزم اعتماد جديد.');
      }

      const nowMs = clock.now();
      if (Number(payload.expiresAtMs) <= nowMs) throw new AgentError('AGENT_APPROVAL_EXPIRED', 'انتهت صلاحية الموافقة.');

      const won = await store.consume(payload.approvalId, { uid, nowMs });
      if (!won) throw new AgentError('AGENT_APPROVAL_USED', 'تم استخدام هذه الموافقة بالفعل.');

      return { approvalId: payload.approvalId, consumedAtMs: nowMs, stepId: payload.stepId, toolId: payload.toolId };
    }
  };
}

module.exports = { createApprovalService, createMemoryApprovalStore, DEFAULT_TTL_MS, MIN_TTL_MS, MAX_TTL_MS };
