'use strict';

/**
 * firestore-data-source.js — Adapter that exposes the existing data layer to
 * the agent tools under a narrow, read-only port.
 *
 * The agent never imports firestore.js directly: tools receive this port, so a
 * test can swap in an in-memory implementation and production keeps exactly one
 * data-access path.
 */

const store = require('../../firestore');

function createFirestoreDataSource() {
  return {
    getTasks: uid => store.getTasks(uid),
    getSubjects: uid => store.getSubjects(uid),
    getExams: uid => store.getExams(uid),
    getEvents: uid => store.getEvents(uid),
    getFocusSessions: uid => store.getFocusSessions(uid),
    getSchedules: uid => store.getSchedules(uid),
    getUserSummary: uid => store.getUserSummary(uid)
  };
}

module.exports = { createFirestoreDataSource };
