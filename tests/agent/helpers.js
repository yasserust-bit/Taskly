'use strict';

/**
 * helpers.js — Test fixtures for the Agent Core.
 *
 * Every fixture is isolated: a per-UID in-memory data source (so cross-user
 * isolation is observable), a scripted LLM stub (no network) and in-memory run
 * stores. Nothing here touches Firestore or any production data.
 */

const {
  createRegistry,
  createPlanner,
  createAgentService,
  createMemoryRunStore,
  buildReadOnlyTools
} = require('../../src/agent');

const UID_A = 'test-user-a';
const UID_B = 'test-user-b';

function baseDataset(prefix) {
  const today = '2026-12-04';
  return {
    subjects: [
      { id: `${prefix}-sub-math`, name: 'تفاضل وتكامل', code: 'MATH101', teacher: 'د. سلمى', isHeavy: true, weekly: 4, createdAtMs: 1 },
      { id: `${prefix}-sub-cs`, name: 'هياكل البيانات', code: 'CS201', teacher: 'د. ندى', isHeavy: false, weekly: 3, createdAtMs: 2 }
    ],
    tasks: [
      { id: `${prefix}-task-1`, title: 'حل شيت التكامل', subjectId: `${prefix}-sub-math`, due: today, importance: 3, est: 90, done: false, doneAt: null, notes: '' },
      { id: `${prefix}-task-2`, title: 'مشروع Linked List', subjectId: `${prefix}-sub-cs`, due: '2026-12-06', importance: 2, est: 120, done: false, doneAt: null, notes: '' },
      { id: `${prefix}-task-3`, title: 'مراجعة سريعة', subjectId: null, due: '2026-12-03', importance: 1, est: 30, done: true, doneAt: '2026-12-03', notes: '' }
    ],
    exams: [
      { id: `${prefix}-exam-1`, title: 'ميدتيرم تفاضل', subjectId: `${prefix}-sub-math`, date: '2026-12-08', time: '10:00', place: 'قاعة 3', topics: [{ t: 'النهايات', d: true }, { t: 'التكامل', d: false }] },
      { id: `${prefix}-exam-2`, title: 'كويز قديم', subjectId: `${prefix}-sub-cs`, date: '2026-11-01', time: '09:00', place: '', topics: [] }
    ],
    events: [
      { id: `${prefix}-event-1`, title: 'محاضرة تفاضل', subjectId: `${prefix}-sub-math`, date: today, time: '09:00', end: '10:30', type: 'lecture' }
    ],
    sessions: [
      { id: `${prefix}-sess-1`, subjectId: `${prefix}-sub-math`, date: today, minutes: 60, ts: 1 },
      { id: `${prefix}-sess-2`, subjectId: `${prefix}-sub-cs`, date: '2026-12-02', minutes: 45, ts: 2 },
      { id: `${prefix}-sess-3`, subjectId: `${prefix}-sub-math`, date: '2026-11-01', minutes: 300, ts: 3 }
    ],
    schedules: [
      { id: `${prefix}-sched-1`, title: 'جدول', explanation: '', createdAtMs: 10, schedule: [{ date: today, time: '16:00', endTime: '17:00', subjectId: `${prefix}-sub-math`, subjectName: 'تفاضل وتكامل' }] }
    ],
    goals: [],
    users: {
      [UID_A]: { coins: 120, xp: 120, level: 2, studyMinutes: 405, completedTasks: 1 },
      [UID_B]: { coins: 5, xp: 5, level: 1, studyMinutes: 45, completedTasks: 0 }
    }
  };
}

let writeSeq = 0;

/**
 * In-memory data source keyed by uid. `hooks.onGetTasks` lets a test mutate the
 * backend between a tool call and its verification read.
 */
function createFixtureDataSource({ datasets = null, hooks = {} } = {}) {
  const byUid = datasets || { [UID_A]: baseDataset('a'), [UID_B]: baseDataset('b') };
  const calls = { getTasks: 0, writes: [] };

  function bucket(uid) {
    if (!byUid[uid]) {
      byUid[uid] = { subjects: [], tasks: [], exams: [], events: [], sessions: [], schedules: [], goals: [], users: {} };
    }
    const b = byUid[uid];
    if (!Array.isArray(b.goals)) b.goals = [];
    return b;
  }
  function nextId(prefix) { writeSeq++; return `${prefix}-w${writeSeq}`; }

  return {
    calls,
    _state: byUid,
    async getTasks(uid) {
      calls.getTasks++;
      if (typeof hooks.onGetTasks === 'function') {
        const override = await hooks.onGetTasks({ uid, call: calls.getTasks, data: byUid[uid] });
        if (override) return override;
      }
      return (byUid[uid]?.tasks || []).map(t => ({ ...t }));
    },
    async getSubjects(uid) { return (byUid[uid]?.subjects || []).map(s => ({ ...s })); },
    async getExams(uid) { return (byUid[uid]?.exams || []).map(e => ({ ...e })); },
    async getEvents(uid) { return (byUid[uid]?.events || []).map(e => ({ ...e })); },
    async getFocusSessions(uid) { return (byUid[uid]?.sessions || []).map(s => ({ ...s })); },
    async getSchedules(uid) { return (byUid[uid]?.schedules || []).map(s => ({ ...s })); },
    async getUserSummary(uid) { return { ...(byUid[uid]?.users?.[uid] || {}) }; },
    async getDailyGoalsMap(uid) {
      const map = {};
      for (const goal of (byUid[uid]?.goals || [])) {
        if (!map[goal.date]) map[goal.date] = [];
        map[goal.date].push({ ...goal });
      }
      return map;
    },

    // ── writes (UID-scoped) ──
    async createSubject(uid, data) {
      const b = bucket(uid);
      const doc = { id: nextId(`${uid}-subject`), name: data.name, code: data.code || '', teacher: data.teacher || '', mark: 0, weekly: data.weekly ?? 0, isHeavy: Boolean(data.isHeavy) };
      b.subjects.push(doc);
      calls.writes.push({ op: 'createSubject', uid, id: doc.id });
      return { ...doc };
    },
    async createTask(uid, data) {
      const b = bucket(uid);
      const doc = { id: nextId(`${uid}-task`), title: data.title, subjectId: data.subjectId ?? null, due: data.due ?? null, importance: data.importance ?? 1, est: data.est ?? 30, notes: data.notes ?? '', done: false, doneAt: null };
      b.tasks.push(doc);
      calls.writes.push({ op: 'createTask', uid, id: doc.id });
      return { ...doc };
    },
    async updateTask(uid, id, data) {
      const b = bucket(uid);
      const t = b.tasks.find(x => x.id === id);
      if (!t) throw new Error('NOT_FOUND');
      Object.assign(t, data);
      calls.writes.push({ op: 'updateTask', uid, id });
      return { ...t };
    },
    async toggleTask(uid, id) {
      const b = bucket(uid);
      const t = b.tasks.find(x => x.id === id);
      if (!t) throw new Error('NOT_FOUND');
      t.done = !t.done;
      t.doneAt = t.done ? '2026-12-04' : null;
      calls.writes.push({ op: 'toggleTask', uid, id });
      return { ...t };
    },
    async deleteTask(uid, id) {
      const b = bucket(uid);
      b.tasks = b.tasks.filter(x => x.id !== id);
      calls.writes.push({ op: 'deleteTask', uid, id });
    },
    async createDailyGoal(uid, date, text) {
      const b = bucket(uid);
      const doc = { id: nextId(`${uid}-goal`), date: date || '2026-12-04', text: String(text), done: false };
      b.goals.push(doc);
      calls.writes.push({ op: 'createDailyGoal', uid, id: doc.id });
      return { ...doc };
    },
    async toggleDailyGoal() { return { ok: true }; },
    async deleteDailyGoal() { return { ok: true }; },
    async createEvent(uid, data) {
      const b = bucket(uid);
      const doc = { id: nextId(`${uid}-event`), title: data.title, date: data.date, time: data.time ?? null, end: data.end ?? null, type: data.type ?? 'lecture', subjectId: data.subjectId ?? null };
      b.events.push(doc);
      calls.writes.push({ op: 'createEvent', uid, id: doc.id });
      return { ...doc };
    },
    async updateEvent(uid, id, data) {
      const b = bucket(uid);
      const e = b.events.find(x => x.id === id);
      if (!e) throw new Error('NOT_FOUND');
      Object.assign(e, data);
      return { ...e };
    },
    async deleteEvent(uid, id) {
      const b = bucket(uid);
      b.events = b.events.filter(x => x.id !== id);
      calls.writes.push({ op: 'deleteEvent', uid, id });
    },
    async addManualSession(uid, data) {
      const b = bucket(uid);
      const doc = { id: nextId(`${uid}-sess`), minutes: data.minutes, subjectId: data.subjectId ?? null, taskId: data.taskId ?? null, source: data.source || 'agent', date: '2026-12-04' };
      b.sessions.push(doc);
      calls.writes.push({ op: 'addManualSession', uid, id: doc.id });
      return { ...doc };
    }
  };
}

function fixedClock(iso = '2026-12-04T12:00:00.000Z') {
  let ms = Date.parse(iso);
  return {
    now: () => ms,
    advance(deltaMs) { ms += deltaMs; return ms; },
    set(nextMs) { ms = nextMs; return ms; }
  };
}

/** Scripted provider: each call shifts one response. Strings are returned as-is. */
function createStubLlm(responses) {
  const queue = Array.isArray(responses) ? [...responses] : [responses];
  const calls = [];
  const llm = async (messages) => {
    calls.push(messages);
    if (!queue.length) throw new Error('stub LLM ran out of responses');
    const next = queue.shift();
    if (next instanceof Error) throw next;
    if (typeof next === 'function') return next(messages);
    return { text: typeof next === 'string' ? next : JSON.stringify(next), provider: 'stub' };
  };
  llm.calls = calls;
  return llm;
}

function validPlan(overrides = {}) {
  return {
    summary: 'سأراجع مهامك وإحصاءاتك.',
    steps: [
      { stepId: 's1', toolId: 'list_tasks', arguments: { status: 'open' }, explanation: 'معرفة المهام المفتوحة', expectedResult: 'قائمة مهام', dependencies: [] },
      { stepId: 's2', toolId: 'get_study_statistics', arguments: { days: 7 }, explanation: 'قياس وقت المذاكرة', expectedResult: 'إحصاءات', dependencies: [] }
    ],
    ...overrides
  };
}

function buildFixture({ llm, datasets, hooks, clock = fixedClock(), registryOpts = {}, toolDefs = null } = {}) {
  const dataSource = createFixtureDataSource({ datasets, hooks });
  const tools = toolDefs || buildReadOnlyTools({ dataSource, clock });
  const registry = createRegistry(tools, registryOpts);
  const planner = createPlanner({ registry, llm, clock });
  const runStore = createMemoryRunStore();
  const service = createAgentService({ registry, planner, runStore, clock });
  return { dataSource, registry, planner, runStore, service, clock };
}

module.exports = {
  UID_A,
  UID_B,
  baseDataset,
  createFixtureDataSource,
  createStubLlm,
  fixedClock,
  validPlan,
  buildFixture
};
