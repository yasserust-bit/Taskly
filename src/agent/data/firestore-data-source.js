'use strict';

/**
 * firestore-data-source.js — Adapter exposing the existing data layer to tools.
 * Extended in Phase 3B to include write operations. All writes are UID-scoped and
 * delegated to firestore.js; the agent never bypasses the existing data layer.
 */

const store = require('../../firestore');

function createFirestoreDataSource() {
  return {
    // reads
    getTasks: uid => store.getTasks(uid),
    getSubjects: uid => store.getSubjects(uid),
    getExams: uid => store.getExams(uid),
    getEvents: uid => store.getEvents(uid),
    getFocusSessions: uid => store.getFocusSessions(uid),
    getSchedules: uid => store.getSchedules(uid),
    getUserSummary: uid => store.getUserSummary(uid),
    getDailyGoalsMap: uid => store.getDailyGoalsMap(uid),

    // writes (UID-scoped, delegated)
    createTask: (uid, data) => store.createTask(uid, data),
    updateTask: (uid, id, data) => store.updateTask(uid, id, data),
    toggleTask: (uid, id) => store.toggleTask(uid, id),
    deleteTask: (uid, id) => store.deleteTask(uid, id),

    createSubject: (uid, data) => store.createSubject(uid, data),
    updateSubject: (uid, id, data) => store.updateSubject(uid, id, data),
    deleteSubject: (uid, id) => store.deleteSubject(uid, id),

    createExam: (uid, data) => store.createExam(uid, data),
    updateExam: (uid, id, data) => store.updateExam(uid, id, data),
    deleteExam: (uid, id) => store.deleteExam(uid, id),

    createEvent: (uid, data) => store.createEvent(uid, data),
    updateEvent: (uid, id, data) => store.updateEvent(uid, id, data),
    deleteEvent: (uid, id) => store.deleteEvent(uid, id),

    createDailyGoal: (uid, date, text) => store.createDailyGoal(uid, date, text),
    toggleDailyGoal: (uid, id) => store.toggleDailyGoal(uid, id),
    deleteDailyGoal: (uid, id) => store.deleteDailyGoal(uid, id),

    addManualSession: (uid, data) => store.addManualSession(uid, data),
    startActiveTimer: (uid, data) => store.startActiveTimer(uid, data),
    finishActiveTimer: (uid, data) => store.finishActiveTimer(uid, data)
  };
}

module.exports = { createFirestoreDataSource };\n"}