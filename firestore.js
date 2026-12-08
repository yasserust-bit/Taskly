'use strict';

/**
 * firestore.js — Cloud Firestore data-access layer for Taskly
 *
 * All coin & XP mutations occur exclusively on the server via atomic
 * Firestore transactions (`runTransaction`), preventing browser tampering.
 *
 * Collections:
 *   users, usersPublic, userSettings, subjects, tasks, exams, events,
 *   dailyGoals, focusSessions, activeTimers, focusLocks, friendships,
 *   coinTransactions, storeItems, userInventory, studyRooms,
 *   roomParticipants, roomQuizzes, schedules, uploadedDocuments, aiConversations
 */

const crypto = require('node:crypto');
const { db, auth, FieldValue } = require('./firebase-admin');

const HEAVY_SUBJECTS = ['mathematics', 'mechanics', 'physics', 'رياضيات', 'ميكانيكا', 'فيزياء', 'ماث', 'تفاضل'];

function uid() { return crypto.randomUUID(); }
function serverTs() { return FieldValue.serverTimestamp(); }
function today() { return new Date().toISOString().slice(0, 10); }
function addDays(d, n) {
  const dt = new Date(d);
  dt.setDate(dt.getDate() + n);
  return dt.toISOString().slice(0, 10);
}
function clamp(n, a, b) { return Math.min(b, Math.max(a, Number(n) || 0)); }

function isHeavyName(name = '') {
  const lower = String(name).toLowerCase();
  return HEAVY_SUBJECTS.some(h => lower.includes(h));
}

function queryToArr(qs) {
  return qs.docs.map(d => ({ id: d.id, ...d.data() }));
}

function tsToMs(val) {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (val._seconds) return val._seconds * 1000;
  return 0;
}

function computeLevel(xp = 0) {
  return Math.max(1, Math.floor(Math.sqrt((Number(xp) || 0) / 50)) + 1);
}

/* ── Auth Token Verification ─────────────────── */

async function verifyIdToken(token) {
  if (!auth) throw new Error('Firebase Auth غير مهيأ — تأكد من إعداد FIREBASE_* في .env');
  return auth.verifyIdToken(token);
}

/* ── Users & Settings ────────────────────────── */

async function syncPublicProfile(userId, data) {
  await db.collection('usersPublic').doc(userId).set({
    uid: userId,
    username: data.username || '',
    usernameLower: (data.username || '').toLowerCase(),
    displayName: data.displayName || data.username || '',
    photoURL: data.photoURL || '',
    major: data.major || '',
    coins: Number(data.coins) || 0,
    studyMinutes: Number(data.studyMinutes) || 0,
    level: Number(data.level) || 1,
    updatedAt: serverTs()
  }, { merge: true });
}

async function getOrCreateUser(userId, authData = {}) {
  if (!db) throw new Error('Firestore غير مهيأ — أضف بيانات Firebase في ملف .env');
  const ref = db.collection('users').doc(userId);
  const snap = await ref.get();
  if (snap.exists) return { id: snap.id, ...snap.data() };

  const baseName = (authData.displayName || authData.email?.split('@')[0] || `student_${userId.slice(0, 6)}`)
    .replace(/[^a-zA-Z0-9_\u0600-\u06FF.-]/g, '_')
    .slice(0, 24) || `user_${userId.slice(0, 6)}`;
  let username = baseName;
  const dup = await db.collection('usersPublic').where('usernameLower', '==', username.toLowerCase()).limit(1).get();
  if (!dup.empty) username = `${baseName}_${userId.slice(0, 4)}`;

  const nowMs = Date.now();
  const userDoc = {
    uid: userId,
    username,
    usernameLower: username.toLowerCase(),
    email: authData.email || '',
    photoURL: authData.photoURL || '',
    displayName: authData.displayName || username,
    major: '',
    uni: '',
    coins: 0,
    studyMinutes: 0,
    completedTasks: 0,
    xp: 0,
    level: 1,
    demo: false,
    createdAtMs: nowMs,
    createdAt: serverTs(),
    updatedAt: serverTs()
  };

  await ref.set(userDoc);
  await syncPublicProfile(userId, userDoc);

  await db.collection('userSettings').doc(userId).set({
    uid: userId,
    theme: 'auto',
    density: 'comfortable',
    dailyHours: 3,
    focusMin: 25,
    breakMin: 5,
    weekStart: 6,
    soundEnabled: true,
    notifEnabled: true,
    vibrateEnabled: true,
    musicTrack: 'rain',
    musicVolume: 0.45,
    updatedAt: serverTs()
  });

  return { id: userId, ...userDoc };
}

async function updateUserProfile(userId, fields) {
  if (!db) throw new Error('Firestore not initialized');
  const ref = db.collection('users').doc(userId);
  const snap = await ref.get();
  if (!snap.exists) throw new Error('المستخدم غير موجود');
  const current = snap.data();

  const upd = { updatedAt: serverTs() };
  if (fields.username !== undefined) {
    const cleanU = String(fields.username).trim().slice(0, 30);
    if (!/^[a-zA-Z0-9_\u0600-\u06FF.-]{3,30}$/.test(cleanU)) {
      throw new Error('اسم المستخدم لازم يكون من 3 إلى 30 حرف (حروف أو أرقام أو _).');
    }
    if (cleanU.toLowerCase() !== (current.usernameLower || '')) {
      const existing = await db.collection('usersPublic').where('usernameLower', '==', cleanU.toLowerCase()).limit(1).get();
      if (!existing.empty && existing.docs[0].id !== userId) {
        throw new Error('اسم المستخدم ده محجوز بالفعل.');
      }
    }
    upd.username = cleanU;
    upd.usernameLower = cleanU.toLowerCase();
  }
  if (fields.displayName !== undefined) upd.displayName = String(fields.displayName).trim().slice(0, 40);
  if (fields.major !== undefined) upd.major = String(fields.major).trim().slice(0, 50);
  if (fields.uni !== undefined) upd.uni = String(fields.uni).trim().slice(0, 50);
  if (fields.photoURL !== undefined) upd.photoURL = String(fields.photoURL).trim().slice(0, 1000);

  await ref.update(upd);
  const after = (await ref.get()).data();
  await syncPublicProfile(userId, after);
  return { id: userId, ...after };
}

async function updateSettings(userId, fields) {
  if (!db) throw new Error('Firestore not initialized');
  await db.collection('userSettings').doc(userId).set({ uid: userId, ...fields, updatedAt: serverTs() }, { merge: true });
}

/* ── Server-Side Coin & XP Economy ───────────── */

async function awardCoins(userId, amount, reason, refType = 'manual', refId = null, extraUserUpdates = {}) {
  if (!db) throw new Error('Firestore not initialized');
  const coins = Math.round(Number(amount));
  if (!Number.isFinite(coins) || coins <= 0) throw new Error('قيمة الكوينز غير صالحة');

  const userRef = db.collection('users').doc(userId);
  const txRef = db.collection('coinTransactions').doc(uid());
  const nowMs = Date.now();
  let newCoins = 0;

  await db.runTransaction(async t => {
    const snap = await t.get(userRef);
    if (!snap.exists) throw new Error('المستخدم غير موجود');
    const cur = snap.data();
    newCoins = (cur.coins || 0) + coins;
    const newXp = (cur.xp || 0) + coins;
    const newLevel = computeLevel(newXp);

    const patch = {
      coins: newCoins,
      xp: newXp,
      level: newLevel,
      updatedAt: serverTs()
    };
    if (extraUserUpdates.addMinutes) patch.studyMinutes = (cur.studyMinutes || 0) + extraUserUpdates.addMinutes;
    if (extraUserUpdates.addTasks) patch.completedTasks = (cur.completedTasks || 0) + extraUserUpdates.addTasks;

    t.update(userRef, patch);
    t.set(txRef, {
      id: txRef.id,
      userId,
      type: 'credit',
      amount: coins,
      reason: String(reason || ''),
      refType,
      refId: refId || null,
      status: 'validated',
      createdAtMs: nowMs,
      createdAt: serverTs()
    });
  });

  const userSnap = await userRef.get();
  if (userSnap.exists) await syncPublicProfile(userId, userSnap.data());
  return { id: txRef.id, amount: coins, totalCoins: newCoins };
}

async function getCoinLedger(userId, limit = 30) {
  if (!db) throw new Error('Firestore not initialized');
  const snap = await db.collection('coinTransactions').where('userId', '==', userId).get();
  return queryToArr(snap)
    .sort((a, b) => (b.createdAtMs || tsToMs(b.createdAt)) - (a.createdAtMs || tsToMs(a.createdAt)))
    .slice(0, limit)
    .map(l => ({
      id: l.id,
      type: l.type || 'credit',
      amount: l.amount,
      reason: l.reason,
      refType: l.refType,
      refId: l.refId,
      status: l.status || 'validated',
      createdAt: l.createdAtMs || tsToMs(l.createdAt)
    }));
}

/* ── Subjects ────────────────────────────────── */

async function getSubjects(userId) {
  const snap = await db.collection('subjects').where('userId', '==', userId).get();
  return queryToArr(snap).sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
}

async function createSubject(userId, data) {
  const id = uid();
  const name = String(data.name || '').trim().slice(0, 60);
  const doc = {
    id, userId, name,
    code: String(data.code || '').trim().slice(0, 20),
    teacher: String(data.teacher || '').trim().slice(0, 50),
    mark: Number(data.mark) || 0,
    weekly: Number(data.weekly) || 0,
    isHeavy: data.isHeavy !== undefined ? Boolean(data.isHeavy) : isHeavyName(name),
    createdAtMs: Date.now(),
    createdAt: serverTs()
  };
  await db.collection('subjects').doc(id).set(doc);
  return doc;
}

async function updateSubject(userId, subjectId, data) {
  const ref = db.collection('subjects').doc(subjectId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) throw new Error('Not found');
  const upd = { updatedAt: serverTs() };
  if (data.name !== undefined) {
    upd.name = String(data.name).trim().slice(0, 60);
    upd.isHeavy = data.isHeavy !== undefined ? Boolean(data.isHeavy) : isHeavyName(upd.name);
  } else if (data.isHeavy !== undefined) {
    upd.isHeavy = Boolean(data.isHeavy);
  }
  if (data.code !== undefined) upd.code = String(data.code).trim().slice(0, 20);
  if (data.teacher !== undefined) upd.teacher = String(data.teacher).trim().slice(0, 50);
  if (data.mark !== undefined) upd.mark = Number(data.mark) || 0;
  if (data.weekly !== undefined) upd.weekly = Number(data.weekly) || 0;
  await ref.update(upd);
  return { id: subjectId, ...snap.data(), ...upd };
}

async function deleteSubject(userId, subjectId) {
  const ref = db.collection('subjects').doc(subjectId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) throw new Error('Not found');

  // Clean up subject tasks & exams (cascading delete)
  const [tasksSnap, examsSnap, eventsSnap] = await Promise.all([
    db.collection('tasks').where('userId', '==', userId).where('subjectId', '==', subjectId).get(),
    db.collection('exams').where('userId', '==', userId).where('subjectId', '==', subjectId).get(),
    db.collection('events').where('userId', '==', userId).where('subjectId', '==', subjectId).get()
  ]);
  const batch = db.batch();
  tasksSnap.docs.forEach(d => batch.delete(d.ref));
  examsSnap.docs.forEach(d => batch.delete(d.ref));
  eventsSnap.docs.forEach(d => batch.update(d.ref, { subjectId: '' }));
  batch.delete(ref);
  await batch.commit();
}

/* ── Tasks ───────────────────────────────────── */

async function getTasks(userId) {
  const snap = await db.collection('tasks').where('userId', '==', userId).get();
  return queryToArr(snap).sort((a, b) => String(a.due || '').localeCompare(String(b.due || '')));
}

async function createTask(userId, data) {
  const id = uid();
  const doc = {
    id, userId,
    subjectId: data.subjectId || null,
    title: String(data.title || '').trim().slice(0, 140),
    due: data.due || today(),
    importance: clamp(data.importance || 2, 1, 3),
    est: clamp(data.est || 45, 5, 1440),
    done: false,
    doneAt: null,
    notes: String(data.notes || '').trim().slice(0, 1000),
    rewarded: false,
    created: data.created || today(),
    createdAtMs: Date.now(),
    createdAt: serverTs()
  };
  await db.collection('tasks').doc(id).set(doc);
  return doc;
}

async function toggleTask(userId, taskId) {
  if (!db) throw new Error('Firestore not initialized');
  const taskRef = db.collection('tasks').doc(taskId);
  const userRef = db.collection('users').doc(userId);
  // Deterministic ledger id: a task can only ever produce ONE reward entry, so a
  // crashed or retried request cannot pay twice. The ledger stays authoritative.
  const ledgerRef = db.collection('coinTransactions').doc(`task_${taskId}`);

  let taskData = null;
  let coinsEarned = 0;
  let paidTotal = null;

  await db.runTransaction(async t => {
    // The callback is re-run from scratch when Firestore retries a contended
    // transaction, so per-attempt outcome must be reset or an aborted attempt
    // could report a reward that was never committed.
    coinsEarned = 0;
    paidTotal = null;

    // ── All reads first (Firestore requires reads before writes) ──
    const snap = await t.get(taskRef);
    if (!snap.exists || snap.data().userId !== userId) throw new Error('المهمة غير موجودة');
    const current = snap.data();

    const newDone = !current.done;
    const upd = { done: newDone, doneAt: newDone ? today() : null, updatedAt: serverTs() };

    let reward = 0;
    let userDoc = null;

    if (newDone && !current.rewarded) {
      let heavy = false;
      if (current.subjectId) {
        const subSnap = await t.get(db.collection('subjects').doc(current.subjectId));
        if (subSnap.exists) {
          const sub = subSnap.data();
          heavy = !!(sub.isHeavy || isHeavyName(sub.name));
        }
      }
      const userSnap = await t.get(userRef);
      if (!userSnap.exists) throw new Error('المستخدم غير موجود');
      userDoc = userSnap.data();

      const ledgerSnap = await t.get(ledgerRef);
      upd.rewarded = true;
      if (!ledgerSnap.exists) reward = heavy ? 60 : 30;
    }

    // ── Writes: task, balance and ledger commit or roll back together ──
    t.update(taskRef, upd);

    if (reward > 0 && userDoc) {
      const totalCoins = (userDoc.coins || 0) + reward;
      const totalXp = (userDoc.xp || 0) + reward;
      t.update(userRef, {
        coins: totalCoins,
        xp: totalXp,
        level: computeLevel(totalXp),
        completedTasks: (userDoc.completedTasks || 0) + 1,
        updatedAt: serverTs()
      });
      t.set(ledgerRef, {
        id: ledgerRef.id,
        userId,
        type: 'credit',
        amount: reward,
        reason: reward === 60
          ? `إنجاز مهمة مادة ثقيلة: ${current.title}`
          : `إنجاز مهمة: ${current.title}`,
        refType: 'task',
        refId: taskId,
        status: 'validated',
        createdAtMs: Date.now(),
        createdAt: serverTs()
      });
      coinsEarned = reward;
      paidTotal = totalCoins;
    }

    taskData = { ...current, ...upd };
  });

  if (paidTotal !== null) {
    const userSnap = await userRef.get();
    if (userSnap.exists) await syncPublicProfile(userId, userSnap.data());
  }

  return { task: { id: taskId, ...taskData }, coinsEarned };
}

async function updateTask(userId, taskId, data) {
  const ref = db.collection('tasks').doc(taskId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) throw new Error('Not found');
  const upd = { updatedAt: serverTs() };
  if (data.title !== undefined) upd.title = String(data.title).trim().slice(0, 140);
  if (data.due !== undefined) upd.due = data.due;
  if (data.notes !== undefined) upd.notes = String(data.notes).trim().slice(0, 1000);
  if (data.subjectId !== undefined) upd.subjectId = data.subjectId || null;
  if (data.importance !== undefined) upd.importance = clamp(data.importance, 1, 3);
  if (data.est !== undefined) upd.est = clamp(data.est, 5, 1440);
  await ref.update(upd);
  return { id: taskId, ...snap.data(), ...upd };
}

async function deleteTask(userId, taskId) {
  const ref = db.collection('tasks').doc(taskId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) throw new Error('Not found');
  await ref.delete();
}

/* ── Exams ───────────────────────────────────── */

async function getExams(userId) {
  const snap = await db.collection('exams').where('userId', '==', userId).get();
  return queryToArr(snap).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

async function createExam(userId, data) {
  const id = uid();
  const doc = {
    id, userId,
    subjectId: data.subjectId || null,
    title: String(data.title || '').trim().slice(0, 100),
    date: data.date || today(),
    time: String(data.time || ''),
    place: String(data.place || '').slice(0, 60),
    topics: Array.isArray(data.topics) ? data.topics.slice(0, 40) : [],
    createdAt: serverTs()
  };
  await db.collection('exams').doc(id).set(doc);
  return doc;
}

async function updateExam(userId, examId, data) {
  const ref = db.collection('exams').doc(examId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) throw new Error('Not found');
  const upd = { updatedAt: serverTs() };
  ['title', 'date', 'time', 'place', 'subjectId', 'topics'].forEach(k => {
    if (data[k] !== undefined) upd[k] = data[k];
  });
  await ref.update(upd);
  return { id: examId, ...snap.data(), ...upd };
}

async function toggleExamTopic(userId, examId, topicIndex) {
  const ref = db.collection('exams').doc(examId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) throw new Error('الامتحان غير موجود');
  const topics = Array.isArray(snap.data().topics) ? [...snap.data().topics] : [];
  if (topics[topicIndex]) topics[topicIndex] = { ...topics[topicIndex], d: !topics[topicIndex].d };
  await ref.update({ topics, updatedAt: serverTs() });
}

async function deleteExam(userId, examId) {
  const ref = db.collection('exams').doc(examId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) throw new Error('Not found');
  await ref.delete();
}

/* ── Events ──────────────────────────────────── */

async function getEvents(userId) {
  const snap = await db.collection('events').where('userId', '==', userId).get();
  return queryToArr(snap).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

async function createEvent(userId, data) {
  const id = uid();
  const doc = {
    id, userId,
    subjectId: data.subjectId || '',
    title: String(data.title || '').trim().slice(0, 100),
    date: data.date || today(),
    time: String(data.time || ''),
    end: String(data.end || data.endTime || ''),
    type: String(data.type || 'lecture'),
    createdAt: serverTs()
  };
  await db.collection('events').doc(id).set(doc);
  return doc;
}

async function updateEvent(userId, eventId, data) {
  const ref = db.collection('events').doc(eventId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) throw new Error('Not found');
  const upd = { updatedAt: serverTs() };
  ['title', 'date', 'time', 'type', 'subjectId'].forEach(k => {
    if (data[k] !== undefined) upd[k] = data[k];
  });
  if (data.end !== undefined || data.endTime !== undefined) upd.end = data.end ?? data.endTime;
  await ref.update(upd);
  return { id: eventId, ...snap.data(), ...upd };
}

async function deleteEvent(userId, eventId) {
  const ref = db.collection('events').doc(eventId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) throw new Error('Not found');
  await ref.delete();
}

/* ── Daily Goals ─────────────────────────────── */

async function getDailyGoalsMap(userId) {
  const snap = await db.collection('dailyGoals').where('userId', '==', userId).get();
  const goals = {};
  for (const d of snap.docs) {
    const g = d.data();
    const dateKey = g.date || today();
    if (!goals[dateKey]) goals[dateKey] = [];
    goals[dateKey].push({ id: d.id, text: g.text, done: !!g.done });
  }
  return goals;
}

async function createDailyGoal(userId, date, text) {
  const id = uid();
  const doc = {
    id, userId,
    date: date || today(),
    text: String(text || '').trim().slice(0, 100),
    done: false,
    createdAt: serverTs()
  };
  await db.collection('dailyGoals').doc(id).set(doc);
  return doc;
}

async function toggleDailyGoal(userId, goalId) {
  const ref = db.collection('dailyGoals').doc(goalId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) return;
  await ref.update({ done: !snap.data().done, updatedAt: serverTs() });
}

async function deleteDailyGoal(userId, goalId) {
  const ref = db.collection('dailyGoals').doc(goalId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) return;
  await ref.delete();
}

/* ── Focus Lock State ────────────────────────── */

async function getFocusLock(userId, date = today()) {
  const snap = await db.collection('focusLocks').doc(`${userId}_${date}`).get();
  return snap.exists ? { date: snap.data().date, used: snap.data().used || 0, active: !!snap.data().active } : { date, used: 0, active: false };
}

async function updateFocusLock(userId, fields, date = today()) {
  const ref = db.collection('focusLocks').doc(`${userId}_${date}`);
  const snap = await ref.get();
  const cur = snap.exists ? snap.data() : { used: 0, active: false };
  const next = {
    userId,
    date,
    used: fields.used !== undefined ? clamp(fields.used, 0, 10) : (cur.used || 0),
    active: fields.active !== undefined ? Boolean(fields.active) : Boolean(cur.active),
    updatedAt: serverTs()
  };
  await ref.set(next);
  return { date, used: next.used, active: next.active };
}

/* ── Focus Sessions & Server-Side Timer Anti-Cheat ── */

async function startActiveTimer(userId, data = {}) {
  const nowMs = Date.now();
  const id = uid();
  const doc = {
    id,
    userId,
    subjectId: data.subjectId || null,
    taskId: data.taskId || null,
    mode: String(data.mode || 'timer').slice(0, 20),
    targetMinutes: clamp(data.targetMinutes || 25, 1, 240),
    startedAt: nowMs,
    lastHeartbeat: nowMs,
    awardedMinutes: 0,
    watchSeconds: 0,
    watchAwardedMinutes: 0,
    active: true,
    updatedAt: serverTs()
  };
  // Single active timer doc per user enables clean reload/reconnection recovery
  await db.collection('activeTimers').doc(userId).set(doc);
  return doc;
}

async function getActiveTimer(userId) {
  const snap = await db.collection('activeTimers').doc(userId).get();
  if (!snap.exists || !snap.data().active) return null;
  return snap.data();
}

async function heartbeatActiveTimer(userId, { timerId, watchVerified, readVerified }) {
  const timerRef = db.collection('activeTimers').doc(userId);
  const nowMs = Date.now();
  let newStudyMinutes = 0;
  let newWatchMin = 0;
  let activeId = timerId;

  await db.runTransaction(async t => {
    const snap = await t.get(timerRef);
    if (!snap.exists) throw new Error('الجلسة غير نشطة');
    const timer = snap.data();
    if (!timer.active || (timerId && timer.id !== timerId)) {
      throw new Error('الجلسة غير نشطة');
    }
    activeId = timer.id;

    const elapsedTotalMin = Math.floor((nowMs - timer.startedAt) / 60000);
    const maxAllowed = Math.min(elapsedTotalMin, (timer.targetMinutes || 25) + 5);
    newStudyMinutes = Math.max(0, maxAllowed - (timer.awardedMinutes || 0));

    const patch = {
      lastHeartbeat: nowMs,
      awardedMinutes: (timer.awardedMinutes || 0) + newStudyMinutes,
      updatedAt: serverTs()
    };

    if (watchVerified === true || readVerified === true) {
      const sinceHbSec = Math.min(45, Math.max(0, Math.round((nowMs - timer.lastHeartbeat) / 1000) || 20));
      const newWatchSec = (timer.watchSeconds || 0) + sinceHbSec;
      const totalWatchMin = Math.floor(newWatchSec / 60);
      newWatchMin = Math.max(0, totalWatchMin - (timer.watchAwardedMinutes || 0));
      patch.watchSeconds = newWatchSec;
      if (newWatchMin > 0) {
        patch.watchAwardedMinutes = (timer.watchAwardedMinutes || 0) + newWatchMin;
      }
    }

    t.update(timerRef, patch);
  });

  let coinsAdded = 0;
  if (newStudyMinutes > 0) {
    const studyCoins = newStudyMinutes * 2;
    await awardCoins(userId, studyCoins, `مذاكرة موثقة (${newStudyMinutes} دقيقة)`, 'focusSession', activeId, { addMinutes: newStudyMinutes });
    coinsAdded += studyCoins;
  }
  if (newWatchMin > 0) {
    const label = watchVerified ? `مشاهدة شرح موثقة (${newWatchMin} د)` : `قراءة PDF موثقة (${newWatchMin} د)`;
    await awardCoins(userId, newWatchMin, label, watchVerified ? 'watch' : 'read', activeId);
    coinsAdded += newWatchMin;
  }

  const userSnap = await db.collection('users').doc(userId).get();
  return { coinsAdded, totalCoins: userSnap.exists ? (userSnap.data().coins || 0) : 0 };
}

async function finishActiveTimer(userId, { timerId, minutes, subjectId, taskId, source }) {
  const timerRef = db.collection('activeTimers').doc(userId);
  const nowMs = Date.now();

  let sessionMinutes = 0;
  let unrewardedMin = 0;
  let alreadyAwardedMin = 0;
  let resolvedSubjectId = subjectId || null;
  let resolvedTaskId = taskId || null;
  let resolvedSource = String(source || 'timer');
  let resolvedTimerId = timerId || null;

  await db.runTransaction(async t => {
    const snap = await t.get(timerRef);
    const timer = snap.exists ? snap.data() : null;

    if (timer && timer.active && (!timerId || timer.id === timerId)) {
      const realElapsedMin = Math.max(0, Math.round((nowMs - timer.startedAt) / 60000));
      const requestedMin = Math.max(0, Math.round(Number(minutes) || 0));
      sessionMinutes = Math.min(requestedMin || realElapsedMin, realElapsedMin + 1, (timer.targetMinutes || 25) + 5);
      alreadyAwardedMin = timer.awardedMinutes || 0;
      unrewardedMin = Math.max(0, sessionMinutes - alreadyAwardedMin);
      resolvedSubjectId = resolvedSubjectId || timer.subjectId || null;
      resolvedTaskId = resolvedTaskId || timer.taskId || null;
      resolvedSource = timer.mode || resolvedSource;
      resolvedTimerId = timer.id;
      t.update(timerRef, { active: false, endedAt: nowMs, updatedAt: serverTs() });
    } else {
      sessionMinutes = clamp(Math.round(Number(minutes) || 0), 0, 240);
    }
  });

  if (unrewardedMin > 0) {
    const extraCoins = unrewardedMin * 2;
    await awardCoins(userId, extraCoins, `مذاكرة موثقة (${unrewardedMin} دقيقة)`, 'focusSession', resolvedTimerId, { addMinutes: unrewardedMin });
  }

  const coinsEarned = (alreadyAwardedMin + unrewardedMin) * 2;
  if (sessionMinutes >= 1) {
    const sessId = uid();
    await db.collection('focusSessions').doc(sessId).set({
      id: sessId,
      userId,
      subjectId: resolvedSubjectId,
      taskId: resolvedTaskId,
      date: today(),
      minutes: sessionMinutes,
      source: resolvedSource,
      coinsEarned,
      ts: nowMs,
      createdAt: serverTs()
    });
  }

  return { sessionMinutes, coinsEarned };
}

async function addManualSession(userId, { subjectId, date, minutes }) {
  const id = uid();
  const safeMin = clamp(Math.round(Number(minutes) || 0), 1, 720);
  await db.collection('focusSessions').doc(id).set({
    id, userId,
    subjectId: subjectId || null,
    taskId: null,
    date: date || today(),
    minutes: safeMin,
    source: 'manual',
    coinsEarned: 0,
    ts: Date.now(),
    createdAt: serverTs()
  });
  return { id, userId, subjectId: subjectId || null, date: date || today(), minutes: safeMin, source: 'manual' };
}

async function deleteSession(userId, sessionId) {
  const ref = db.collection('focusSessions').doc(sessionId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== userId) return;
  await ref.delete();
}

async function getFocusSessions(userId) {
  const snap = await db.collection('focusSessions').where('userId', '==', userId).get();
  return queryToArr(snap).sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

/* ── Friends (privacy-safe via usersPublic) ──── */

async function findPublicUserByUsername(username) {
  const clean = String(username || '').trim().toLowerCase();
  if (!clean) return null;
  const snap = await db.collection('usersPublic').where('usernameLower', '==', clean).limit(1).get();
  if (snap.empty) return null;
  return { id: snap.docs[0].id, ...snap.docs[0].data() };
}

function calculateStreakFromDocs(sessions, tasks) {
  const set = new Set([
    ...sessions.map(s => s.date),
    ...tasks.filter(t => t.done && t.doneAt).map(t => t.doneAt)
  ]);
  let d = today();
  if (!set.has(d)) d = addDays(d, -1);
  let count = 0;
  while (set.has(d)) { count++; d = addDays(d, -1); }
  return count;
}

async function getFriendsSummary(userId, onlineSet = new Set()) {
  const [reqSnap, recvSnap] = await Promise.all([
    db.collection('friendships').where('requesterId', '==', userId).get(),
    db.collection('friendships').where('addresseeId', '==', userId).get()
  ]);

  const all = [...queryToArr(reqSnap), ...queryToArr(recvSnap)];
  const t = today();
  const friends = [];
  const incoming = [];
  const outgoing = [];

  const profileIds = new Set();
  all.forEach(f => {
    profileIds.add(f.requesterId === userId ? f.addresseeId : f.requesterId);
  });

  const profiles = new Map();
  await Promise.all(Array.from(profileIds).map(async pid => {
    const ps = await db.collection('usersPublic').doc(pid).get();
    if (ps.exists) profiles.set(pid, ps.data());
  }));

  for (const f of all) {
    const otherId = f.requesterId === userId ? f.addresseeId : f.requesterId;
    const p = profiles.get(otherId) || { uid: otherId, username: 'user', displayName: 'طالب', major: '', coins: 0, photoURL: '' };

    if (f.status === 'accepted') {
      const [sessSnap, taskSnap] = await Promise.all([
        db.collection('focusSessions').where('userId', '==', otherId).get(),
        db.collection('tasks').where('userId', '==', otherId).where('done', '==', true).get()
      ]);
      const sessions = queryToArr(sessSnap);
      const tasks = queryToArr(taskSnap);
      const minutesToday = sessions.filter(s => s.date === t).reduce((a, s) => a + (s.minutes || 0), 0);
      friends.push({
        id: otherId,
        username: p.username,
        name: p.displayName || p.username,
        photoURL: p.photoURL || '',
        major: p.major || '',
        coins: p.coins || 0,
        online: onlineSet.has(otherId),
        minutesToday,
        streak: calculateStreakFromDocs(sessions, tasks)
      });
    } else if (f.status === 'pending' && f.addresseeId === userId) {
      incoming.push({
        requestId: f.id,
        userId: otherId,
        username: p.username,
        display_name: p.displayName || p.username,
        photoURL: p.photoURL || '',
        major: p.major || ''
      });
    } else if (f.status === 'pending' && f.requesterId === userId) {
      outgoing.push({
        requestId: f.id,
        userId: otherId,
        username: p.username,
        display_name: p.displayName || p.username
      });
    }
  }

  return { friends, incoming, outgoing };
}

async function sendFriendRequestByUsername(requesterId, username) {
  const target = await findPublicUserByUsername(username);
  if (!target) throw new Error('مفيش مستخدم بالاسم ده.');
  if (target.id === requesterId) throw new Error('ماينفعش تبعت طلب لنفسك.');

  const pairId = [requesterId, target.id].sort().join('_');
  const ref = db.collection('friendships').doc(pairId);
  const existing = await ref.get();

  if (existing.exists) {
    const f = existing.data();
    if (f.status === 'accepted') throw new Error('أنتو صحاب بالفعل.');
    if (f.requesterId === target.id && f.status === 'pending') {
      await ref.update({ status: 'accepted', updatedAt: serverTs() });
      return { autoAccepted: true, message: 'تم قبول طلب الصداقة تلقائيًا!' };
    }
    if (f.status === 'pending') throw new Error('طلب الصداقة مبعوت بالفعل.');
  }

  await ref.set({
    id: pairId,
    userIds: [requesterId, target.id],
    requesterId,
    addresseeId: target.id,
    status: 'pending',
    createdAt: serverTs(),
    updatedAt: serverTs()
  });
  return { autoAccepted: false, message: `اتبعث طلب الصداقة لـ ${target.displayName || target.username}` };
}

async function respondFriendRequest(userId, requestId, action) {
  const ref = db.collection('friendships').doc(requestId);
  const snap = await ref.get();
  if (!snap.exists) throw new Error('الطلب غير موجود');
  const f = snap.data();
  if (f.addresseeId !== userId || f.status !== 'pending') throw new Error('غير مصرح');
  if (action === 'accept') {
    await ref.update({ status: 'accepted', updatedAt: serverTs() });
  } else {
    await ref.delete();
  }
}

async function removeFriend(userId, friendId) {
  const pairId = [userId, friendId].sort().join('_');
  const ref = db.collection('friendships').doc(pairId);
  const snap = await ref.get();
  if (snap.exists && (snap.data().requesterId === userId || snap.data().addresseeId === userId)) {
    await ref.delete();
  }
}

/* ── Store (EMPTY by design — ready for future items) ── */

async function getStoreItems() {
  const snap = await db.collection('storeItems').where('available', '==', true).get();
  return queryToArr(snap);
}

/* ── Study Rooms & Quizzes ───────────────────── */

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[crypto.randomInt(chars.length)];
  return out;
}

async function getRoomByIdOrCode(idOrCode) {
  if (idOrCode) {
    const byId = await db.collection('studyRooms').doc(String(idOrCode)).get();
    if (byId.exists) return { id: byId.id, ...byId.data() };
    const byCode = await db.collection('studyRooms').where('code', '==', String(idOrCode).toUpperCase()).limit(1).get();
    if (!byCode.empty) return { id: byCode.docs[0].id, ...byCode.docs[0].data() };
  }
  return null;
}

async function listRoomsForUser(userId, getActiveCountFn) {
  const openSnap = await db.collection('studyRooms').where('status', '==', 'open').get();
  const openRaw = queryToArr(openSnap).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  const hostIds = Array.from(new Set(openRaw.map(r => r.hostId)));
  const hosts = new Map();
  await Promise.all(hostIds.map(async hid => {
    const ps = await db.collection('usersPublic').doc(hid).get();
    if (ps.exists) hosts.set(hid, ps.data());
  }));

  const openRooms = openRaw.map(r => {
    const h = hosts.get(r.hostId);
    return {
      id: r.id,
      code: r.code,
      title: r.title,
      subjectName: r.subjectName || '',
      hostId: r.hostId,
      hostName: h ? (h.displayName || h.username) : 'طالب',
      maxParticipants: r.maxParticipants || 5,
      activeCount: getActiveCountFn ? getActiveCountFn(r.id) : 0,
      createdAt: r.createdAtMs || 0
    };
  });

  const partSnap = await db.collection('roomParticipants').where('userId', '==', userId).get();
  const pastRooms = [];
  for (const d of partSnap.docs) {
    const p = d.data();
    const rs = await db.collection('studyRooms').doc(p.roomId).get();
    if (rs.exists && rs.data().status === 'closed') {
      const rm = rs.data();
      pastRooms.push({
        id: rs.id,
        code: rm.code,
        title: rm.title,
        subjectName: rm.subjectName || '',
        endedAt: rm.endedAtMs || 0,
        total_score: p.totalScore || 0,
        bonus_awarded: p.bonusAwarded || 0
      });
    }
  }
  pastRooms.sort((a, b) => b.endedAt - a.endedAt);

  return { openRooms, pastRooms: pastRooms.slice(0, 10) };
}

async function createRoom(hostId, { title, subjectName }) {
  const id = uid();
  let code = makeRoomCode();
  for (let i = 0; i < 5; i++) {
    const dup = await db.collection('studyRooms').where('code', '==', code).limit(1).get();
    if (dup.empty) break;
    code = makeRoomCode();
  }
  const nowMs = Date.now();
  const doc = {
    id, code,
    title: String(title || 'جلسة مذاكرة جماعية').trim().slice(0, 80),
    subjectName: String(subjectName || '').trim().slice(0, 50),
    hostId,
    maxParticipants: 5,
    status: 'open',
    createdAtMs: nowMs,
    createdAt: serverTs()
  };
  await db.collection('studyRooms').doc(id).set(doc);
  return doc;
}

async function upsertRoomParticipant(roomId, userId, role = 'listener', extra = {}) {
  const id = `${roomId}_${userId}`;
  const ref = db.collection('roomParticipants').doc(id);
  const snap = await ref.get();
  if (!snap.exists) {
    await ref.set({
      id, roomId, userId, role,
      speakSeconds: 0,
      messagesCount: 0,
      questionsCount: 0,
      quizPoints: 0,
      totalScore: 0,
      bonusAwarded: 0,
      joinedAt: serverTs(),
      ...extra
    });
  } else if (Object.keys(extra).length) {
    await ref.update(extra);
  }
}

async function incrementRoomActivity(roomId, userId, { speakDelta = 0, msgDelta = 0, qDelta = 0, quizDelta = 0 }) {
  const id = `${roomId}_${userId}`;
  const ref = db.collection('roomParticipants').doc(id);
  let totalScore = 0;
  await db.runTransaction(async t => {
    const snap = await t.get(ref);
    const cur = snap.exists ? snap.data() : {
      id, roomId, userId, role: 'listener',
      speakSeconds: 0, messagesCount: 0, questionsCount: 0, quizPoints: 0, bonusAwarded: 0
    };
    const speakSeconds = (cur.speakSeconds || 0) + speakDelta;
    const messagesCount = (cur.messagesCount || 0) + msgDelta;
    const questionsCount = (cur.questionsCount || 0) + qDelta;
    const quizPoints = (cur.quizPoints || 0) + quizDelta;
    totalScore = quizPoints + questionsCount * 5 + messagesCount * 2 + Math.floor(speakSeconds / 10);

    t.set(ref, {
      ...cur,
      speakSeconds,
      messagesCount,
      questionsCount,
      quizPoints,
      totalScore,
      updatedAt: serverTs()
    }, { merge: true });
  });
  return totalScore;
}

async function getRoomLeaderboard(roomId) {
  const snap = await db.collection('roomParticipants').where('roomId', '==', roomId).get();
  const rows = queryToArr(snap).sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0));
  const profiles = new Map();
  await Promise.all(rows.map(async r => {
    const ps = await db.collection('usersPublic').doc(r.userId).get();
    if (ps.exists) profiles.set(r.userId, ps.data());
  }));
  return rows.map(r => {
    const p = profiles.get(r.userId) || {};
    return {
      userId: r.userId,
      name: p.displayName || p.username || 'طالب',
      username: p.username || '',
      photoURL: p.photoURL || '',
      speakSeconds: r.speakSeconds || 0,
      messagesCount: r.messagesCount || 0,
      questionsCount: r.questionsCount || 0,
      quizPoints: r.quizPoints || 0,
      totalScore: r.totalScore || 0,
      bonusAwarded: r.bonusAwarded || 0
    };
  });
}

async function createRoomQuiz(roomId, hostId, { title, questions }) {
  // Close previous open quizzes in this room
  const prev = await db.collection('roomQuizzes').where('roomId', '==', roomId).where('status', '==', 'open').get();
  const batch = db.batch();
  prev.docs.forEach(d => batch.update(d.ref, { status: 'closed' }));
  await batch.commit();

  const id = uid();
  const doc = {
    id, roomId, hostId,
    title: String(title || 'كويز سريع').trim().slice(0, 100),
    questions: Array.isArray(questions) ? questions.slice(0, 10) : [],
    status: 'open',
    createdAtMs: Date.now(),
    createdAt: serverTs()
  };
  await db.collection('roomQuizzes').doc(id).set(doc);
  return doc;
}

async function getActiveRoomQuiz(roomId) {
  const snap = await db.collection('roomQuizzes').where('roomId', '==', roomId).where('status', '==', 'open').get();
  if (snap.empty) return null;
  const rows = queryToArr(snap).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  const qz = rows[0];
  return {
    id: qz.id,
    title: qz.title,
    questions: (qz.questions || []).map((q, index) => ({ index, q: q.q, options: q.options }))
  };
}

async function submitRoomQuizAnswer(roomId, quizId, userId, qIndex, choice) {
  const quizSnap = await db.collection('roomQuizzes').doc(quizId).get();
  if (!quizSnap.exists) throw new Error('الكويز غير موجود');
  const quiz = quizSnap.data();
  if (quiz.roomId !== roomId || quiz.status !== 'open') throw new Error('الكويز انتهى');

  const qItem = (quiz.questions || [])[qIndex];
  if (!qItem) throw new Error('رقم السؤال غير صحيح');

  const ansRef = db.collection('roomQuizzes').doc(quizId).collection('answers').doc(`${userId}_${qIndex}`);
  const exists = await ansRef.get();
  if (exists.exists) throw new Error('أنت جاوبت على السؤال ده بالفعل');

  const isCorrect = Number(qItem.correct) === Number(choice);
  const points = isCorrect ? 20 : 3;

  await ansRef.set({
    userId, quizId, qIndex: Number(qIndex), choice: Number(choice), isCorrect, points, createdAt: serverTs()
  });

  await incrementRoomActivity(roomId, userId, { quizDelta: points });
  return { isCorrect, points, correctChoice: Number(qItem.correct) };
}

async function closeRoomQuizzes(roomId) {
  const snap = await db.collection('roomQuizzes').where('roomId', '==', roomId).where('status', '==', 'open').get();
  const batch = db.batch();
  snap.docs.forEach(d => batch.update(d.ref, { status: 'closed' }));
  await batch.commit();
}

async function endRoomAndAwardBonuses(roomId) {
  const rows = await getRoomLeaderboard(roomId);
  const eligible = rows.filter(r => r.totalScore > 0);
  const awarded = [];

  if (eligible.length >= 2) {
    const prizes = [50, 30, 15];
    for (let i = 0; i < Math.min(eligible.length, prizes.length); i++) {
      const r = eligible[i];
      if (r.bonusAwarded > 0) continue;
      const pts = prizes[i];
      await db.collection('roomParticipants').doc(`${roomId}_${r.userId}`).update({ bonusAwarded: pts });
      await awardCoins(r.userId, pts, `مكافأة تفاعل في الروم (المركز #${i + 1})`, 'room', roomId);
      awarded.push({ userId: r.userId, name: r.name, coins: pts });
    }
  }

  await closeRoomQuizzes(roomId);
  await db.collection('studyRooms').doc(roomId).update({
    status: 'closed',
    endedAtMs: Date.now(),
    endedAt: serverTs()
  });

  return awarded;
}

/* ── AI History, Schedules, Uploaded Docs ────── */

async function saveAiHistory(userId, { kind, title, content, conversationId }) {
  const id = uid();
  await db.collection('aiConversations').doc(id).set({
    id, userId,
    conversationId: conversationId || 'default',
    kind: kind || 'chat',
    title: String(title || '').slice(0, 100),
    content: content || {},
    createdAtMs: Date.now(),
    createdAt: serverTs()
  });
  return id;
}

async function getAiHistory(userId, kind = null, limit = 15) {
  const snap = await db.collection('aiConversations').where('userId', '==', userId).get();
  let rows = queryToArr(snap).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  if (kind) rows = rows.filter(r => r.kind === kind);
  return rows.slice(0, limit);
}

async function saveSchedule(userId, data) {
  const id = uid();
  const doc = {
    id, userId,
    title: String(data.title || 'جدول دراسي ذكي').slice(0, 100),
    explanation: String(data.explanation || ''),
    schedule: Array.isArray(data.schedule) ? data.schedule : [],
    createdAtMs: Date.now(),
    createdAt: serverTs()
  };
  await db.collection('schedules').doc(id).set(doc);
  return doc;
}

async function getSchedules(userId) {
  const snap = await db.collection('schedules').where('userId', '==', userId).get();
  return queryToArr(snap).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)).slice(0, 10);
}

async function saveUploadedDocument(userId, data) {
  const id = uid();
  const doc = {
    id, userId,
    fileName: String(data.fileName || 'document.pdf').slice(0, 120),
    charCount: Number(data.charCount) || 0,
    summary: String(data.summary || '').slice(0, 4000),
    storagePath: String(data.storagePath || ''),
    createdAtMs: Date.now(),
    createdAt: serverTs()
  };
  await db.collection('uploadedDocuments').doc(id).set(doc);
  return doc;
}

async function getUploadedDocuments(userId) {
  const snap = await db.collection('uploadedDocuments').where('userId', '==', userId).get();
  return queryToArr(snap).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)).slice(0, 20);
}

/* ── Demo Data & Backup Import/Clear ─────────── */

async function clearUserStudyData(userId) {
  const colls = ['subjects', 'tasks', 'exams', 'events', 'focusSessions', 'dailyGoals'];
  for (const c of colls) {
    const snap = await db.collection(c).where('userId', '==', userId).get();
    if (snap.empty) continue;
    const batch = db.batch();
    snap.docs.forEach(d => batch.delete(d.ref));
    await batch.commit();
  }
  await db.collection('users').doc(userId).update({ demo: false, updatedAt: serverTs() });
}

async function seedDemoData(userId) {
  await clearUserStudyData(userId);
  const t = today();
  const nowMs = Date.now();

  const s1 = await createSubject(userId, { name: 'تفاضل وتكامل', code: 'MATH 101', teacher: 'د. سلمى', mark: 0, weekly: 5, isHeavy: true });
  const s2 = await createSubject(userId, { name: 'فيزياء وميكانيكا', code: 'PHYS 102', teacher: 'د. كريم', mark: 1, weekly: 4, isHeavy: true });
  const s3 = await createSubject(userId, { name: 'هياكل البيانات', code: 'CS 201', teacher: 'د. ندى', mark: 2, weekly: 4, isHeavy: false });
  const s4 = await createSubject(userId, { name: 'لغة إنجليزية أكاديمية', code: 'ENG 104', teacher: 'أ. هالة', mark: 3, weekly: 2, isHeavy: false });

  await Promise.all([
    createTask(userId, { subjectId: s1.id, title: 'حل شيت التكامل المحدد (12 مسألة)', due: t, importance: 3, est: 90, notes: 'المسائل الزوجية من صفحة 42' }),
    createTask(userId, { subjectId: s2.id, title: 'مراجعة قوانين الحركة الدورانية', due: addDays(t, 1), importance: 3, est: 60 }),
    createTask(userId, { subjectId: s3.id, title: 'تسليم مشروع Linked List', due: t, importance: 3, est: 120 }),
    createTask(userId, { subjectId: s1.id, title: 'مراجعة أخطاء كويز التفاضل', due: addDays(t, 2), importance: 2, est: 45 }),
    createTask(userId, { subjectId: s3.id, title: 'قراءة الفصل السادس: Trees', due: addDays(t, 5), importance: 2, est: 60 }),
    createExam(userId, { subjectId: s1.id, title: 'ميدتيرم تفاضل وتكامل', date: addDays(t, 6), time: '10:00', place: 'قاعة 3', topics: [{ t: 'النهايات والاتصال', d: true }, { t: 'قواعد الاشتقاق', d: true }, { t: 'التكامل المحدود', d: false }] }),
    createExam(userId, { subjectId: s2.id, title: 'كويز فيزياء', date: addDays(t, 2), time: '12:30', place: 'معمل 1', topics: [{ t: 'الحركة الدورانية', d: true }, { t: 'العزم', d: false }] }),
    createEvent(userId, { subjectId: s1.id, title: 'محاضرة تفاضل', date: t, time: '09:00', end: '10:30', type: 'lecture' }),
    createEvent(userId, { subjectId: s3.id, title: 'سكشن هياكل البيانات', date: addDays(t, 1), time: '11:00', end: '12:30', type: 'lecture' }),
    createDailyGoal(userId, t, 'خلص شيت التكامل'),
    createDailyGoal(userId, t, 'راجع محاضرة الفيزياء'),
    addManualSession(userId, { subjectId: s1.id, date: addDays(t, -1), minutes: 60 }),
    addManualSession(userId, { subjectId: s3.id, date: addDays(t, -2), minutes: 75 })
  ]);

  await db.collection('users').doc(userId).update({ demo: true, updatedAt: serverTs(), demoSeededAt: nowMs });
}

async function importUserData(userId, data) {
  await clearUserStudyData(userId);
  const subMap = new Map();
  for (const s of data.subjects || []) {
    const created = await createSubject(userId, s);
    subMap.set(s.id, created.id);
  }
  for (const t of data.tasks || []) {
    await createTask(userId, {
      ...t,
      subjectId: subMap.get(t.subjectId) || null
    });
  }
  for (const ex of data.exams || []) {
    await createExam(userId, {
      ...ex,
      subjectId: subMap.get(ex.subjectId) || null
    });
  }
  for (const ev of data.events || []) {
    await createEvent(userId, {
      ...ev,
      subjectId: subMap.get(ev.subjectId) || ''
    });
  }
  for (const [d, list] of Object.entries(data.goals || {})) {
    for (const g of list || []) {
      await createDailyGoal(userId, d, g.text || '');
    }
  }
}

/* ── Lightweight User Summary ────────────────── */

// Minimal read used by read-only agent tools; avoids the 11-query aggregate
// when only the economy counters are needed.
async function getUserSummary(userId) {
  if (!db) throw new Error('Firestore غير مهيأ');
  const snap = await db.collection('users').doc(userId).get();
  if (!snap.exists) return null;
  const u = snap.data();
  return {
    uid: userId,
    displayName: u.displayName || u.username || '',
    coins: u.coins || 0,
    xp: u.xp || 0,
    level: u.level || 1,
    studyMinutes: u.studyMinutes || 0,
    completedTasks: u.completedTasks || 0
  };
}

/* ── Full State Aggregator ───────────────────── */

async function getFullUserState(userId) {
  if (!db) throw new Error('Firestore غير مهيأ');
  const [userSnap, settingsSnap, subjects, tasks, exams, events, sessions, goals, lock, ledger, activeTimer] = await Promise.all([
    db.collection('users').doc(userId).get(),
    db.collection('userSettings').doc(userId).get(),
    getSubjects(userId),
    getTasks(userId),
    getExams(userId),
    getEvents(userId),
    getFocusSessions(userId),
    getDailyGoalsMap(userId),
    getFocusLock(userId, today()),
    getCoinLedger(userId, 30),
    getActiveTimer(userId)
  ]);

  if (!userSnap.exists) return null;
  const u = userSnap.data();
  const st = settingsSnap.exists ? settingsSnap.data() : {
    theme: 'auto', density: 'comfortable', dailyHours: 3, focusMin: 25, breakMin: 5,
    weekStart: 6, soundEnabled: true, notifEnabled: true, vibrateEnabled: true,
    musicTrack: 'rain', musicVolume: 0.45
  };

  return {
    v: 3,
    demo: !!u.demo,
    user: {
      id: userSnap.id,
      uid: userSnap.id,
      username: u.username || '',
      email: u.email || '',
      name: u.displayName || u.username || '',
      photoURL: u.photoURL || '',
      major: u.major || '',
      uni: u.uni || '',
      coins: u.coins || 0,
      studyMinutes: u.studyMinutes || 0,
      completedTasks: u.completedTasks || 0,
      xp: u.xp || 0,
      level: u.level || 1,
      createdAt: u.createdAtMs || tsToMs(u.createdAt)
    },
    settings: {
      theme: st.theme || 'auto',
      density: st.density || 'comfortable',
      dailyHours: st.dailyHours ?? 3,
      focusMin: st.focusMin ?? 25,
      breakMin: st.breakMin ?? 5,
      weekStart: st.weekStart ?? 6,
      soundEnabled: st.soundEnabled !== false,
      notifEnabled: st.notifEnabled !== false,
      vibrateEnabled: st.vibrateEnabled !== false,
      musicTrack: st.musicTrack || 'rain',
      musicVolume: st.musicVolume ?? 0.45
    },
    subjects,
    tasks,
    exams,
    events,
    sessions,
    goals,
    lock,
    ledger,
    activeTimer,
    // Store intentionally empty — no items or tickets until Unity game is completed
    inventory: [],
    tickets: []
  };
}

module.exports = {
  uid, today, addDays, clamp, isHeavyName, verifyIdToken,
  getOrCreateUser, updateUserProfile, updateSettings, getFullUserState, getUserSummary,
  awardCoins, getCoinLedger,
  getSubjects, createSubject, updateSubject, deleteSubject,
  getTasks, createTask, toggleTask, updateTask, deleteTask,
  getExams, createExam, updateExam, toggleExamTopic, deleteExam,
  getEvents, createEvent, updateEvent, deleteEvent,
  getDailyGoalsMap, createDailyGoal, toggleDailyGoal, deleteDailyGoal,
  getFocusLock, updateFocusLock,
  startActiveTimer, getActiveTimer, heartbeatActiveTimer, finishActiveTimer,
  addManualSession, deleteSession, getFocusSessions,
  getFriendsSummary, sendFriendRequestByUsername, respondFriendRequest, removeFriend,
  getStoreItems,
  getRoomByIdOrCode, listRoomsForUser, createRoom, upsertRoomParticipant,
  incrementRoomActivity, getRoomLeaderboard, createRoomQuiz, getActiveRoomQuiz,
  submitRoomQuizAnswer, closeRoomQuizzes, endRoomAndAwardBonuses,
  saveAiHistory, getAiHistory, saveSchedule, getSchedules, saveUploadedDocument, getUploadedDocuments,
  clearUserStudyData, seedDemoData, importUserData
};
