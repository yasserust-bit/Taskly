'use strict';

/**
 * write-tools.js — Phase 3B write tool catalog.
 *
 * Every write tool:
 *  - declares scope: 'write', requiresApproval: true
 *  - validates arguments against a strict schema
 *  - delegates to the injected dataSource (UID-scoped)
 *  - carries a verify() that re-reads backend state
 *
 * Write execution is gated by the registry's writeExecutionEnabled flag AND by
 * an explicit approval token consumed by the executor. Tools never approve
 * themselves.
 */

const { AgentError } = require('../errors');

/** Backend-comparison equality for verification: strings are compared trimmed. */
function sameValue(stored, requested) {
  if (requested === null) return stored === null || stored === undefined;
  if (typeof requested === 'string') return String(stored ?? '').trim() === requested.trim();
  if (typeof requested === 'number') return Number(stored) === requested;
  return stored === requested;
}

function buildWriteTools({ dataSource, clock = Date }) {
  if (!dataSource) throw new AgentError('AGENT_INTERNAL', 'write tools require a dataSource');

  return [
    {
      id: 'create_task',
      name: 'إنشاء مهمة',
      description: 'ينشئ مهمة جديدة للطالب. كتابة — تتطلب موافقة صريحة.',
      scope: 'write', requiresApproval: true, permissions: ['write:tasks'], timeoutMs: 8000,
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['title'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 140 },
          subjectId: { type: ['string', 'null'], maxLength: 64 },
          due: { type: 'string', format: 'date' },
          importance: { type: 'integer', minimum: 1, maximum: 3 },
          est: { type: 'integer', minimum: 5, maximum: 1440 },
          notes: { type: 'string', maxLength: 1000 }
        }
      },
      outputSchema: {
        type: 'object', additionalProperties: false, required: ['id', 'title'],
        properties: { id: { type: 'string', maxLength: 64 }, title: { type: 'string', maxLength: 140 } }
      },
      async handler(args, ctx) {
        const doc = await dataSource.createTask(ctx.uid, {
          title: args.title, subjectId: args.subjectId || null, due: args.due,
          importance: args.importance, est: args.est, notes: args.notes
        });
        return { id: doc.id, title: doc.title };
      },
      async verify(args, output, ctx) {
        const tasks = await dataSource.getTasks(ctx.uid);
        const found = tasks.find(t => t.id === output.id);
        return { verified: Boolean(found && found.title === args.title), checks: [{ name: 'task_exists_after_write', ok: Boolean(found) }] };
      }
    },
    {
      id: 'create_subject',
      name: 'إنشاء مادة',
      description: 'ينشئ مادة دراسية جديدة للطالب. كتابة — تتطلب موافقة صريحة.',
      scope: 'write', requiresApproval: true, permissions: ['write:subjects'], timeoutMs: 8000,
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['name'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 60 },
          code: { type: 'string', maxLength: 20 },
          teacher: { type: 'string', maxLength: 50 },
          weekly: { type: 'integer', minimum: 0, maximum: 40 },
          isHeavy: { type: 'boolean' }
        }
      },
      outputSchema: {
        type: 'object', additionalProperties: false, required: ['id', 'name'],
        properties: { id: { type: 'string', maxLength: 64 }, name: { type: 'string', maxLength: 60 } }
      },
      async handler(args, ctx) {
        const doc = await dataSource.createSubject(ctx.uid, {
          name: args.name, code: args.code, teacher: args.teacher, weekly: args.weekly, isHeavy: args.isHeavy
        });
        return { id: doc.id, name: doc.name };
      },
      async verify(args, output, ctx) {
        const list = await dataSource.getSubjects(ctx.uid);
        const found = list.find(s => s.id === output.id);
        return { verified: Boolean(found && found.name === args.name), checks: [{ name: 'subject_exists_after_write', ok: Boolean(found) }] };
      }
    },
    {
      id: 'update_task',
      name: 'تحديث مهمة',
      description: 'يحدّث حقول مهمة موجودة. كتابة — تتطلب موافقة صريحة.',
      scope: 'write', requiresApproval: true, permissions: ['write:tasks'], timeoutMs: 8000,
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['taskId'],
        properties: {
          taskId: { type: 'string', minLength: 1, maxLength: 64 },
          title: { type: 'string', minLength: 1, maxLength: 140 },
          due: { type: 'string', format: 'date' },
          notes: { type: 'string', maxLength: 1000 },
          subjectId: { type: ['string', 'null'], maxLength: 64 },
          importance: { type: 'integer', minimum: 1, maximum: 3 },
          est: { type: 'integer', minimum: 5, maximum: 1440 }
        }
      },
      outputSchema: {
        type: 'object', additionalProperties: false, required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } }
      },
      async handler(args, ctx) {
        const existing = await dataSource.getTasks(ctx.uid);
        if (!existing.some(t => t.id === args.taskId)) {
          throw new AgentError('AGENT_NOT_FOUND', 'المهمة غير موجودة.');
        }
        const data = {};
        if (args.title !== undefined) data.title = args.title;
        if (args.due !== undefined) data.due = args.due;
        if (args.notes !== undefined) data.notes = args.notes;
        if (args.subjectId !== undefined) data.subjectId = args.subjectId;
        if (args.importance !== undefined) data.importance = args.importance;
        if (args.est !== undefined) data.est = args.est;
        await dataSource.updateTask(ctx.uid, args.taskId, data);
        return { id: args.taskId };
      },
      async verify(args, output, ctx) {
        const tasks = await dataSource.getTasks(ctx.uid);
        const found = tasks.find(t => t.id === args.taskId);
        // Existence alone is not evidence: a silently ignored update would still
        // "verify". Every requested field must be readable in the stored document.
        const fields = ['title', 'due', 'notes', 'subjectId', 'importance', 'est'].filter(k => args[k] !== undefined);
        const mismatched = found
          ? fields.filter(k => !sameValue(found[k], args[k]))
          : fields;
        const applied = Boolean(found) && mismatched.length === 0;
        return {
          verified: applied,
          checks: [
            { name: 'task_exists_after_update', ok: Boolean(found) },
            { name: 'requested_fields_match_stored', ok: applied, ...(mismatched.length ? { detail: `mismatched: ${mismatched.join(', ')}` } : {}) }
          ]
        };
      }
    },
    {
      id: 'complete_task',
      name: 'إكمال مهمة',
      description: 'يحدد مهمة كمنجزة (idempotent). كتابة — تتطلب موافقة صريحة.',
      scope: 'write', requiresApproval: true, permissions: ['write:tasks'], timeoutMs: 8000,
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['taskId'],
        properties: { taskId: { type: 'string', minLength: 1, maxLength: 64 } }
      },
      outputSchema: {
        type: 'object', additionalProperties: false, required: ['id', 'done'],
        properties: { id: { type: 'string', maxLength: 64 }, done: { type: 'boolean' } }
      },
      async handler(args, ctx) {
        const tasks = await dataSource.getTasks(ctx.uid);
        const t = tasks.find(x => x.id === args.taskId);
        if (!t) throw new AgentError('AGENT_NOT_FOUND', 'المهمة غير موجودة.');
        if (!t.done) await dataSource.toggleTask(ctx.uid, args.taskId);
        return { id: args.taskId, done: true };
      },
      async verify(args, output, ctx) {
        const tasks = await dataSource.getTasks(ctx.uid);
        const t = tasks.find(x => x.id === args.taskId);
        return { verified: Boolean(t && t.done === true), checks: [{ name: 'task_done_after_complete', ok: Boolean(t && t.done === true) }] };
      }
    },
    {
      id: 'delete_task',
      name: 'حذف مهمة',
      description: 'يحذف مهمة. يتطلب confirm:true. كتابة — تتطلب موافقة صريحة.',
      scope: 'write', requiresApproval: true, permissions: ['write:tasks'], timeoutMs: 8000,
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['taskId', 'confirm'],
        properties: { taskId: { type: 'string', minLength: 1, maxLength: 64 }, confirm: { const: true } }
      },
      outputSchema: {
        type: 'object', additionalProperties: false, required: ['id', 'deleted'],
        properties: { id: { type: 'string', maxLength: 64 }, deleted: { type: 'boolean' } }
      },
      async handler(args, ctx) {
        const existing = await dataSource.getTasks(ctx.uid);
        if (!existing.some(t => t.id === args.taskId)) {
          throw new AgentError('AGENT_NOT_FOUND', 'المهمة غير موجودة.');
        }
        await dataSource.deleteTask(ctx.uid, args.taskId);
        return { id: args.taskId, deleted: true };
      },
      async verify(args, output, ctx) {
        const tasks = await dataSource.getTasks(ctx.uid);
        const found = tasks.find(t => t.id === args.taskId);
        return { verified: !found, checks: [{ name: 'task_absent_after_delete', ok: !found }] };
      }
    },
    {
      id: 'create_goal',
      name: 'إنشاء هدف يومي',
      description: 'ينشئ هدفًا يوميًا. كتابة — تتطلب موافقة صريحة.',
      scope: 'write', requiresApproval: true, permissions: ['write:tasks'], timeoutMs: 8000,
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['text'],
        properties: { text: { type: 'string', minLength: 1, maxLength: 100 }, date: { type: 'string', format: 'date' } }
      },
      outputSchema: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string', maxLength: 64 } } },
      async handler(args, ctx) {
        const doc = await dataSource.createDailyGoal(ctx.uid, args.date, args.text);
        return { id: doc.id };
      },
      async verify(args, output, ctx) {
        const goals = await dataSource.getDailyGoalsMap(ctx.uid);
        const all = Object.values(goals).flat();
        return { verified: all.some(g => g.id === output.id), checks: [{ name: 'goal_exists_after_write', ok: all.some(g => g.id === output.id) }] };
      }
    },
    {
      id: 'create_calendar_event',
      name: 'إنشاء حدث في التقويم',
      description: 'ينشئ حدثًا/محاضرة. كتابة — تتطلب موافقة صريحة.',
      scope: 'write', requiresApproval: true, permissions: ['write:schedule'], timeoutMs: 8000,
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['title', 'date'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 100 },
          date: { type: 'string', format: 'date' },
          time: { type: 'string', maxLength: 10 },
          end: { type: 'string', maxLength: 10 },
          type: { type: 'string', maxLength: 40 },
          subjectId: { type: ['string', 'null'], maxLength: 64 }
        }
      },
      outputSchema: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string', maxLength: 64 } } },
      async handler(args, ctx) {
        const doc = await dataSource.createEvent(ctx.uid, {
          title: args.title, date: args.date, time: args.time, end: args.end, type: args.type, subjectId: args.subjectId
        });
        return { id: doc.id };
      },
      async verify(args, output, ctx) {
        const events = await dataSource.getEvents(ctx.uid);
        return { verified: events.some(e => e.id === output.id), checks: [{ name: 'event_exists_after_write', ok: events.some(e => e.id === output.id) }] };
      }
    },
    {
      id: 'delete_calendar_event',
      name: 'حذف حدث من التقويم',
      description: 'يحذف حدثًا. يتطلب confirm:true. كتابة — تتطلب موافقة صريحة.',
      scope: 'write', requiresApproval: true, permissions: ['write:schedule'], timeoutMs: 8000,
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['eventId', 'confirm'],
        properties: { eventId: { type: 'string', minLength: 1, maxLength: 64 }, confirm: { const: true } }
      },
      outputSchema: { type: 'object', additionalProperties: false, required: ['id', 'deleted'], properties: { id: { type: 'string', maxLength: 64 }, deleted: { type: 'boolean' } } },
      async handler(args, ctx) {
        const existing = await dataSource.getEvents(ctx.uid);
        if (!existing.some(e => e.id === args.eventId)) {
          throw new AgentError('AGENT_NOT_FOUND', 'الحدث غير موجود.');
        }
        await dataSource.deleteEvent(ctx.uid, args.eventId);
        return { id: args.eventId, deleted: true };
      },
      async verify(args, output, ctx) {
        const events = await dataSource.getEvents(ctx.uid);
        return { verified: !events.some(e => e.id === args.eventId), checks: [{ name: 'event_absent_after_delete', ok: !events.some(e => e.id === args.eventId) }] };
      }
    },
    {
      id: 'add_study_session',
      name: 'تسجيل جلسة مذاكرة',
      description: 'يسجل جلسة مذاكرة يدوية. كتابة — تتطلب موافقة صريحة.',
      scope: 'write', requiresApproval: true, permissions: ['write:tasks'], timeoutMs: 8000,
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['minutes'],
        properties: {
          minutes: { type: 'integer', minimum: 1, maximum: 600 },
          subjectId: { type: ['string', 'null'], maxLength: 64 },
          taskId: { type: ['string', 'null'], maxLength: 64 },
          source: { type: 'string', maxLength: 40 }
        }
      },
      outputSchema: {
        type: 'object', additionalProperties: false, required: ['ok', 'id'],
        properties: { ok: { type: 'boolean' }, id: { type: ['string', 'null'], maxLength: 64 } }
      },
      async handler(args, ctx) {
        const doc = await dataSource.addManualSession(ctx.uid, { minutes: args.minutes, subjectId: args.subjectId, taskId: args.taskId, source: args.source || 'agent' });
        return { ok: true, id: doc && doc.id ? String(doc.id) : null };
      },
      async verify(args, output, ctx) {
        // Re-read the backend: a session only counts as recorded when the stored
        // document exists for this uid and carries the requested minutes.
        const sessions = await dataSource.getFocusSessions(ctx.uid);
        const found = output.id ? sessions.find(s => s.id === output.id) : null;
        const minutesOk = Boolean(found) && Number(found.minutes) === Number(args.minutes);
        return {
          verified: minutesOk,
          checks: [
            { name: 'session_exists_after_write', ok: Boolean(found) },
            { name: 'session_minutes_match', ok: minutesOk }
          ]
        };
      }
    }
  ];
}

module.exports = { buildWriteTools };
