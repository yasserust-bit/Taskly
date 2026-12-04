'use strict';

/**
 * read-tools.js — Phase 3A read-only tool catalog.
 *
 * Every tool is a thin projection over the existing firestore.js data-access
 * layer (injected as `dataSource`). No business logic is duplicated: coins,
 * streaks and reward math stay in firestore.js; these tools only read and
 * reshape what the backend already owns.
 *
 * Each definition also carries a `verify(args, output, ctx)` function that
 * re-reads the backend and independently recomputes the answer. The verifier
 * compares both, so a model (or a partially stale read) can never make a step
 * look successful on its own claim.
 */

const { AgentError } = require('../errors');

const DAY_MS = 86_400_000;

function todayIso(clock = Date) {
  return new Date(clock.now()).toISOString().slice(0, 10);
}

function daysBetween(fromIso, toIso) {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / DAY_MS);
}

function addDaysIso(iso, days) {
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(t)) return iso;
  return new Date(t + days * DAY_MS).toISOString().slice(0, 10);
}

/* ── Shared projections (used by both the handler and its verifier) ── */

function selectTasks(tasks, args, today) {
  const status = args.status || 'open';
  const dueWithin = Number.isInteger(args.dueWithinDays) ? args.dueWithinDays : null;

  return tasks
    .filter(t => (status === 'all' ? true : status === 'done' ? t.done === true : t.done !== true))
    .filter(t => (args.subjectId ? t.subjectId === args.subjectId : true))
    .filter(t => {
      if (dueWithin === null) return true;
      if (!t.due) return false;
      const diff = daysBetween(today, String(t.due).slice(0, 10));
      return diff !== null && diff >= 0 && diff <= dueWithin;
    })
    .sort((a, b) => {
      const byDue = String(a.due || '').localeCompare(String(b.due || ''));
      if (byDue !== 0) return byDue;
      return (Number(b.importance) || 0) - (Number(a.importance) || 0);
    })
    .slice(0, args.limit || 50)
    .map(t => ({
      id: t.id,
      title: t.title || '',
      subjectId: t.subjectId || null,
      due: t.due || null,
      importance: Number(t.importance) || 1,
      estMinutes: Number(t.est) || 0,
      done: t.done === true,
      notes: String(t.notes || '').slice(0, 300)
    }));
}

function selectUpcomingExams(exams, args, today) {
  const daysAhead = Number.isInteger(args.daysAhead) ? args.daysAhead : 30;
  return exams
    .filter(e => e.date)
    .map(e => {
      const date = String(e.date).slice(0, 10);
      return { exam: e, date, daysUntil: daysBetween(today, date) };
    })
    .filter(x => x.daysUntil !== null && x.daysUntil >= 0 && x.daysUntil <= daysAhead)
    .sort((a, b) => a.daysUntil - b.daysUntil || String(a.exam.time || '').localeCompare(String(b.exam.time || '')))
    .slice(0, args.limit || 20)
    .map(x => {
      const topics = Array.isArray(x.exam.topics) ? x.exam.topics : [];
      return {
        id: x.exam.id,
        title: x.exam.title || '',
        subjectId: x.exam.subjectId || null,
        date: x.date,
        time: String(x.exam.time || ''),
        place: String(x.exam.place || ''),
        daysUntil: x.daysUntil,
        topicsCount: topics.length,
        topicsDone: topics.filter(t => t && t.d === true).length
      };
    });
}

function selectSchedule(events, schedules, args, today) {
  const days = Number.isInteger(args.days) ? args.days : 7;
  const until = addDaysIso(today, days);

  const upcoming = events
    .filter(e => e.date)
    .map(e => ({ event: e, date: String(e.date).slice(0, 10) }))
    .filter(x => x.date >= today && x.date <= until)
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.event.time || '').localeCompare(String(b.event.time || '')))
    .slice(0, 40)
    .map(x => ({
      id: x.event.id,
      title: x.event.title || '',
      subjectId: x.event.subjectId || null,
      date: x.date,
      startTime: String(x.event.time || ''),
      endTime: String(x.event.end || ''),
      type: String(x.event.type || 'lecture')
    }));

  const latest = (schedules || [])[0] || null;
  const savedSchedule = latest
    ? {
        id: latest.id,
        title: latest.title || '',
        createdAtMs: Number(latest.createdAtMs) || 0,
        slots: (Array.isArray(latest.schedule) ? latest.schedule : [])
          .filter(s => s && s.date && s.date >= today && s.date <= until)
          .slice(0, 60)
          .map(s => ({
            date: String(s.date),
            startTime: String(s.time || ''),
            endTime: String(s.endTime || ''),
            subjectId: s.subjectId || null,
            subjectName: String(s.subjectName || '')
          }))
      }
    : null;

  return { windowStart: today, windowEnd: until, events: upcoming, savedSchedule };
}

function computeStatistics({ tasks, sessions, subjects, user }, args, today) {
  const days = Number.isInteger(args.days) ? args.days : 7;
  const from = addDaysIso(today, -(days - 1));

  const windowSessions = sessions.filter(s => s.date && String(s.date).slice(0, 10) >= from && String(s.date).slice(0, 10) <= today);
  const totalMinutes = windowSessions.reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);

  const activeDates = new Set([
    ...windowSessions.map(s => String(s.date).slice(0, 10)),
    ...tasks.filter(t => t.done && t.doneAt).map(t => String(t.doneAt).slice(0, 10)).filter(d => d >= from && d <= today)
  ]);

  const minutesBySubject = new Map();
  for (const s of windowSessions) {
    const key = s.subjectId || 'unassigned';
    minutesBySubject.set(key, (minutesBySubject.get(key) || 0) + (Number(s.minutes) || 0));
  }
  const subjectNames = new Map(subjects.map(s => [s.id, s.name || '']));
  const perSubject = Array.from(minutesBySubject.entries())
    .map(([subjectId, minutes]) => ({
      subjectId: subjectId === 'unassigned' ? null : subjectId,
      subjectName: subjectNames.get(subjectId) || (subjectId === 'unassigned' ? 'غير مرتبط بمادة' : ''),
      minutes
    }))
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 12);

  const openTasks = tasks.filter(t => t.done !== true).length;
  const completedInWindow = tasks.filter(t => t.done && t.doneAt && String(t.doneAt).slice(0, 10) >= from).length;

  return {
    windowDays: days,
    windowStart: from,
    windowEnd: today,
    totalMinutes,
    sessionCount: windowSessions.length,
    activeDays: activeDates.size,
    openTasks,
    completedTasksInWindow: completedInWindow,
    coins: Number(user?.coins) || 0,
    xp: Number(user?.xp) || 0,
    level: Number(user?.level) || 1,
    totalStudyMinutes: Number(user?.studyMinutes) || 0,
    perSubject
  };
}

/* ── Tool definitions ───────────────────────────────── */

/**
 * @param {{dataSource: object, clock?: {now: () => number}}} deps
 * @returns {Array<object>} tool definitions ready for createRegistry()
 */
function buildReadOnlyTools({ dataSource, clock = Date }) {
  if (!dataSource) throw new AgentError('AGENT_INTERNAL', 'read tools require a dataSource');

  const nowToday = () => todayIso(clock);

  return [
    {
      id: 'list_tasks',
      name: 'قائمة المهام',
      description: 'يقرأ مهام الطالب الحالية مع حالتها وموعدها وأهميتها. قراءة فقط.',
      scope: 'read',
      requiresApproval: false,
      permissions: ['read:tasks'],
      timeoutMs: 8000,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', enum: ['open', 'done', 'all'], description: 'open (افتراضي) أو done أو all' },
          subjectId: { type: 'string', maxLength: 64, description: 'تصفية على مادة واحدة' },
          dueWithinDays: { type: 'integer', minimum: 0, maximum: 60, description: 'المهام المستحقة خلال عدد أيام من اليوم' },
          limit: { type: 'integer', minimum: 1, maximum: 100, description: 'الحد الأقصى للنتائج (افتراضي 50)' }
        }
      },
      outputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['count', 'tasks'],
        properties: {
          count: { type: 'integer', minimum: 0 },
          tasks: {
            type: 'array',
            maxItems: 100,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'title', 'subjectId', 'due', 'importance', 'estMinutes', 'done', 'notes'],
              properties: {
                id: { type: 'string', maxLength: 64 },
                title: { type: 'string', maxLength: 300 },
                subjectId: { type: ['string', 'null'], maxLength: 64 },
                due: { type: ['string', 'null'], maxLength: 10 },
                importance: { type: 'integer', minimum: 1, maximum: 3 },
                estMinutes: { type: 'integer', minimum: 0 },
                done: { type: 'boolean' },
                notes: { type: 'string', maxLength: 300 }
              }
            }
          }
        }
      },
      async handler(args, ctx) {
        const tasks = await dataSource.getTasks(ctx.uid);
        const tasks2 = selectTasks(tasks, args, nowToday());
        return { count: tasks2.length, tasks: tasks2 };
      },
      async verify(args, output, ctx) {
        const fresh = selectTasks(await dataSource.getTasks(ctx.uid), args, nowToday());
        return {
          verified: fresh.length === output.count && fresh.every((t, i) => t.id === output.tasks[i]?.id),
          checks: [
            { name: 'count_matches_backend', ok: fresh.length === output.count, expected: fresh.length, actual: output.count },
            { name: 'ids_match_backend', ok: fresh.every((t, i) => t.id === output.tasks[i]?.id) }
          ]
        };
      }
    },

    {
      id: 'list_subjects',
      name: 'قائمة المواد',
      description: 'يقرأ مواد الطالب المسجلة مع عدد المهام المفتوحة لكل مادة. قراءة فقط.',
      scope: 'read',
      requiresApproval: false,
      permissions: ['read:subjects'],
      timeoutMs: 8000,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 100, description: 'الحد الأقصى للنتائج (افتراضي 50)' }
        }
      },
      outputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['count', 'subjects'],
        properties: {
          count: { type: 'integer', minimum: 0 },
          subjects: {
            type: 'array',
            maxItems: 100,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'name', 'code', 'teacher', 'isHeavy', 'weekly', 'openTasks'],
              properties: {
                id: { type: 'string', maxLength: 64 },
                name: { type: 'string', maxLength: 120 },
                code: { type: 'string', maxLength: 40 },
                teacher: { type: 'string', maxLength: 100 },
                isHeavy: { type: 'boolean' },
                weekly: { type: 'integer', minimum: 0 },
                openTasks: { type: 'integer', minimum: 0 }
              }
            }
          }
        }
      },
      async handler(args, ctx) {
        const [subjects, tasks] = await Promise.all([dataSource.getSubjects(ctx.uid), dataSource.getTasks(ctx.uid)]);
        return projectSubjects(subjects, tasks, args.limit || 50);
      },
      async verify(args, output, ctx) {
        const [subjects, tasks] = await Promise.all([dataSource.getSubjects(ctx.uid), dataSource.getTasks(ctx.uid)]);
        const fresh = projectSubjects(subjects, tasks, args.limit || 50);
        return {
          verified: fresh.count === output.count && fresh.subjects.every((s, i) => s.id === output.subjects[i]?.id && s.openTasks === output.subjects[i]?.openTasks),
          checks: [
            { name: 'count_matches_backend', ok: fresh.count === output.count },
            { name: 'open_task_counts_match_backend', ok: fresh.subjects.every((s, i) => s.openTasks === output.subjects[i]?.openTasks) }
          ]
        };
      }
    },

    {
      id: 'list_upcoming_exams',
      name: 'الامتحانات القادمة',
      description: 'يقرأ الامتحانات القادمة مرتبة بالأقرب مع الأيام المتبقية وتقدم الموضوعات. قراءة فقط.',
      scope: 'read',
      requiresApproval: false,
      permissions: ['read:exams'],
      timeoutMs: 8000,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          daysAhead: { type: 'integer', minimum: 1, maximum: 120, description: 'نطاق البحث بالأيام (افتراضي 30)' },
          limit: { type: 'integer', minimum: 1, maximum: 50, description: 'الحد الأقصى للنتائج (افتراضي 20)' }
        }
      },
      outputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['count', 'exams'],
        properties: {
          count: { type: 'integer', minimum: 0 },
          exams: {
            type: 'array',
            maxItems: 50,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'title', 'subjectId', 'date', 'time', 'place', 'daysUntil', 'topicsCount', 'topicsDone'],
              properties: {
                id: { type: 'string', maxLength: 64 },
                title: { type: 'string', maxLength: 200 },
                subjectId: { type: ['string', 'null'], maxLength: 64 },
                date: { type: 'string', format: 'date' },
                time: { type: 'string', maxLength: 10 },
                place: { type: 'string', maxLength: 120 },
                daysUntil: { type: 'integer', minimum: 0, maximum: 120 },
                topicsCount: { type: 'integer', minimum: 0 },
                topicsDone: { type: 'integer', minimum: 0 }
              }
            }
          }
        }
      },
      async handler(args, ctx) {
        const exams = await dataSource.getExams(ctx.uid);
        const rows = selectUpcomingExams(exams, args, nowToday());
        return { count: rows.length, exams: rows };
      },
      async verify(args, output, ctx) {
        const fresh = selectUpcomingExams(await dataSource.getExams(ctx.uid), args, nowToday());
        return {
          verified: fresh.length === output.count && fresh.every((e, i) => e.id === output.exams[i]?.id && e.daysUntil === output.exams[i]?.daysUntil),
          checks: [
            { name: 'count_matches_backend', ok: fresh.length === output.count },
            { name: 'days_until_matches_backend', ok: fresh.every((e, i) => e.daysUntil === output.exams[i]?.daysUntil) }
          ]
        };
      }
    },

    {
      id: 'get_study_statistics',
      name: 'إحصاءات المذاكرة',
      description: 'يحسب دقائق المذاكرة والجلسات والمهام المفتوحة والكوينز والمستوى خلال نافذة أيام. قراءة فقط.',
      scope: 'read',
      requiresApproval: false,
      permissions: ['read:statistics', 'read:tasks', 'read:subjects'],
      timeoutMs: 10000,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          days: { type: 'integer', minimum: 1, maximum: 90, description: 'حجم النافذة بالأيام (افتراضي 7)' }
        }
      },
      outputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['windowDays', 'windowStart', 'windowEnd', 'totalMinutes', 'sessionCount', 'activeDays', 'openTasks', 'completedTasksInWindow', 'coins', 'xp', 'level', 'totalStudyMinutes', 'perSubject'],
        properties: {
          windowDays: { type: 'integer', minimum: 1, maximum: 90 },
          windowStart: { type: 'string', format: 'date' },
          windowEnd: { type: 'string', format: 'date' },
          totalMinutes: { type: 'integer', minimum: 0 },
          sessionCount: { type: 'integer', minimum: 0 },
          activeDays: { type: 'integer', minimum: 0 },
          openTasks: { type: 'integer', minimum: 0 },
          completedTasksInWindow: { type: 'integer', minimum: 0 },
          coins: { type: 'integer', minimum: 0 },
          xp: { type: 'integer', minimum: 0 },
          level: { type: 'integer', minimum: 1 },
          totalStudyMinutes: { type: 'integer', minimum: 0 },
          perSubject: {
            type: 'array',
            maxItems: 12,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['subjectId', 'subjectName', 'minutes'],
              properties: {
                subjectId: { type: ['string', 'null'], maxLength: 64 },
                subjectName: { type: 'string', maxLength: 120 },
                minutes: { type: 'integer', minimum: 0 }
              }
            }
          }
        }
      },
      async handler(args, ctx) {
        const [tasks, sessions, subjects, user] = await Promise.all([
          dataSource.getTasks(ctx.uid),
          dataSource.getFocusSessions(ctx.uid),
          dataSource.getSubjects(ctx.uid),
          dataSource.getUserSummary(ctx.uid)
        ]);
        return computeStatistics({ tasks, sessions, subjects, user: user || {} }, args, nowToday());
      },
      async verify(args, output, ctx) {
        const [tasks, sessions, subjects, user] = await Promise.all([
          dataSource.getTasks(ctx.uid),
          dataSource.getFocusSessions(ctx.uid),
          dataSource.getSubjects(ctx.uid),
          dataSource.getUserSummary(ctx.uid)
        ]);
        const fresh = computeStatistics({ tasks, sessions, subjects, user: user || {} }, args, nowToday());
        return {
          verified: fresh.totalMinutes === output.totalMinutes && fresh.sessionCount === output.sessionCount && fresh.coins === output.coins,
          checks: [
            { name: 'total_minutes_matches_backend', ok: fresh.totalMinutes === output.totalMinutes, expected: fresh.totalMinutes, actual: output.totalMinutes },
            { name: 'session_count_matches_backend', ok: fresh.sessionCount === output.sessionCount },
            { name: 'coins_match_backend', ok: fresh.coins === output.coins }
          ]
        };
      }
    },

    {
      id: 'get_schedule',
      name: 'الجدول القادم',
      description: 'يقرأ المحاضرات/الأحداث القادمة وأحدث جدول مذاكرة محفوظ داخل نافذة أيام. قراءة فقط.',
      scope: 'read',
      requiresApproval: false,
      permissions: ['read:schedule'],
      timeoutMs: 10000,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          days: { type: 'integer', minimum: 1, maximum: 14, description: 'نافذة الأيام القادمة (افتراضي 7)' }
        }
      },
      outputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['windowStart', 'windowEnd', 'eventCount', 'events', 'savedSchedule'],
        properties: {
          windowStart: { type: 'string', format: 'date' },
          windowEnd: { type: 'string', format: 'date' },
          eventCount: { type: 'integer', minimum: 0 },
          events: {
            type: 'array',
            maxItems: 40,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'title', 'subjectId', 'date', 'startTime', 'endTime', 'type'],
              properties: {
                id: { type: 'string', maxLength: 64 },
                title: { type: 'string', maxLength: 200 },
                subjectId: { type: ['string', 'null'], maxLength: 64 },
                date: { type: 'string', format: 'date' },
                startTime: { type: 'string', maxLength: 10 },
                endTime: { type: 'string', maxLength: 10 },
                type: { type: 'string', maxLength: 40 }
              }
            }
          },
          savedSchedule: {
            type: ['object', 'null'],
            additionalProperties: false,
            required: ['id', 'title', 'createdAtMs', 'slots'],
            properties: {
              id: { type: 'string', maxLength: 64 },
              title: { type: 'string', maxLength: 200 },
              createdAtMs: { type: 'integer', minimum: 0 },
              slots: {
                type: 'array',
                maxItems: 60,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['date', 'startTime', 'endTime', 'subjectId', 'subjectName'],
                  properties: {
                    date: { type: 'string', format: 'date' },
                    startTime: { type: 'string', maxLength: 10 },
                    endTime: { type: 'string', maxLength: 10 },
                    subjectId: { type: ['string', 'null'], maxLength: 64 },
                    subjectName: { type: 'string', maxLength: 120 }
                  }
                }
              }
            }
          }
        }
      },
      async handler(args, ctx) {
        const [events, schedules] = await Promise.all([dataSource.getEvents(ctx.uid), dataSource.getSchedules(ctx.uid)]);
        const projected = selectSchedule(events, schedules, args, nowToday());
        return { ...projected, eventCount: projected.events.length };
      },
      async verify(args, output, ctx) {
        const [events, schedules] = await Promise.all([dataSource.getEvents(ctx.uid), dataSource.getSchedules(ctx.uid)]);
        const fresh = selectSchedule(events, schedules, args, nowToday());
        return {
          verified: fresh.events.length === output.eventCount && fresh.events.every((e, i) => e.id === output.events[i]?.id),
          checks: [
            { name: 'event_count_matches_backend', ok: fresh.events.length === output.eventCount },
            { name: 'event_ids_match_backend', ok: fresh.events.every((e, i) => e.id === output.events[i]?.id) }
          ]
        };
      }
    }
  ];
}

function projectSubjects(subjects, tasks, limit) {
  const openBySubject = new Map();
  for (const t of tasks) {
    if (t.done === true) continue;
    const key = t.subjectId || '__none__';
    openBySubject.set(key, (openBySubject.get(key) || 0) + 1);
  }
  const rows = subjects.slice(0, limit).map(s => ({
    id: s.id,
    name: String(s.name || '').slice(0, 120),
    code: String(s.code || ''),
    teacher: String(s.teacher || ''),
    isHeavy: s.isHeavy === true,
    weekly: Number(s.weekly) || 0,
    openTasks: openBySubject.get(s.id) || 0
  }));
  return { count: rows.length, subjects: rows };
}

module.exports = { buildReadOnlyTools, selectTasks, selectUpcomingExams, selectSchedule, computeStatistics };
