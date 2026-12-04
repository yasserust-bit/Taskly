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
    users: {
      [UID_A]: { coins: 120, xp: 120, level: 2, studyMinutes: 405, completedTasks: 1 },
      [UID_B]: { coins: 5, xp: 5, level: 1, studyMinutes: 45, completedTasks: 0 }
    }
  };
}

/**
 * In-memory data source keyed by uid. `hooks.onGetTasks` lets a test mutate the
 * backend between a tool call and its verification read.
 */
function createFixtureDataSource({ datasets = null, hooks = {} } = {}) {
  const byUid = datasets || { [UID_A]: baseDataset('a'), [UID_B]: baseDataset('b') };
  const calls = { getTasks: 0 };

  return {
    calls,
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
    async getUserSummary(uid) { return { ...(byUid[uid]?.users?.[uid] || {}) }; }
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
