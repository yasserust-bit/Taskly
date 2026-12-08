'use strict';

/**
 * rules-collections.emulator.test.js — Firestore security rules for the
 * collections that previously had only static inspection of firestore.rules:
 * users, userSettings, exams, events, studyRooms / roomParticipants,
 * roomQuizzes (+ /answers) and storeItems.
 *
 * Each collection gets at least one allowed and one denied case, evaluated by
 * the real rules engine through the client SDK. Documents that must already
 * exist are seeded with rules disabled (the Admin SDK bypasses rules), which is
 * the same setup the existing rules suite uses.
 */

const test = require('node:test');
const { emulatorHost, readRules } = require('./helpers');

const hasEmulator = Boolean(emulatorHost());
const skip = hasEmulator ? false : 'EMULATOR_BLOCKED: FIRESTORE_EMULATOR_HOST not set — start the emulator first';

let env = null;
let assertFails;
let assertSucceeds;

test.before(async () => {
  if (!hasEmulator) return;
  const rules = require('@firebase/rules-unit-testing');
  assertFails = rules.assertFails;
  assertSucceeds = rules.assertSucceeds;
  const [host, port] = emulatorHost().split(':');
  // Its own emulator namespace: test files run in parallel processes and each
  // one clears Firestore in beforeEach, so a shared project id would let this
  // file delete another file's seeded documents.
  env = await rules.initializeTestEnvironment({
    projectId: `${process.env.GCLOUD_PROJECT || 'demo-taskly-e2e'}-rules-collections`,
    firestore: { host, port: Number(port), rules: readRules() }
  });
});

test.after(async () => {
  if (env) await env.cleanup();
});

test.beforeEach(async () => {
  if (env) await env.clearFirestore();
});

/** A complete, valid users/{uid} document (the shape isValidUser demands). */
function validUser(uid, overrides = {}) {
  return {
    uid,
    username: 'user_a',
    usernameLower: 'user_a',
    email: 'a@example.com',
    photoURL: '',
    displayName: 'طالب',
    major: 'CS',
    uni: 'Uni',
    coins: 0,
    studyMinutes: 0,
    completedTasks: 0,
    xp: 0,
    level: 1,
    demo: false,
    createdAtMs: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides
  };
}

/** A complete, valid userSettings/{uid} document (every allowed key required). */
function validSettings(uid, overrides = {}) {
  return {
    uid,
    theme: 'dark',
    density: 'comfortable',
    dailyHours: 3,
    focusMin: 25,
    breakMin: 5,
    weekStart: 6,
    soundEnabled: true,
    notifEnabled: true,
    vibrateEnabled: false,
    musicTrack: 'rain',
    musicVolume: 0.5,
    updatedAt: new Date(),
    ...overrides
  };
}

function validExam(examId, uid, overrides = {}) {
  return {
    id: examId,
    userId: uid,
    subjectId: null,
    title: 'اختبار الرياضيات',
    date: '2026-12-20',
    time: '09:00',
    place: 'قاعة 1',
    topics: [{ t: 'الفصل الأول', d: false }],
    createdAt: new Date(),
    ...overrides
  };
}

function validEvent(eventId, uid, overrides = {}) {
  return {
    id: eventId,
    userId: uid,
    subjectId: 'subj-1',
    title: 'محاضرة',
    date: '2026-12-10',
    time: '08:00',
    end: '09:00',
    type: 'lecture',
    createdAt: new Date(),
    ...overrides
  };
}

function validSubject(subjectId, uid, overrides = {}) {
  return {
    id: subjectId,
    userId: uid,
    name: 'الرياضيات',
    code: 'MATH101',
    teacher: 'د. أحمد',
    mark: 90,
    weekly: 3,
    isHeavy: true,
    createdAtMs: 1,
    createdAt: new Date(),
    ...overrides
  };
}

function validTask(taskId, uid, overrides = {}) {
  return {
    id: taskId,
    userId: uid,
    subjectId: null,
    title: 'مراجعة الفصل',
    due: '2026-12-09',
    importance: 2,
    est: 30,
    done: false,
    doneAt: null,
    notes: '',
    rewarded: false,
    created: '2026-12-08',
    createdAtMs: 1,
    createdAt: new Date(),
    ...overrides
  };
}

function validGoal(goalId, uid, overrides = {}) {
  return {
    id: goalId,
    userId: uid,
    date: '2026-12-08',
    text: 'مراجعة الفصل الأول',
    done: false,
    createdAt: new Date(),
    ...overrides
  };
}

test('users: only the owner can read, update metadata, or delete; create is server-only', { skip }, async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().collection('users').doc('user-a').set(validUser('user-a'));
    await ctx.firestore().collection('users').doc('user-b').set(validUser('user-b', { username: 'user_b', usernameLower: 'user_b' }));
  });

  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Allowed: owner reads, and edits a normal profile field with a valid username.
  await assertSucceeds(owner.collection('users').doc('user-a').get());
  await assertSucceeds(owner.collection('users').doc('user-a').update({
    displayName: 'اسم جديد',
    username: 'new_name',
    usernameLower: 'new_name',
    updatedAt: new Date()
  }));

  // Denied: other user and unauthenticated reads.
  await assertFails(other.collection('users').doc('user-a').get());
  await assertFails(anon.collection('users').doc('user-a').get());

  // Denied: profile creation and deletion are Admin SDK only.
  await assertFails(owner.collection('users').doc('user-c').set(validUser('user-c')));
  await assertFails(owner.collection('users').doc('user-a').delete());

  // Denied: server-owned economy/stats fields cannot be written by the client.
  await assertFails(owner.collection('users').doc('user-a').update({ coins: 999999, updatedAt: new Date() }));
  await assertFails(owner.collection('users').doc('user-a').update({ level: 99, updatedAt: new Date() }));

  // Denied: immutable identity fields.
  await assertFails(owner.collection('users').doc('user-a').update({ email: 'evil@example.com', updatedAt: new Date() }));
  await assertFails(owner.collection('users').doc('user-a').update({ uid: 'user-b', updatedAt: new Date() }));

  // Denied: username too short for the update regex.
  await assertFails(owner.collection('users').doc('user-a').update({
    username: 'ab',
    usernameLower: 'ab',
    updatedAt: new Date()
  }));

  // Denied: a non-http(s) photoURL fails isValidUrl.
  await assertFails(owner.collection('users').doc('user-a').update({
    photoURL: 'javascript:alert(1)',
    updatedAt: new Date()
  }));

  // Denied: another user cannot write this profile either.
  await assertFails(other.collection('users').doc('user-a').update({ displayName: 'x', updatedAt: new Date() }));
});

test('userSettings: the owner can create, read, update and delete their own settings only', { skip }, async () => {
  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Allowed: owner creates valid settings, reads them, updates them, deletes them.
  await assertSucceeds(owner.collection('userSettings').doc('user-a').set(validSettings('user-a')));
  await assertSucceeds(owner.collection('userSettings').doc('user-a').get());
  await assertSucceeds(owner.collection('userSettings').doc('user-a').update({ theme: 'light', updatedAt: new Date() }));
  await assertSucceeds(owner.collection('userSettings').doc('user-a').delete());

  // Denied: invalid enum / range values are rejected on create and on update.
  await assertFails(owner.collection('userSettings').doc('user-a').set(validSettings('user-a', { theme: 'neon' })));
  await assertFails(owner.collection('userSettings').doc('user-a').set(validSettings('user-a', { dailyHours: 0.2 })));
  await assertFails(owner.collection('userSettings').doc('user-a').set(validSettings('user-a', { focusMin: 1 })));
  await assertFails(owner.collection('userSettings').doc('user-a').set(validSettings('user-a', { musicVolume: 2 })));
  await assertSucceeds(owner.collection('userSettings').doc('user-a').set(validSettings('user-a')));
  await assertFails(owner.collection('userSettings').doc('user-a').update({ focusMin: 1, updatedAt: new Date() }));

  // Denied: the uid field must match the authenticated user.
  await assertFails(owner.collection('userSettings').doc('user-a').set(validSettings('user-a', { uid: 'user-b' })));

  // Denied: other users and unauthenticated clients.
  await assertFails(other.collection('userSettings').doc('user-a').set(validSettings('user-a')));
  await assertFails(other.collection('userSettings').doc('user-a').get());
  await assertFails(other.collection('userSettings').doc('user-a').delete());
  await assertFails(anon.collection('userSettings').doc('user-a').get());
});

test('exams: owner-scoped CRUD with validated topics and no forged owner', { skip }, async () => {
  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();

  // Allowed: owner creates a valid exam, reads it, updates it, deletes it.
  await assertSucceeds(owner.collection('exams').doc('exam-a').set(validExam('exam-a', 'user-a')));
  await assertSucceeds(owner.collection('exams').doc('exam-a').get());
  await assertSucceeds(owner.collection('exams').doc('exam-a').update({
    title: 'عنوان محدّث',
    topics: [{ t: 'الفصل الثاني', d: true }],
    updatedAt: new Date()
  }));

  // Denied: forged owner on create.
  await assertFails(owner.collection('exams').doc('exam-forged').set(validExam('exam-forged', 'user-b')));

  // Denied: id mismatch, oversized title, empty date, and invalid topics.
  await assertFails(owner.collection('exams').doc('exam-a').set(validExam('other-id', 'user-a')));
  await assertFails(owner.collection('exams').doc('exam-b').set(validExam('exam-b', 'user-a', { title: 'x'.repeat(101) })));
  await assertFails(owner.collection('exams').doc('exam-c').set(validExam('exam-c', 'user-a', { date: '' })));
  await assertFails(owner.collection('exams').doc('exam-d').set(validExam('exam-d', 'user-a', {
    topics: [{ t: 'x', d: false, extra: 'no' }]
  })));
  await assertFails(owner.collection('exams').doc('exam-e').set(validExam('exam-e', 'user-a', {
    topics: Array.from({ length: 41 }, () => ({ t: 'x', d: false }))
  })));

  // Denied: the owner cannot rewrite immutable identity fields either.
  await assertFails(owner.collection('exams').doc('exam-a').update({ userId: 'user-b', updatedAt: new Date() }));
  await assertFails(owner.collection('exams').doc('exam-a').update({ createdAt: new Date(Date.now() + 1000) }));

  // Denied: another user cannot read, update or delete the exam.
  await assertFails(other.collection('exams').doc('exam-a').get());
  await assertFails(other.collection('exams').doc('exam-a').update({ title: 'مسروق', updatedAt: new Date() }));
  await assertFails(other.collection('exams').doc('exam-a').delete());

  // Allowed: the owner's delete still works after the denied attempts.
  await assertSucceeds(owner.collection('exams').doc('exam-a').delete());
});

test('events: owner-scoped CRUD with a closed type enum', { skip }, async () => {
  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();

  // Allowed: owner creates, reads, updates and deletes an event.
  await assertSucceeds(owner.collection('events').doc('evt-a').set(validEvent('evt-a', 'user-a')));
  await assertSucceeds(owner.collection('events').doc('evt-a').get());
  await assertSucceeds(owner.collection('events').doc('evt-a').update({ type: 'lab', end: '10:00', updatedAt: new Date() }));

  // Denied: forged owner and unknown event type.
  await assertFails(owner.collection('events').doc('evt-forged').set(validEvent('evt-forged', 'user-b')));
  await assertFails(owner.collection('events').doc('evt-x').set(validEvent('evt-x', 'user-a', { type: 'party' })));
  await assertFails(owner.collection('events').doc('evt-y').set(validEvent('evt-y', 'user-a', { title: 'x'.repeat(101) })));

  // Denied: immutable identity fields on update, including a type the owner cannot set freely.
  await assertFails(owner.collection('events').doc('evt-a').update({ userId: 'user-b', updatedAt: new Date() }));
  await assertFails(owner.collection('events').doc('evt-a').update({ createdAt: new Date(Date.now() + 1000) }));
  await assertFails(owner.collection('events').doc('evt-a').update({ type: 'party', updatedAt: new Date() }));

  // Denied: another user cannot read, update or delete the event.
  await assertFails(other.collection('events').doc('evt-a').get());
  await assertFails(other.collection('events').doc('evt-a').update({ title: 'مسروق', updatedAt: new Date() }));
  await assertFails(other.collection('events').doc('evt-a').delete());

  await assertSucceeds(owner.collection('events').doc('evt-a').delete());
});

test('studyRooms and roomParticipants: read-only to authenticated clients, server-only writes', { skip }, async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.collection('studyRooms').doc('open-room').set({ hostId: 'user-a', status: 'open', title: 'غرفة' });
    await db.collection('studyRooms').doc('closed-room').set({ hostId: 'user-a', status: 'closed', title: 'غرفة' });
    await db.collection('roomParticipants').doc('p1').set({ roomId: 'open-room', uid: 'user-b', score: 0 });
  });

  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Allowed: an open room is readable by any authenticated user.
  await assertSucceeds(other.collection('studyRooms').doc('open-room').get());
  // Allowed: a closed room stays readable by its host.
  await assertSucceeds(owner.collection('studyRooms').doc('closed-room').get());
  // Allowed: participant documents are readable by any authenticated user.
  await assertSucceeds(other.collection('roomParticipants').doc('p1').get());

  // Denied: a closed room is invisible to non-hosts and to anonymous clients.
  await assertFails(other.collection('studyRooms').doc('closed-room').get());
  await assertFails(anon.collection('studyRooms').doc('open-room').get());
  await assertFails(anon.collection('roomParticipants').doc('p1').get());

  // Denied: writes to rooms and participants are server-only, even for the host.
  await assertFails(owner.collection('studyRooms').doc('open-room').update({ status: 'closed' }));
  await assertFails(owner.collection('studyRooms').doc('new-room').set({ hostId: 'user-a', status: 'open' }));
  await assertFails(owner.collection('studyRooms').doc('closed-room').delete());
  await assertFails(other.collection('roomParticipants').doc('p1').update({ score: 999 }));
  await assertFails(other.collection('roomParticipants').doc('p2').set({ roomId: 'open-room', uid: 'user-b', score: 999 }));
});

test('roomQuizzes and roomQuizzes/*/answers: no client read or write at all', { skip }, async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.collection('roomQuizzes').doc('quiz-1').set({
      roomId: 'open-room',
      questions: [{ q: '2+2؟', correct: 0 }]
    });
    await db.collection('roomQuizzes').doc('quiz-1').collection('answers').doc('ans-1').set({ uid: 'user-a', answer: 0 });
  });

  const owner = env.authenticatedContext('user-a').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Denied: the answer key must never reach a client, including the room host.
  await assertFails(owner.collection('roomQuizzes').doc('quiz-1').get());
  await assertFails(anon.collection('roomQuizzes').doc('quiz-1').get());
  await assertFails(owner.collection('roomQuizzes').doc('quiz-1').collection('answers').doc('ans-1').get());
  await assertFails(owner.collection('roomQuizzes').doc('quiz-1').set({ roomId: 'open-room', questions: [] }));
  await assertFails(owner.collection('roomQuizzes').doc('quiz-1').collection('answers').doc('ans-1').set({ uid: 'user-a', answer: 0 }));
  await assertFails(owner.collection('roomQuizzes').doc('quiz-1').delete());
});

test('storeItems: authenticated read-only, server-only writes', { skip }, async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().collection('storeItems').doc('item-1').set({ name: 'ثيم', price: 100, kind: 'theme' });
  });

  const signedIn = env.authenticatedContext('user-a').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Allowed: any authenticated user can browse the catalog.
  await assertSucceeds(signedIn.collection('storeItems').doc('item-1').get());

  // Denied: anonymous reads and every client write.
  await assertFails(anon.collection('storeItems').doc('item-1').get());
  await assertFails(signedIn.collection('storeItems').doc('item-1').update({ price: 1 }));
  await assertFails(signedIn.collection('storeItems').doc('item-2').set({ name: 'مجاني', price: 0, kind: 'theme' }));
  await assertFails(signedIn.collection('storeItems').doc('item-1').delete());
});

test('subjects: owner-scoped CRUD, forge-proof owner and immutable identity fields', { skip }, async () => {
  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Allowed: owner creates, reads, updates and deletes a valid subject.
  await assertSucceeds(owner.collection('subjects').doc('subj-a').set(validSubject('subj-a', 'user-a')));
  await assertSucceeds(owner.collection('subjects').doc('subj-a').get());
  await assertSucceeds(owner.collection('subjects').doc('subj-a').update({ mark: 95, updatedAt: new Date() }));

  // Denied: forged owner, id mismatch and out-of-range mark.
  await assertFails(owner.collection('subjects').doc('subj-b').set(validSubject('subj-b', 'user-b')));
  await assertFails(owner.collection('subjects').doc('subj-c').set(validSubject('other-id', 'user-a')));
  await assertFails(owner.collection('subjects').doc('subj-d').set(validSubject('subj-d', 'user-a', { mark: 1001 })));
  await assertFails(owner.collection('subjects').doc('subj-e').set(validSubject('subj-e', 'user-a', { weekly: 169 })));

  // Denied: immutable id/userId/createdAt on update.
  await assertFails(owner.collection('subjects').doc('subj-a').update({ userId: 'user-b', updatedAt: new Date() }));
  await assertFails(owner.collection('subjects').doc('subj-a').update({ id: 'subj-z', updatedAt: new Date() }));
  await assertFails(owner.collection('subjects').doc('subj-a').update({ createdAtMs: 2 }));

  // Denied: cross-user and anonymous access.
  await assertFails(other.collection('subjects').doc('subj-a').get());
  await assertFails(other.collection('subjects').doc('subj-a').update({ mark: 1, updatedAt: new Date() }));
  await assertFails(other.collection('subjects').doc('subj-a').delete());
  await assertFails(anon.collection('subjects').doc('subj-a').get());

  // Allowed: the owner's delete still works after the denied attempts.
  await assertSucceeds(owner.collection('subjects').doc('subj-a').delete());
});

test('dailyGoals: owner-scoped CRUD with validated text and no forged owner', { skip }, async () => {
  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Allowed: owner creates, reads, updates and deletes a goal.
  await assertSucceeds(owner.collection('dailyGoals').doc('goal-a').set(validGoal('goal-a', 'user-a')));
  await assertSucceeds(owner.collection('dailyGoals').doc('goal-a').get());
  await assertSucceeds(owner.collection('dailyGoals').doc('goal-a').update({ done: true, updatedAt: new Date() }));

  // Denied: forged owner, id mismatch, empty and oversized text.
  await assertFails(owner.collection('dailyGoals').doc('goal-b').set(validGoal('goal-b', 'user-b')));
  await assertFails(owner.collection('dailyGoals').doc('goal-c').set(validGoal('other-id', 'user-a')));
  await assertFails(owner.collection('dailyGoals').doc('goal-d').set(validGoal('goal-d', 'user-a', { text: '' })));
  await assertFails(owner.collection('dailyGoals').doc('goal-e').set(validGoal('goal-e', 'user-a', { text: 'x'.repeat(101) })));

  // Denied: immutable identity fields on update.
  await assertFails(owner.collection('dailyGoals').doc('goal-a').update({ userId: 'user-b', updatedAt: new Date() }));
  await assertFails(owner.collection('dailyGoals').doc('goal-a').update({ createdAt: new Date(Date.now() + 1000) }));

  // Denied: cross-user and anonymous access.
  await assertFails(other.collection('dailyGoals').doc('goal-a').get());
  await assertFails(other.collection('dailyGoals').doc('goal-a').update({ done: false }));
  await assertFails(anon.collection('dailyGoals').doc('goal-a').get());
  await assertFails(anon.collection('dailyGoals').doc('goal-a').set(validGoal('goal-a', 'user-a')));

  await assertSucceeds(owner.collection('dailyGoals').doc('goal-a').delete());
});

test('tasks: create only in a neutral state, with validated fields', { skip }, async () => {
  const owner = env.authenticatedContext('user-a').firestore();

  // Allowed: the owner creates a valid, not-done, not-rewarded task.
  await assertSucceeds(owner.collection('tasks').doc('task-new').set(validTask('task-new', 'user-a')));
  await assertSucceeds(owner.collection('tasks').doc('task-new').get());

  // Denied: a task cannot be born completed or already rewarded (coin farming).
  await assertFails(owner.collection('tasks').doc('task-done').set(validTask('task-done', 'user-a', { done: true, doneAt: '2026-12-08' })));
  await assertFails(owner.collection('tasks').doc('task-paid').set(validTask('task-paid', 'user-a', { rewarded: true })));
  await assertFails(owner.collection('tasks').doc('task-paid2').set(validTask('task-paid2', 'user-a', { done: true })));

  // Denied: id mismatch and out-of-range validated fields.
  await assertFails(owner.collection('tasks').doc('task-x').set(validTask('other-id', 'user-a')));
  await assertFails(owner.collection('tasks').doc('task-y').set(validTask('task-y', 'user-a', { importance: 4 })));
  await assertFails(owner.collection('tasks').doc('task-z').set(validTask('task-z', 'user-a', { est: 0 })));
  await assertFails(owner.collection('tasks').doc('task-n').set(validTask('task-n', 'user-a', { notes: 'x'.repeat(1001) })));

  // Allowed: a normal completion transition by the owner (done + doneAt together).
  await assertSucceeds(owner.collection('tasks').doc('task-new').update({ done: true, doneAt: '2026-12-08', updatedAt: new Date() }));
});

test('usersPublic: readable by any signed-in user, never writable by a client', { skip }, async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().collection('usersPublic').doc('user-a').set({ uid: 'user-a', username: 'user_a', level: 3 });
  });

  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Allowed: the public mirror is readable by any authenticated user.
  await assertSucceeds(owner.collection('usersPublic').doc('user-a').get());
  await assertSucceeds(other.collection('usersPublic').doc('user-a').get());

  // Denied: anonymous read, and any client write (it is Admin SDK maintained).
  await assertFails(anon.collection('usersPublic').doc('user-a').get());
  await assertFails(owner.collection('usersPublic').doc('user-a').update({ level: 99 }));
  await assertFails(owner.collection('usersPublic').doc('user-b').set({ uid: 'user-b', username: 'x' }));
  await assertFails(owner.collection('usersPublic').doc('user-a').delete());
});

test('server-owned collections are owner-readable and client-write-proof', { skip }, async () => {
  const collections = ['focusSessions', 'focusLocks', 'schedules', 'uploadedDocuments', 'aiConversations', 'coinTransactions'];

  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    for (const name of collections) {
      await db.collection(name).doc(`${name}-1`).set({ userId: 'user-a', payload: 'x' });
    }
  });

  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();
  const anon = env.unauthenticatedContext().firestore();

  for (const name of collections) {
    const id = `${name}-1`;
    // Allowed: the owner can read server-written documents.
    await assertSucceeds(owner.collection(name).doc(id).get());

    // Denied: cross-user and anonymous reads.
    await assertFails(other.collection(name).doc(id).get());
    await assertFails(anon.collection(name).doc(id).get());

    // Denied: every client write, including the owner's (economy/anti-cheat data).
    await assertFails(owner.collection(name).doc(id).update({ payload: 'y' }));
    await assertFails(owner.collection(name).doc(`${name}-2`).set({ userId: 'user-a', payload: 'x' }));
    await assertFails(owner.collection(name).doc(id).delete());
  }
});

test('activeTimers: keyed by uid, owner-read-only, server-write-only', { skip }, async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().collection('activeTimers').doc('user-a').set({ uid: 'user-a', startedAtMs: 1, kind: 'focus' });
  });

  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Allowed: the owner reads their own timer state.
  await assertSucceeds(owner.collection('activeTimers').doc('user-a').get());

  // Denied: another user cannot read it by its uid, and neither can a guest.
  await assertFails(other.collection('activeTimers').doc('user-a').get());
  await assertFails(anon.collection('activeTimers').doc('user-a').get());

  // Denied: anti-cheat timer state is never client-writable, even by its owner.
  await assertFails(owner.collection('activeTimers').doc('user-a').update({ startedAtMs: 0 }));
  await assertFails(owner.collection('activeTimers').doc('user-a').set({ uid: 'user-a', startedAtMs: 0 }));
  await assertFails(owner.collection('activeTimers').doc('user-a').delete());
});

test('friendships: readable only by the two parties, never client-writable', { skip }, async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.collection('friendships').doc('pair-ab').set({ requesterId: 'user-a', addresseeId: 'user-b', status: 'pending' });
    await db.collection('friendships').doc('pair-cd').set({ requesterId: 'user-c', addresseeId: 'user-d', userIds: ['user-c', 'user-d'], status: 'accepted' });
  });

  const requester = env.authenticatedContext('user-a').firestore();
  const addressee = env.authenticatedContext('user-b').firestore();
  const member = env.authenticatedContext('user-c').firestore();
  const outsider = env.authenticatedContext('user-x').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Allowed: both parties of a pair, and a member of the userIds list.
  await assertSucceeds(requester.collection('friendships').doc('pair-ab').get());
  await assertSucceeds(addressee.collection('friendships').doc('pair-ab').get());
  await assertSucceeds(member.collection('friendships').doc('pair-cd').get());

  // Denied: an unrelated signed-in user and an anonymous client.
  await assertFails(outsider.collection('friendships').doc('pair-ab').get());
  await assertFails(outsider.collection('friendships').doc('pair-cd').get());
  await assertFails(anon.collection('friendships').doc('pair-ab').get());

  // Denied: friendship state (accept/block) is server-managed only.
  await assertFails(requester.collection('friendships').doc('pair-ab').update({ status: 'accepted' }));
  await assertFails(requester.collection('friendships').doc('pair-xy').set({ requesterId: 'user-a', addresseeId: 'user-x' }));
  await assertFails(requester.collection('friendships').doc('pair-ab').delete());
});

test('userInventory: owner read via userId or uid, server-write-only', { skip }, async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.collection('userInventory').doc('inv-userid').set({ userId: 'user-a', itemId: 'item-1' });
    await db.collection('userInventory').doc('inv-uid').set({ uid: 'user-a', itemId: 'item-2' });
  });

  const owner = env.authenticatedContext('user-a').firestore();
  const other = env.authenticatedContext('user-b').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Allowed: the owner reads both ownership shapes.
  await assertSucceeds(owner.collection('userInventory').doc('inv-userid').get());
  await assertSucceeds(owner.collection('userInventory').doc('inv-uid').get());

  // Denied: another user and an anonymous client.
  await assertFails(other.collection('userInventory').doc('inv-userid').get());
  await assertFails(other.collection('userInventory').doc('inv-uid').get());
  await assertFails(anon.collection('userInventory').doc('inv-userid').get());

  // Denied: purchases are server-granted, never client-written.
  await assertFails(owner.collection('userInventory').doc('inv-userid').update({ itemId: 'item-9' }));
  await assertFails(owner.collection('userInventory').doc('inv-free').set({ userId: 'user-a', itemId: 'item-9' }));
  await assertFails(owner.collection('userInventory').doc('inv-userid').delete());
});

test('undeclared collections fall through to the default deny', { skip }, async () => {
  const signedIn = env.authenticatedContext('user-a').firestore();
  const anon = env.unauthenticatedContext().firestore();

  for (const name of ['notACollection', 'adminAudit', 'usersPrivate']) {
    await assertFails(signedIn.collection(name).doc('x').get());
    await assertFails(signedIn.collection(name).doc('x').set({ userId: 'user-a', value: 1 }));
    await assertFails(signedIn.collection(name).doc('x').update({ value: 2 }));
    await assertFails(signedIn.collection(name).doc('x').delete());
    await assertFails(anon.collection(name).doc('x').get());
  }
});
