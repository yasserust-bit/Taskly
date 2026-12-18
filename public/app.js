'use strict';

/* ============ أدوات مساعدة ============ */
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const parseD = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return ymd(d); };
const diffDays = (a, b) => Math.round((parseD(a) - parseD(b)) / 864e5);
const LOC = 'ar-EG-u-nu-latn';
const fmtDate = (s, o) => parseD(s).toLocaleDateString(LOC, o || { day: 'numeric', month: 'short' });
const fmtLong = s => parseD(s).toLocaleDateString(LOC, { weekday: 'long', day: 'numeric', month: 'long' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

function relDay(s) {
  const d = diffDays(s, today());
  if (d === 0) return 'النهارده';
  if (d === 1) return 'بكرة';
  if (d === 2) return 'بعد بكرة';
  if (d === -1) return 'امبارح';
  if (d < 0) return `متأخرة ${-d} ${-d <= 10 ? 'أيام' : 'يوم'}`;
  if (d <= 10) return `بعد ${d} أيام`;
  return fmtDate(s);
}
function fmtMin(m) {
  m = Math.round(m);
  if (m < 60) return `${m}د`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}س ${r}د` : `${h}س`;
}
const hours = m => (m / 60).toFixed(m >= 600 ? 0 : 1).replace(/\.0$/, '');

/* ============ أيقونات ============ */
const IC = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z"/>',
  tasks: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 01-2 2H6a2 2 0 01-2-2V7a2 2 0 012-2h9"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 016.5 17H20V3H6.5A2.5 2.5 0 004 5.5z"/><path d="M4 19.5V21h16"/>',
  exam: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  cal: '<path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
  prefs: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M6 15v4"/>',
  rooms: '<path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/>',
  ai: '<path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z"/>',
  store: '<path d="M3 9l2-5h14l2 5"/><path d="M3 9a3 3 0 006 0 3 3 0 006 0 3 3 0 006 0"/><path d="M5 12v8h14v-8"/>',
  game: '<rect x="2" y="6" width="20" height="12" rx="4"/><path d="M6 12h4M8 10v4M15 11h.01M18 13h.01"/>',
  friends: '<circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 014-4h4a4 4 0 014 4v2"/><path d="M19 8v6M22 11h-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  play: '<path d="M7 4l13 8-13 8z" fill="currentColor"/>',
  pause: '<path d="M7 4h4v16H7zM13 4h4v16h-4z" fill="currentColor"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  moon: '<path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>',
  chevL: '<path d="M15 6l-6 6 6 6"/>',
  chevR: '<path d="M9 6l6 6-6 6"/>',
  flame: '<path d="M12 3c1 4 5 5 5 10a5 5 0 01-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-6 1-9z"/>',
  skip: '<path d="M5 4l10 8-10 8zM19 4v16"/>',
  reset: '<path d="M4 12a8 8 0 108-8H7M7 1v6H1" transform="translate(2 1)"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0014 0M12 17v5M8 22h8"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  bell: '<path d="M18 8a6 6 0 10-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.5 21a2 2 0 003 0"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  chevD: '<path d="M6 9l6 6 6-6"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.5 9.5h5M9.5 14.5h5"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 11-8 0z"/><path d="M8 6H5v2a3 3 0 003 3M16 6h3v2a3 3 0 01-3 3"/><path d="M12 13v4M9 21h6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  sparkle: '<path d="M12 3l2 5.5 5.5 2-5.5 2L12 18l-2-5.5L4.5 10.5 10 8.5z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  hand: '<path d="M9 11V5a1.5 1.5 0 013 0v6M12 11V4.5a1.5 1.5 0 013 0V11M15 11V6.5a1.5 1.5 0 013 0V15a6 6 0 01-6 6h-1a5 5 0 01-5-5v-3a1.5 1.5 0 013 0"/>',
  micOff: '<path d="M9 9v3a3 3 0 004.5 2.6M15 10V5a3 3 0 00-5.6-1.5"/><path d="M5 10a7 7 0 0010.6 6M12 17v5M8 22h8M4 4l16 16"/>',
  volume: '<path d="M4 9h3l4-4v14l-4-4H4z"/><path d="M16 8.5a5 5 0 010 7"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 115 0c0 1.5-2.5 2-2.5 3.5M12 17h.01"/>',
  alert: '<path d="M12 3l9 17H3z"/><path d="M12 9v5M12 17h.01"/>',
  bolt: '<path d="M13 2L4 14h6l-1 8 9-12h-6z"/>',
  markCircle: '<circle cx="12" cy="12" r="6" fill="currentColor" stroke="none"/>',
  markSquare: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  markTriangle: '<path d="M12 5l8 14H4z" fill="currentColor" stroke="none"/>',
  markDiamond: '<path d="M12 4l8 8-8 8-8-8z" fill="currentColor" stroke="none"/>',
  markRing: '<circle cx="12" cy="12" r="7"/>',
  markSquareO: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  markTriangleO: '<path d="M12 6l7 12H5z"/>',
  markDiamondO: '<path d="M12 5l7 7-7 7-7-7z"/>',
  markStar: '<path d="M12 4l2.5 5.2 5.5.8-4 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4-3.9 5.5-.8z"/>',
  markSpark: '<path d="M12 3v6M12 15v6M3 12h6M15 12h6"/>'
};
const icon = (n, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ${extra} aria-hidden="true">${IC[n] || ''}</svg>`;
const MARKS = ['markCircle', 'markSquare', 'markTriangle', 'markDiamond', 'markRing', 'markSquareO', 'markTriangleO', 'markDiamondO', 'markStar', 'markSpark'];

/* ============ API Client (Firebase ID Token Auth) ============ */
async function api(url, opts = {}, freshToken = false) {
  const token = window.TasklyAuth ? await window.TasklyAuth.getIdToken(freshToken).catch(() => null) : null;
  const isFormData = opts.body instanceof FormData;
  const headers = { ...(opts.headers || {}) };
  if (!isFormData) headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, {
    credentials: 'include',
    ...opts,
    headers,
    body: opts.body && !isFormData && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body
  });
  let data = {};
  try { data = await res.json(); } catch (_) {}
  // A 401 means the token was not accepted (expired or just rotated), not that
  // the person signed out. Refresh once and retry before showing any error.
  if (res.status === 401 && !freshToken && window.TasklyAuth?.getCurrentUser()) {
    console.info('[Taskly api] 401 from ' + url + ': retrying with a fresh ID token.');
    return api(url, opts, true);
  }
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ============ الحالة العامة ============ */
let S = null;
const ui = {
  authMode: 'login', // 'login' | 'register' | 'reset'
  authBusy: false,   // true while getRedirectResult() resolves
  agentError: '',    // last failed AI request, plain Arabic
  taskQ: '', taskF: 'open', taskS: '', taskSort: 'priority',
  calMonth: today().slice(0, 7), calSel: today(), statRange: 7,
  storeData: null,
  friendsData: null,
  roomsData: null,
  activeRoom: null,
  roomChat: [],
  roomBonuses: null,
  roomTimerIv: null,
  quizAnswers: {},
  aiTab: 'chat',
  aiProvider: 'auto',
  aiRememberConsent: true,
  aiStatus: null,
  aiChatMessages: [],
  aiTasksPreview: null,
  aiVideos: [],
  aiVideoMsg: '',
  aiVideoQueryUsed: '',
  activeVideoId: '',
  aiPdfResult: null,
  aiPdfText: '',
  aiPdfName: '',
  aiScheduleResult: null,
  aiVoiceStatus: '',
  gameStatus: null,
  gameTimerIv: null
};

// Short labels for the bottom bar on phones. Full labels stay on desktop.
const NAV_SHORT = {
  home: 'الرئيسية', tasks: 'المهام', subjects: 'المواد', exams: 'امتحانات', calendar: 'التقويم',
  focus: 'مذاكرة', rooms: 'رومات', ai: 'AI', store: 'المتجر', game: 'اللعبة',
  friends: 'الصحاب', goals: 'أهداف', stats: 'تحليلات', prefs: 'إعدادات'
};

const ROUTES = [
  ['home', 'الرئيسية', 'home'],
  ['tasks', 'المهام', 'tasks'],
  ['subjects', 'المواد', 'book'],
  ['exams', 'الامتحانات', 'exam'],
  ['calendar', 'التقويم', 'cal'],
  ['focus', 'المذاكرة', 'timer'],
  ['rooms', 'الرومات', 'rooms'],
  ['ai', 'المساعد AI', 'ai'],
  ['store', 'المتجر', 'store'],
  ['game', 'اللعبة', 'game'],
  ['friends', 'الصحاب', 'friends'],
  ['goals', 'الأهداف', 'target'],
  ['stats', 'التحليلات', 'chart'],
  ['prefs', 'الإعدادات', 'prefs']
];

function route() {
  const h = location.hash.slice(1);
  return ROUTES.some(r => r[0] === h) ? h : 'home';
}

/* ============ منطق المساعدة ============ */
const subj = id => S.subjects.find(s => s.id === id);
const subjTag = id => {
  const s = subj(id);
  return s ? `<span class="subj"><span class="mark">${icon(MARKS[s.mark % MARKS.length])}</span>${esc(s.name)}${s.isHeavy ? ' <span class="tiny" title="مادة تقيلة: 60 كوين">(×2)</span>' : ''}</span>` : '<span class="subj">بدون مادة</span>';
};
const IMP = { 1: ['عادية', 'lo'], 2: ['مهمة', 'mid'], 3: ['عاجلة', 'hi'] };
function score(t) {
  const d = diffDays(t.due, today());
  const urg = d < 0 ? 30 : d === 0 ? 26 : d === 1 ? 20 : d <= 3 ? 14 : d <= 7 ? 8 : 3;
  return urg + t.importance * 9 + (t.est <= 30 ? 2 : 0);
}
function reason(t) {
  const d = diffDays(t.due, today());
  const a = d < 0 ? 'فاتها ميعادها' : d === 0 ? 'ميعادها النهارده' : d === 1 ? 'ميعادها بكرة' : d <= 3 ? `فاضل ${d} أيام` : 'لسه فيها وقت';
  const b = t.importance === 3 ? 'ومهمة جدًا' : t.importance === 2 ? 'وأهميتها متوسطة' : 'وأهميتها بسيطة';
  return `${a} ${b} · ${fmtMin(t.est)}`;
}
const openTasks = () => S.tasks.filter(t => !t.done);
const prioritized = () => openTasks().slice().sort((a, b) => score(b) - score(a));
const minutesOn = d => S.sessions.filter(s => s.date === d).reduce((a, s) => a + s.minutes, 0);
const doneOn = d => S.tasks.filter(t => t.done && t.doneAt === d).length;
const dayActive = d => minutesOn(d) > 0 || doneOn(d) > 0;
function streak() {
  let d = today(), n = 0;
  if (!dayActive(d)) d = addDays(d, -1);
  while (dayActive(d)) { n++; d = addDays(d, -1); }
  return n;
}
const goalsOn = d => S.goals[d] || [];
function lastDays(n) { const t = today(); return Array.from({ length: n }, (_, i) => addDays(t, i - n + 1)); }
function nextExam() {
  return S.exams.filter(e => diffDays(e.date, today()) >= 0).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))[0];
}
function itemsOn(d) {
  const out = [];
  S.events.filter(e => e.date === d).forEach(e => out.push({ kind: 'event', sort: e.time || '00:00', ref: e }));
  S.exams.filter(e => e.date === d).forEach(e => out.push({ kind: 'exam', sort: e.time || '00:00', ref: e }));
  S.tasks.filter(t => t.due === d).forEach(t => out.push({ kind: 'task', sort: '23:00', ref: t }));
  return out.sort((a, b) => a.sort.localeCompare(b.sort));
}
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'سهران؟' : h < 12 ? 'صباح الخير' : h < 17 ? 'نهارك سعيد' : h < 21 ? 'مساء الخير' : 'مساء النور';
}
const QUOTES = ['خطوة صغيرة كل يوم أحسن من اندفاعة كبيرة مرة.', 'ابدأ بالأصعب، والباقي هيبقى أسهل.', 'ركّز 25 دقيقة، وبعدها استراحة تستاهلها.', 'اللي بيتنظم بدري بيذاكر أقل ويفهم أكتر.', 'مش لازم تكون مثالي، لازم تكمّل.'];
const quote = () => QUOTES[parseD(today()).getDate() % QUOTES.length];

/* ============ تايمر المذاكرة + التحقق من المشاهدة والقراءة + التنبيهات + الموسيقى ============ */
const T = {
  mode: 'focus', running: false, endAt: 0, remaining: 25 * 60, total: 25 * 60,
  subjectId: '', taskId: '', cycles: 0, iv: null, hbIv: null,
  lock: false, room: false, lockState: '', custom: null, fs: false, back: '',
  serverTimerId: null,
  // Anti-cheat Watch/Read verification (Feature 8)
  ytPlayer: null, ytPlaying: false, ytLastTime: 0, ytLastAdvanceAt: 0,
  lastReadActivityAt: 0,
  attentionRequired: false, lastAttentionAt: 0, nextAttentionInMs: 180000
};
const MAX_EXITS = 3;

function timerReset(mode) {
  T.mode = mode || T.mode;
  T.running = false;
  const fMin = S ? S.settings.focusMin : 25;
  const bMin = S ? S.settings.breakMin : 5;
  T.total = (T.mode === 'focus' && T.custom) ? T.custom : (T.mode === 'focus' ? fMin : bMin) * 60;
  T.remaining = T.total;
}

async function timerStart() {
  if (T.running) return;
  T.running = true;
  T.endAt = Date.now() + T.remaining * 1000;
  T.lastAttentionAt = Date.now();
  clearInterval(T.iv);
  T.iv = setInterval(tick, 250);

  if (T.mode === 'focus' && !T.serverTimerId && S) {
    try {
      const res = await api('/api/focus/start', {
        method: 'POST',
        body: { subjectId: T.subjectId || null, taskId: T.taskId || null, mode: T.room ? (T.lock ? 'lock' : 'room') : 'timer', targetMinutes: Math.ceil(T.total / 60) }
      });
      T.serverTimerId = res.timerId;
    } catch (_) {}
  }

  clearInterval(T.hbIv);
  T.hbIv = setInterval(sendTimerHeartbeat, 20000);
  paintTimer();
}

function timerPause() {
  if (!T.running) return;
  tick();
  T.running = false;
  clearInterval(T.iv);
  clearInterval(T.hbIv);
  paintTimer();
}

function tick() {
  if (!T.running) return;
  T.remaining = Math.max(0, Math.ceil((T.endAt - Date.now()) / 1000));

  // Check attention gate if watching video or reading PDF in AI tab
  if (T.mode === 'focus' && isWatchOrReadActive() && !T.attentionRequired) {
    if (Date.now() - T.lastAttentionAt >= T.nextAttentionInMs) {
      T.attentionRequired = true;
      updateAttentionUI();
    }
  }

  if (T.remaining <= 0) {
    timerDone();
    return;
  }
  paintTimer();
}

function isWatchOrReadActive() {
  if (!S || !T.running || document.hidden) return false;
  const onAi = route() === 'ai';
  if (!onAi) return false;
  const videoOk = ui.aiTab === 'video' && ui.activeVideoId && T.ytPlaying && (Date.now() - T.ytLastAdvanceAt < 25000);
  const readOk = ui.aiTab === 'pdf' && ui.aiPdfText && (Date.now() - T.lastReadActivityAt < 90000);
  return videoOk || readOk;
}

function updateAttentionUI() {
  const box = document.getElementById('attnStatus');
  if (!box) return;
  if (!T.running || T.mode !== 'focus') {
    box.innerHTML = `<span class="tiny">شغّل تايمر المذاكرة عشان تكسب +1 كوين إضافي لكل دقيقة مشاهدة أو قراءة موثقة.</span>`;
    return;
  }
  if (T.attentionRequired) {
    box.innerHTML = `<div class="attn-pill">${icon('hand')}<span>تأكيد الانتباه: لسه مركز مع الشرح؟</span><button class="btn sm" style="background:var(--inv);color:var(--ink)" data-act="confirmAttention">أيوة، مكمل!</button></div>`;
  } else if (isWatchOrReadActive()) {
    box.innerHTML = `<span class="pill hi">${icon('check')} المشاهدة/القراءة موثقة — بتكسب كوينز إضافية</span>`;
  } else {
    box.innerHTML = `<span class="tiny">شغّل الفيديو أو اقرأ الملخص مع بقاء التبويب نشط لاحتساب كوينز المشاهدة والقراءة.</span>`;
  }
}

async function sendTimerHeartbeat() {
  if (!T.running || T.mode !== 'focus' || !T.serverTimerId) return;
  const tabVisible = !document.hidden;
  let watchVerified = false;
  let readVerified = false;

  if (tabVisible && !T.attentionRequired && route() === 'ai') {
    if (ui.aiTab === 'video' && ui.activeVideoId && T.ytPlaying) {
      if (T.ytPlayer && typeof T.ytPlayer.getCurrentTime === 'function') {
        const cur = T.ytPlayer.getCurrentTime();
        if (cur > T.ytLastTime + 0.5) {
          T.ytLastTime = cur;
          T.ytLastAdvanceAt = Date.now();
        }
      }
      if (Date.now() - T.ytLastAdvanceAt < 28000) watchVerified = true;
    } else if (ui.aiTab === 'pdf' && ui.aiPdfText && (Date.now() - T.lastReadActivityAt < 90000)) {
      readVerified = true;
    }
  }

  try {
    const res = await api('/api/focus/heartbeat', {
      method: 'POST',
      body: { timerId: T.serverTimerId, watchVerified, readVerified }
    });
    if (S && typeof res.totalCoins === 'number') {
      S.user.coins = res.totalCoins;
      const chip = document.getElementById('coinChipVal');
      if (chip) chip.textContent = S.user.coins;
    }
    if (res.coinsAdded > 0) toast(`+${res.coinsAdded} كوين على رصيدك`);
  } catch (_) {}
}

async function commitFinishSession(minutes, source = 'timer') {
  if (!S) return;
  try {
    const res = await api('/api/focus/finish', {
      method: 'POST',
      body: {
        timerId: T.serverTimerId,
        minutes,
        subjectId: T.subjectId || null,
        taskId: T.taskId || null,
        source
      }
    });
    T.serverTimerId = null;
    if (res.state) S = res.state;
    return res;
  } catch (_) {
    T.serverTimerId = null;
    return null;
  }
}

async function timerDone() {
  clearInterval(T.iv);
  clearInterval(T.hbIv);
  T.running = false;

  // Feature 10: Always stop ambient music when timer ends
  window.TasklyAudio.stopMusic();

  // Feature 9: Trigger Sound + Browser Notification + Mobile Vibration
  window.TasklyAudio.triggerAlert({
    title: T.mode === 'focus' ? 'Taskly · خلصت جلسة التركيز!' : 'Taskly · الاستراحة خلصت!',
    body: T.mode === 'focus' ? 'عاش! اتسجل وقتك واتضافت الكوينز لحسابك.' : 'جاهز نرجع لجلسة مذاكرة جديدة؟',
    soundEnabled: S.settings.soundEnabled,
    notifEnabled: S.settings.notifEnabled,
    vibrateEnabled: S.settings.vibrateEnabled
  });

  if (T.room) {
    if (T.lockState === 'run') {
      await commitFinishSession(Math.round(T.total / 60), T.lock ? 'lock' : 'room');
      T.cycles++;
      T.lockState = 'done';
      await api('/api/lock', { method: 'POST', body: { active: false } }).then(r => { S = r.state; }).catch(() => {});
      exitFs();
      renderLock();
      paintTimer();
    }
    return;
  }

  if (T.mode === 'focus') {
    const res = await commitFinishSession(Math.round(T.total / 60), 'timer');
    T.cycles++;
    T.custom = null;
    toast(`خلصت جلسة تركيز${res?.coinsEarned ? ` (+${res.coinsEarned} كوين)` : ''}. خد استراحة.`);
    timerReset('break');
  } else {
    toast('الاستراحة خلصت. جاهز لجلسة جديدة؟');
    timerReset('focus');
  }
  paintTimer();
  if (route() === 'focus' || route() === 'home' || route() === 'ai') render(); else renderSide();
}

const mmss = s => s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s % 3600 / 60))}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
function paintTimer() {
  const c = document.getElementById('tmClock');
  if (c) {
    c.textContent = mmss(T.remaining);
    const C = 2 * Math.PI * 94;
    const fg = document.getElementById('tmFg'); if (fg) fg.style.strokeDashoffset = C * (1 - (T.total ? T.remaining / T.total : 0));
    const b = document.getElementById('tmBtn'); if (b) b.innerHTML = T.running ? `${icon('pause')}إيقاف مؤقت` : `${icon('play')}${T.remaining < T.total ? 'كمّل' : 'ابدأ'}`;
  }
  const lc = document.getElementById('lkClock');
  if (lc) { lc.textContent = mmss(T.remaining); const f2 = document.getElementById('lkFg'); if (f2) f2.style.strokeDashoffset = 2 * Math.PI * 94 * (1 - (T.total ? T.remaining / T.total : 0)); }
  const rb = document.getElementById('rmBtn'); if (rb) rb.innerHTML = T.running ? `${icon('pause')}إيقاف مؤقت` : `${icon('play')}كمّل`;
  const mt = document.getElementById('miniTimer');
  if (mt) { mt.classList.toggle('on', T.running); document.getElementById('miniClock').textContent = mmss(T.remaining); }
  document.title = T.running ? `${mmss(T.remaining)} · Taskly` : 'Taskly';
}

/* ============ Focus Room SVG + Ambient Music (Features 3 & 10) ============ */
function lockInfo() {
  const d = today();
  if (!S.lock || S.lock.date !== d) S.lock = { date: d, used: 0, active: false };
  return S.lock;
}
const guardUnload = e => { e.preventDefault(); e.returnValue = ''; };
function goFs() {
  try { const r = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); if (r && r.then) r.then(() => { T.fs = true; }, () => { T.fs = false; }); } catch (e) { T.fs = false; }
}
function exitFs() { T.fs = false; try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {} }
const elapsedMin = () => Math.round((T.total - T.remaining) / 60);

function roomSVG(title) {
  const C = 2 * Math.PI * 94;
  const items = S.user.equippedItems || [];
  const skin = S.user.equippedSkin || 'skin-default';
  const hasMonitor = items.includes('item-dual-monitor');
  const hasHeadphones = items.includes('item-headphones');
  const hasCoffee = items.includes('item-coffee');
  const hasTelescope = items.includes('item-telescope');
  const hasBonsai = items.includes('item-bonsai');
  const hasTrophy = items.includes('item-trophy');

  const books = [[622,92,14,58,'#e8e8e4'],[638,80,12,70,'#6b6b68'],[652,98,16,52,'#f4f4f2'],[670,86,12,64,'#3a3a39'],[684,96,18,54,'#a3a3a0'],[704,84,14,66,'#e8e8e4'],
    [622,182,18,58,'#a3a3a0'],[642,194,12,46,'#f4f4f2'],[656,178,16,62,'#3a3a39'],[676,190,14,50,'#e8e8e4'],[692,182,20,58,'#6b6b68'],
    [622,272,14,58,'#f4f4f2'],[638,284,18,46,'#6b6b68'],[660,274,12,56,'#e8e8e4'],[676,288,16,42,'#a3a3a0']];

  return `<svg class="room" viewBox="0 0 800 460" role="img" aria-label="غرفة تركيز افتراضية والتايمر معلّق على الحيطة">
  <defs><radialGradient id="rmGlow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#f4f4f2" stop-opacity=".30"/><stop offset="1" stop-color="#f4f4f2" stop-opacity="0"/></radialGradient></defs>
  <rect width="800" height="460" fill="#1a1a19"/>
  <rect y="372" width="800" height="88" fill="#0f0f0f"/><line x1="0" x2="800" y1="372" y2="372" stroke="#2e2e2c" stroke-width="3"/>
  <ellipse cx="400" cy="425" rx="270" ry="24" fill="#161615" stroke="#2e2e2c"/>
  <!-- window -->
  <g><rect x="52" y="62" width="150" height="200" rx="6" fill="#0c0c0c" stroke="#f4f4f2" stroke-width="3" opacity=".9"/><line x1="127" x2="127" y1="62" y2="262" stroke="#f4f4f2" stroke-width="2" opacity=".6"/><line x1="52" x2="202" y1="162" y2="162" stroke="#f4f4f2" stroke-width="2" opacity=".6"/>
  <path d="M172 94a20 20 0 1 0 14 34a16 16 0 0 1-14-34z" fill="#f4f4f2" opacity=".9"/>
  ${skin === 'skin-astro' ? '<circle cx="88" cy="112" r="14" fill="none" stroke="#f4f4f2" stroke-width="1.5" opacity=".75"/><ellipse cx="88" cy="112" rx="22" ry="5" fill="none" stroke="#f4f4f2" stroke-width="1.2" transform="rotate(-18 88 112)" opacity=".65"/>' : ''}
  <circle class="twk" cx="84" cy="100" r="2" fill="#f4f4f2"/><circle class="twk b" cx="104" cy="134" r="1.6" fill="#f4f4f2"/><circle class="twk c" cx="150" cy="196" r="2" fill="#f4f4f2"/><circle class="twk b" cx="88" cy="216" r="1.6" fill="#f4f4f2"/><circle class="twk" cx="172" cy="232" r="1.6" fill="#f4f4f2"/>
  <rect x="44" y="262" width="166" height="8" rx="3" fill="#2e2e2c"/></g>
  ${hasTelescope ? '<g stroke="#e8e8e4" stroke-width="2.5" fill="none"><line x1="176" y1="304" x2="160" y2="372"/><line x1="176" y1="304" x2="192" y2="372"/><path d="M148 286l46 20-5 10-46-20z" fill="#2e2e2c"/></g>' : ''}
  <!-- shelf -->
  <g><rect x="606" y="56" width="132" height="318" rx="4" fill="#121212" stroke="#3a3a39" stroke-width="2"/><line x1="606" x2="738" y1="152" y2="152" stroke="#3a3a39" stroke-width="3"/><line x1="606" x2="738" y1="242" y2="242" stroke="#3a3a39" stroke-width="3"/>
  ${books.map(b => `<rect x="${b[0] - 12}" y="${b[1]}" width="${b[2]}" height="${b[3]}" rx="2" fill="${b[4]}" opacity=".85"/>`).join('')}
  ${hasTrophy ? '<path d="M624 316h24v10c0 8-5 14-12 14s-12-6-12-14zm12 14v18m-8 0h16" stroke="#f4f4f2" stroke-width="2" fill="#e8e8e4"/>' : ''}
  <circle cx="712" cy="330" r="13" fill="none" stroke="#f4f4f2" stroke-width="2"/><path d="M712 317v26M699 330h26" stroke="#f4f4f2" stroke-width="1.5" opacity=".6"/></g>
  <!-- wall timer -->
  <rect x="298" y="26" width="204" height="220" rx="18" fill="#0d0d0d" stroke="#f4f4f2" stroke-width="2.5"/>
  <svg x="306" y="34" width="188" height="188" viewBox="0 0 200 200"><circle cx="100" cy="100" r="94" fill="none" stroke="#2b2b29" stroke-width="7"/><circle id="lkFg" cx="100" cy="100" r="94" fill="none" stroke="#f4f4f2" stroke-width="7" stroke-linecap="round" transform="rotate(-90 100 100)" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - (T.total ? T.remaining / T.total : 0))}"/>
  <text id="lkClock" x="100" y="${T.total >= 3600 ? 112 : 114}" text-anchor="middle" fill="#f4f4f2" font-size="${T.total >= 3600 ? 36 : 46}" font-weight="700" font-family="Bricolage Grotesque, sans-serif" style="font-variant-numeric:tabular-nums" direction="ltr">${mmss(T.remaining)}</text></svg>
  <text x="400" y="236" text-anchor="middle" fill="#a3a3a0" font-size="13" font-family="IBM Plex Sans Arabic, sans-serif">${esc(title.length > 30 ? title.slice(0, 29) + '…' : title)}</text>
  <!-- desk -->
  <rect x="236" y="318" width="330" height="14" rx="5" fill="#2e2e2c"/><rect x="256" y="332" width="10" height="58" fill="#242422"/><rect x="536" y="332" width="10" height="58" fill="#242422"/>
  <rect x="340" y="308" width="124" height="8" rx="3" fill="#6b6b68"/><path d="M352 308l8-58h84l8 58z" fill="#121212" stroke="#f4f4f2" stroke-width="2.2"/><line x1="372" x2="430" y1="272" y2="272" stroke="#f4f4f2" stroke-width="2" opacity=".5"/><line x1="372" x2="410" y1="284" y2="284" stroke="#f4f4f2" stroke-width="2" opacity=".3"/>
  ${hasMonitor ? '<rect x="462" y="254" width="54" height="42" rx="4" fill="#121212" stroke="#f4f4f2" stroke-width="2"/><line x1="489" y1="296" x2="489" y2="318" stroke="#f4f4f2" stroke-width="2.5"/><line x1="476" y1="318" x2="502" y2="318" stroke="#f4f4f2" stroke-width="2"/>' : ''}
  ${hasHeadphones ? '<path d="M312 316a14 14 0 0128 0" fill="none" stroke="#f4f4f2" stroke-width="2.5"/><rect x="308" y="306" width="6" height="12" rx="2" fill="#e8e8e4"/><rect x="338" y="306" width="6" height="12" rx="2" fill="#e8e8e4"/>' : ''}
  ${hasCoffee ? '<rect x="528" y="274" width="28" height="44" rx="4" fill="#2e2e2c" stroke="#e8e8e4" stroke-width="1.5"/><rect x="534" y="294" width="16" height="16" rx="2" fill="#0d0d0d"/>' : ''}
  ${hasBonsai ? '<path d="M242 318l4-14h18l4 14z" fill="#6b6b68"/><path d="M255 304v-12q-6-6 0-12q6 6 0 12" stroke="#f4f4f2" stroke-width="2" fill="none"/><circle cx="255" cy="280" r="10" fill="#e8e8e4" opacity=".8"/>' : ''}
  <!-- lamp -->
  <circle class="lamp" cx="284" cy="268" r="92" fill="url(#rmGlow)"/><path d="M262 318h38M281 318v-34l22-30" stroke="#f4f4f2" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M294 244l26 8l-10 16z" fill="#f4f4f2"/>
  <!-- mug -->
  <rect x="496" y="290" width="24" height="28" rx="4" fill="#e8e8e4"/><path d="M520 297h6a6 6 0 0 1 0 14h-6" fill="none" stroke="#e8e8e4" stroke-width="3"/>
  <path class="steam" d="M502 284q-4-8 0-14" stroke="#a3a3a0" stroke-width="2" fill="none" stroke-linecap="round"/><path class="steam b" d="M512 284q-4-8 0-14" stroke="#a3a3a0" stroke-width="2" fill="none" stroke-linecap="round"/>
  <!-- plant -->
  <path d="M96 372l6-44h40l6 44z" fill="#2e2e2c"/><g fill="#e8e8e4" opacity=".85"><ellipse cx="122" cy="296" rx="9" ry="30"/><ellipse cx="102" cy="308" rx="8" ry="24" transform="rotate(-28 102 308)"/><ellipse cx="142" cy="308" rx="8" ry="24" transform="rotate(28 142 308)"/></g>
  <!-- cat -->
  <g transform="translate(572 398)"><ellipse cx="30" cy="10" rx="30" ry="16" fill="${skin === 'skin-cat' ? '#e8e8e4' : '#3a3a39'}"/><circle cx="64" cy="-2" r="13" fill="${skin === 'skin-cat' ? '#e8e8e4' : '#3a3a39'}"/><path d="M55 -12l3-12l8 8zM70 -12l3-12l5 14z" fill="${skin === 'skin-cat' ? '#e8e8e4' : '#3a3a39'}"/><path class="tail" d="M2 6q-22 -2 -20 -22" stroke="${skin === 'skin-cat' ? '#e8e8e4' : '#3a3a39'}" stroke-width="6" fill="none" stroke-linecap="round"/><circle cx="60" cy="-3" r="1.6" fill="${skin === 'skin-cat' ? '#0a0a0a' : '#f4f4f2'}"/><circle cx="68" cy="-3" r="1.6" fill="${skin === 'skin-cat' ? '#0a0a0a' : '#f4f4f2'}"/></g>
  </svg>`;
}

function renderLock() {
  let el = document.getElementById('lock');
  if (!T.room) { if (el) el.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'lock'; el.className = 'room';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'وضع التركيز');
    document.body.appendChild(el);
  }
  const L = lockInfo(), left = MAX_EXITS - L.used;
  const task = S.tasks.find(x => x.id === T.taskId);
  const title = task ? task.title : 'جلسة تركيز';
  const sname = subj(T.subjectId) ? subj(T.subjectId).name : '';
  const strict = T.lock;
  const dots = Array.from({ length: MAX_EXITS }, (_, i) => `<i class="${i < left ? 'have' : ''}"></i>`).join('');
  const ms = window.TasklyAudio.getMusicState();

  const top = `<div class="lk-top"><span class="lk-lab">${icon('timer')}غرفة التركيز${strict ? ' · قفل صارم' : ''}</span>${strict ? `<span class="lk-dots"><span>محاولات الخروج المتبقية النهارده</span>${dots}</span>` : '<span>حر · كل دقيقة بـ 2 كوين</span>'}</div>`;
  const musicBar = `<div class="music-bar">
    <button class="btn sm" id="musicToggleBtn" data-act="musicToggle">${icon('music')}${ms.playing ? 'إيقاف الموسيقى' : 'تشغيل موسيقى هادية'}</button>
    <select id="musicTrackSel" data-act="musicTrackChange" aria-label="اختر الموسيقى">
      <option value="rain" ${S.settings.musicTrack === 'rain' ? 'selected' : ''}>مطر هادي</option>
      <option value="pad" ${S.settings.musicTrack === 'pad' ? 'selected' : ''}>بيانو دافي</option>
      <option value="brown" ${S.settings.musicTrack === 'brown' ? 'selected' : ''}>ضوضاء بنية للتركيز</option>
      <option value="night" ${S.settings.musicTrack === 'night' ? 'selected' : ''}>ليل ساكن</option>
    </select>
    <label style="display:inline-flex;align-items:center;gap:6px"><span style="display:inline-flex;color:var(--muted)">${icon('volume')}</span><input type="range" min="0" max="1" step="0.05" value="${S.settings.musicVolume ?? 0.45}" data-act="musicVolChange" aria-label="مستوى الصوت"></label>
  </div>`;

  let body = '';
  if (T.lockState === 'run') {
    body = `${roomSVG(title)}
      <div class="rm-title">${esc(title)}${sname ? ` <span class="lk-sub">· ${esc(sname)}</span>` : ''}</div>
      ${musicBar}
      <div class="lk-actions">${strict ? '' : `<button class="btn" id="rmBtn" data-act="rmToggle">${T.running ? icon('pause') + 'إيقاف مؤقت' : icon('play') + 'كمّل'}</button>`}<button class="btn primary" data-act="lkDoneTask">${icon('tasks')}خلصت المهمة</button><button class="btn" data-act="${strict ? 'lkExit' : 'rmLeave'}" ${strict && left <= 0 ? 'disabled' : ''}>${icon('x')}${strict ? 'إيقاف والخروج' : 'خروج من الغرفة'}</button></div>
      ${strict ? `<p class="lk-note">${left > 0 ? `لو غيّرت التبويب أو خرجت من الشاشة الكاملة هتتحسب محاولة. باقي ${left} من ${MAX_EXITS}.` : 'استنفدت محاولات الخروج النهارده. كمّل لحد ما التايمر يخلص.'}</p>` : '<p class="lk-note">الموسيقى بتتوقف تلقائيًا لما التايمر يخلص. الوقت بيتسجل على السيرفر وبيديك 2 كوين لكل دقيقة.</p>'}`;
  } else if (T.lockState === 'away') {
    body = `<div class="lk-panel"><div class="lk-big num">${left}</div><h2>خرجت من وضع التركيز</h2>
      <p class="lk-sub">اتسجلت محاولة. باقي ${left} من ${MAX_EXITS}. التايمر واقف على ${mmss(T.remaining)}.</p>
      <div class="lk-actions"><button class="btn primary" data-act="lkResume">${icon('play')}كمّل التركيز</button><button class="btn" data-act="lkEnd">إنهاء الجلسة</button></div></div>`;
  } else if (T.lockState === 'failed') {
    body = `<div class="lk-panel"><h2>انتهت الجلسة</h2><p class="lk-sub">خرجت أكتر من ${MAX_EXITS} مرات النهارده. اتسجل ${elapsedMin()} دقيقة من وقتك على "${esc(title)}".</p><div class="lk-actions"><button class="btn primary" data-act="lkClose">رجوع</button></div></div>`;
  } else if (T.lockState === 'done') {
    body = `<div class="lk-panel"><div class="lk-big">${icon('check')}</div><h2>خلصت جلسة التركيز</h2><p class="lk-sub">${fmtMin(T.total / 60)} على "${esc(title)}". المهمة خلصت؟</p><div class="lk-actions"><button class="btn primary" data-act="lkDoneTask">المهمة خلصت</button><button class="btn" data-act="lkClose">لسه فيها شغل</button></div></div>`;
  }
  el.innerHTML = top + body;

  const trackSel = el.querySelector('#musicTrackSel');
  if (trackSel) trackSel.onchange = () => {
    S.settings.musicTrack = trackSel.value;
    api('/api/user/settings', { method: 'POST', body: { musicTrack: trackSel.value } }).catch(() => {});
    if (window.TasklyAudio.getMusicState().playing) window.TasklyAudio.startMusic(trackSel.value, S.settings.musicVolume);
  };
  const volInput = el.querySelector('input[type=range]');
  if (volInput) volInput.oninput = () => {
    const v = Number(volInput.value);
    S.settings.musicVolume = v;
    window.TasklyAudio.setVolume(v);
  };
  if (volInput) volInput.onchange = () => {
    api('/api/user/settings', { method: 'POST', body: { musicVolume: Number(volInput.value) } }).catch(() => {});
  };
}

async function endLock() {
  clearInterval(T.iv);
  clearInterval(T.hbIv);
  window.TasklyAudio.stopMusic();
  T.running = false; T.lock = false; T.room = false; T.lockState = ''; T.custom = null; T.taskId = '';
  try { await api('/api/lock', { method: 'POST', body: { active: false } }).then(r => { S = r.state; }); } catch (_) {}
  window.removeEventListener('beforeunload', guardUnload);
  const appEl = document.getElementById('app');
  if (appEl) appEl.inert = false;
  exitFs(); renderLock(); timerReset('focus');
  const back = T.back; T.back = '';
  if (back && back !== 'focus' && location.hash !== '#' + back) location.hash = '#' + back; else render();
}

async function onLeave() {
  if (!T.lock || T.lockState !== 'run') return;
  timerPause();
  window.TasklyAudio.stopMusic();
  if (T.lockState !== 'run') return;
  const L = lockInfo();
  if (L.used >= MAX_EXITS) {
    await commitFinishSession(elapsedMin(), 'lock');
    T.lockState = 'failed';
    await api('/api/lock', { method: 'POST', body: { active: false } }).then(r => { S = r.state; }).catch(() => {});
    exitFs(); renderLock(); return;
  }
  L.used++; T.lockState = 'away';
  await api('/api/lock', { method: 'POST', body: { used: L.used } }).then(r => { S = r.state; }).catch(() => {});
  renderLock();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) onLeave(); });
window.addEventListener('blur', () => { setTimeout(() => { if (T.lock && T.lockState === 'run' && !document.hasFocus()) onLeave(); }, 200); });
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) { T.fs = true; return; }
  if (T.fs && T.lock && T.lockState === 'run') { T.fs = false; onLeave(); }
});

/* ============ شاشات التطبيق (Views) ============ */
const V = {};
const head = (title, sub, actions = '') => `<div class="head"><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div><div class="actions">${actions}</div></div>`;

function taskRow(t, opts = {}) {
  const d = diffDays(t.due, today());
  const late = !t.done && d < 0;
  const imp = IMP[t.importance];
  const sub = subj(t.subjectId);
  const coinReward = sub && sub.isHeavy ? 60 : 30;
  return `<div class="item ${t.done ? 'done' : ''}">
    ${opts.rank ? `<span class="rank num">${opts.rank}</span>` : ''}
    <input type="checkbox" class="check" ${t.done ? 'checked' : ''} data-act="toggleTask" data-id="${t.id}" aria-label="إنجاز: ${esc(t.title)}">
    <div class="body">
      <div class="t">${esc(t.title)}</div>
      <div class="meta">
        ${subjTag(t.subjectId)}
        ${opts.reason ? `<span class="tiny">${reason(t)}</span>` : `<span class="tiny">${late ? '' : icon('cal') + ' '}${relDay(t.due)}</span>`}
        ${!t.rewarded ? `<span class="tiny" style="display:inline-flex;align-items:center;gap:4px">· ${icon('coin')} ${coinReward}</span>` : ''}
      </div>
    </div>
    ${late ? '<span class="pill late">متأخرة</span>' : ''}
    ${opts.reason ? '' : `<span class="pill ${imp[1]}">${imp[0]}</span>`}
    ${!t.done && opts.start !== false ? `<button class="btn sm start-btn" data-act="startTask" data-id="${t.id}">${icon('play')}ابدأ</button>` : ''}
    ${opts.tools === false ? '' : `<div class="tools">
      <button class="icon-btn" data-act="editTask" data-id="${t.id}" aria-label="تعديل">${icon('edit')}</button>
      <button class="icon-btn" data-act="delTask" data-id="${t.id}" aria-label="حذف">${icon('trash')}</button></div>`}
  </div>`;
}

function legacyHome() {
  const t = today();
  const open = openTasks();
  const dueToday = open.filter(x => x.due === t).length;
  const late = open.filter(x => diffDays(x.due, t) < 0).length;
  const mins = minutesOn(t), target = S.settings.dailyHours * 60;
  const pct = clamp(mins / target, 0, 1);
  const C = 2 * Math.PI * 44;
  const ne = nextExam();
  const top = prioritized().slice(0, 4);
  const upcoming = [];
  for (let i = 0; i < 7; i++) { const d = addDays(t, i); itemsOn(d).forEach(it => { if (!(it.kind === 'task' && it.ref.done)) upcoming.push({ d, ...it }); }); }
  const g = goalsOn(t), gd = g.filter(x => x.done).length;
  const week = lastDays(7);
  const wmax = Math.max(60, ...week.map(minutesOn));
  const name = S.user.name ? `، ${esc(S.user.name)}` : '';
  return `<div class="view">
    ${S.demo ? `<div class="demo-banner"><span>بتشوف بيانات تجريبية عشان تجرب التطبيق. امسحها وابدأ بحياتك الدراسية الحقيقية.</span><button class="btn sm" data-act="clearDemo">امسح البيانات التجريبية</button></div>` : ''}
    ${head(`${greeting()}${name}`, `${fmtLong(t)} <span class="quote" style="display:block">${quote()}</span>`,
      `<button class="btn" data-act="newEvent">${icon('plus')}حدث</button><button class="btn primary" data-act="newTask">${icon('plus')}مهمة جديدة</button>`)}
    <div class="grid g4" style="margin-bottom:16px">
      <div class="card tile dark"><div class="lab">${icon('tasks', 'width="16" height="16"')}مهام النهارده</div><div class="big num">${dueToday}<small>${late ? `+ ${late} متأخرة` : 'مفيش متأخر'}</small></div></div>
      <div class="card tile" style="flex-direction:row;align-items:center;gap:14px">
        <div class="ring"><svg viewBox="0 0 104 104"><circle class="bg" cx="52" cy="52" r="44"/><circle class="fg" cx="52" cy="52" r="44" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}"/></svg><div class="in"><div><b class="num" style="font-size:20px">${Math.round(pct * 100)}%</b></div></div></div>
        <div><div class="tiny">مذاكرة النهارده</div><div class="num" style="font-size:22px;font-weight:700">${fmtMin(mins)}</div><div class="tiny">من ${hours(target)} س</div></div>
      </div>
      <div class="card tile"><div class="lab">${icon('exam', 'width="16" height="16"')}الامتحان الجاي</div>${ne ? `<div><div class="big num">${diffDays(ne.date, t)}<small>يوم</small></div><div class="tiny" style="margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(ne.title)}</div></div>` : `<div class="muted">مفيش امتحانات مسجلة</div>`}</div>
      <div class="card tile"><div class="lab">${icon('flame', 'width="16" height="16"')}الكوينز والالتزام</div><div><div class="big num">${S.user.coins}<small>${icon('coin')} كوين</small></div><div class="tiny" style="margin-top:6px">سلسلة الالتزام: ${streak()} يوم</div></div></div>
    </div>
    <div class="grid g-main">
      <div class="stack">
        <div class="card">
          <h2>ابدأ بإيه الأول؟ <small>مرتبة حسب الأهمية والميعاد والوقت</small></h2>
          <div class="list">${top.length ? top.map((x, i) => taskRow(x, { rank: i + 1, reason: true, tools: false })).join('') : `<div class="empty"><b>كل حاجة خلصت</b>ضيف مهمة جديدة أو جرّب المساعد AI.</div>`}</div>
        </div>
        <div class="card">
          <h2>القادم في 7 أيام <small><a href="#calendar">التقويم</a></small></h2>
          <div class="list">${upcoming.length ? upcoming.slice(0, 7).map(upRow).join('') : '<div class="empty">أسبوعك فاضي، استغله في مراجعة.</div>'}</div>
        </div>
      </div>
      <div class="stack">
        <div class="card">
          <h2>أهداف النهارده <small>${gd}/${g.length}</small></h2>
          ${goalList(t)}${goalForm()}
        </div>
        <div class="card">
          <h2>آخر 7 أيام <small>ساعات المذاكرة</small></h2>
          <div class="chart">${week.map(d => { const m = minutesOn(d); return `<div class="col"><span class="v num">${m ? hours(m) : ''}</span><div class="b ${m ? 'fill' : ''} ${d === t ? 'today' : ''}" style="height:${Math.max(3, m / wmax * 100)}%"></div><span class="d">${fmtDate(d, { weekday: 'narrow' })}</span></div>`; }).join('')}</div>
        </div>
        <div class="card">
          <h2>المواد <small><a href="#subjects">الكل</a></small></h2>
          ${S.subjects.length ? S.subjects.map(s => { const all = S.tasks.filter(x => x.subjectId === s.id); const dn = all.filter(x => x.done).length; const p = all.length ? dn / all.length * 100 : 0; return `<div style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;margin-bottom:6px">${subjTag(s.id)}<span class="tiny num">${dn}/${all.length}</span></div><div class="bar"><i style="width:${p}%"></i></div></div>`; }).join('') : '<div class="empty">ضيف موادك الأول.</div>'}
        </div>
      </div>
    </div>
  </div>`;
}
V.home = () => (window.TasklyViews && window.TasklyViews.home ? window.TasklyViews.home() : legacyHome());
function upRow(it) {
  const r = it.ref;
  const cls = it.kind === 'exam' ? 'sq' : it.kind === 'task' ? 'ring2' : '';
  const label = it.kind === 'exam' ? 'امتحان' : it.kind === 'task' ? 'تسليم' : (r.type === 'study' ? 'مذاكرة' : r.type === 'lecture' ? 'محاضرة' : 'حدث');
  return `<div class="item"><span class="kind ${cls}"></span><div class="body"><div class="t">${esc(r.title)}</div><div class="meta">${r.subjectId ? subjTag(r.subjectId) : ''}<span class="tiny">${label}${r.time ? ' · ' + r.time : ''}</span></div></div><span class="tiny" style="white-space:nowrap">${relDay(it.d)}</span></div>`;
}
function goalList(d) {
  const g = goalsOn(d);
  if (!g.length) return '<div class="empty" style="padding:14px 0">حدد هدف واحد على الأقل النهارده.</div>';
  return `<div class="list">${g.map(x => `<div class="item ${x.done ? 'done' : ''}"><input type="checkbox" class="check" ${x.done ? 'checked' : ''} data-act="toggleGoal" data-id="${x.id}" data-date="${d}" aria-label="${esc(x.text)}"><div class="body t">${esc(x.text)}</div><div class="tools"><button class="icon-btn" data-act="delGoal" data-id="${x.id}" data-date="${d}" aria-label="حذف الهدف">${icon('x')}</button></div></div>`).join('')}</div>`;
}
function goalForm() {
  return `<form data-form="goalAdd" style="display:flex;gap:8px;margin-top:12px"><input type="text" name="text" placeholder="هدف جديد للنهارده..." maxlength="90" autocomplete="off" style="flex:1;min-width:0;padding:9px 12px;border-radius:12px;border:1px solid var(--line);background:var(--bg)" aria-label="هدف جديد"><button class="btn" type="submit">${icon('plus')}</button></form>`;
}

/* ---- المهام ---- */
V.tasks = () => `<div class="view">
  ${head('المهام', 'كل مهمة بتخلصها بتكسبك 30 كوين (أو 60 كوين لو مادة تقيلة).', `<a href="#ai" class="btn">${icon('ai')}اكتب بالـAI</a><button class="btn primary" data-act="newTask">${icon('plus')}مهمة جديدة</button>`)}
  <div class="toolbar">
    <input type="search" id="taskQ" data-ui="taskQ" placeholder="دوّر في المهام..." value="${esc(ui.taskQ)}" aria-label="بحث">
    <div class="seg" role="group" aria-label="الحالة">
      ${[['open', 'شغالة'], ['done', 'خلصت'], ['all', 'الكل']].map(([k, l]) => `<button data-act="taskF" data-id="${k}" aria-pressed="${ui.taskF === k}">${l}</button>`).join('')}
    </div>
    <select id="taskS" data-ui="taskS" aria-label="المادة"><option value="">كل المواد</option>${S.subjects.map(s => `<option value="${s.id}" ${ui.taskS === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
    <select id="taskSort" data-ui="taskSort" aria-label="الترتيب"><option value="priority" ${ui.taskSort === 'priority' ? 'selected' : ''}>ترتيب بالأولوية</option><option value="due" ${ui.taskSort === 'due' ? 'selected' : ''}>بالميعاد</option><option value="subject" ${ui.taskSort === 'subject' ? 'selected' : ''}>بالمادة</option></select>
  </div>
  <div class="card"><div class="list" id="taskList">${taskListHTML()}</div></div>
</div>`;
function taskListHTML() {
  let l = S.tasks.slice();
  if (ui.taskF === 'open') l = l.filter(t => !t.done);
  if (ui.taskF === 'done') l = l.filter(t => t.done);
  if (ui.taskS) l = l.filter(t => t.subjectId === ui.taskS);
  if (ui.taskQ.trim()) { const q = ui.taskQ.trim().toLowerCase(); l = l.filter(t => t.title.toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q)); }
  if (ui.taskSort === 'priority') l.sort((a, b) => (a.done - b.done) || score(b) - score(a));
  else if (ui.taskSort === 'due') l.sort((a, b) => (a.done - b.done) || a.due.localeCompare(b.due));
  else l.sort((a, b) => (subj(a.subjectId)?.name || '').localeCompare(subj(b.subjectId)?.name || '', 'ar') || a.due.localeCompare(b.due));
  if (!l.length) return `<div class="empty"><b>${S.tasks.length ? 'مفيش مهام بالشكل ده' : 'لسه مفيش مهام'}</b>${S.tasks.length ? 'غيّر الفلتر أو ابحث بكلمة تانية.' : 'اضغط "مهمة جديدة" وابدأ.'}</div>`;
  return l.map(t => taskRow(t)).join('');
}

/* ---- المواد ---- */
V.subjects = () => `<div class="view">
  ${head('المواد', 'المواد التقيلة (زي الماث والميكانيكس والفيزياء) بتدي 60 كوين لكل مهمة!', `<button class="btn primary" data-act="newSubject">${icon('plus')}مادة جديدة</button>`)}
  ${S.subjects.length ? `<div class="grid g3">${S.subjects.map(s => {
    const all = S.tasks.filter(t => t.subjectId === s.id);
    const open = all.filter(t => !t.done).length;
    const wk = lastDays(7);
    const wm = S.sessions.filter(x => x.subjectId === s.id && wk.includes(x.date)).reduce((a, x) => a + x.minutes, 0);
    const ex = S.exams.filter(e => e.subjectId === s.id && diffDays(e.date, today()) >= 0).sort((a, b) => a.date.localeCompare(b.date))[0];
    const p = s.weekly ? clamp(wm / (s.weekly * 60) * 100, 0, 100) : 0;
    return `<div class="card subj-card">
      <div class="top"><div class="big-mark">${icon(MARKS[s.mark % MARKS.length])}</div><div style="flex:1;min-width:0"><h3 style="font-size:18px">${esc(s.name)} ${s.isHeavy ? '<span class="pill hi" style="font-size:11px">تقيلة ×2</span>' : ''}</h3><div class="tiny"><span class="ltr">${esc(s.code || '')}</span>${s.teacher ? ' · ' + esc(s.teacher) : ''}</div></div>
      <div class="tools" style="display:flex"><button class="icon-btn" data-act="editSubject" data-id="${s.id}" aria-label="تعديل">${icon('edit')}</button><button class="icon-btn" data-act="delSubject" data-id="${s.id}" aria-label="حذف">${icon('trash')}</button></div></div>
      <div class="stats-row"><div><b>${open}</b><span>مهام مفتوحة</span></div><div><b>${hours(wm)}</b><span>ساعات الأسبوع</span></div><div><b>${ex ? diffDays(ex.date, today()) : '–'}</b><span>يوم للامتحان</span></div></div>
      <div><div style="display:flex;justify-content:space-between;margin-bottom:6px" class="tiny"><span>هدف الأسبوع: ${s.weekly || 0} س</span><span class="num">${Math.round(p)}%</span></div><div class="bar"><i style="width:${p}%"></i></div></div>
    </div>`;
  }).join('')}</div>` : `<div class="card empty"><b>ابدأ بإضافة موادك</b>بعدها تقدر تربط المهام والامتحانات بيها.</div>`}
</div>`;

/* ---- الامتحانات ---- */
V.exams = () => {
  const t = today();
  const up = S.exams.filter(e => diffDays(e.date, t) >= 0).sort((a, b) => a.date.localeCompare(b.date));
  const past = S.exams.filter(e => diffDays(e.date, t) < 0).sort((a, b) => b.date.localeCompare(a.date));
  const card = (e, isPast) => {
    const d = diffDays(e.date, t);
    const done = e.topics.filter(x => x.d).length;
    const p = e.topics.length ? done / e.topics.length * 100 : 0;
    return `<div class="card exam">
      <div class="count ${isPast ? 'past' : ''}"><b>${isPast ? icon('check') : d}</b><span>${isPast ? 'خلص' : d === 0 ? 'النهارده' : 'يوم'}</span></div>
      <div style="min-width:0">
        <div style="display:flex;gap:8px;align-items:flex-start"><div style="flex:1;min-width:0"><h3 style="font-size:17px">${esc(e.title)}</h3><div class="meta" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:2px">${subjTag(e.subjectId)}<span class="tiny">${fmtDate(e.date, { weekday: 'long', day: 'numeric', month: 'long' })}${e.time ? ' · ' + e.time : ''}${e.place ? ' · ' + esc(e.place) : ''}</span></div></div>
        <div class="tools" style="display:flex"><button class="icon-btn" data-act="editExam" data-id="${e.id}" aria-label="تعديل">${icon('edit')}</button><button class="icon-btn" data-act="delExam" data-id="${e.id}" aria-label="حذف">${icon('trash')}</button></div></div>
        ${e.topics.length ? `<div style="margin-top:12px"><div class="tiny" style="display:flex;justify-content:space-between;margin-bottom:6px"><span>تقدم المراجعة</span><span class="num">${done}/${e.topics.length}</span></div><div class="bar"><i style="width:${p}%"></i></div>
        <div class="topics">${e.topics.map((x, i) => `<label class="${x.d ? 'd' : ''}"><input type="checkbox" class="check" ${x.d ? 'checked' : ''} data-act="toggleTopic" data-id="${e.id}" data-i="${i}"><span>${esc(x.t)}</span></label>`).join('')}</div></div>` : '<div class="tiny" style="margin-top:10px">مفيش موضوعات متسجلة.</div>'}
      </div></div>`;
  };
  return `<div class="view">
    ${head('الامتحانات', 'سجّل مواعيدها والموضوعات المطلوبة وتابع مراجعتك.', `<button class="btn primary" data-act="newExam">${icon('plus')}امتحان جديد</button>`)}
    ${up.length ? `<div class="grid g2">${up.map(e => card(e, false)).join('')}</div>` : '<div class="card empty"><b>مفيش امتحانات جاية</b>اضغط "امتحان جديد" لو في واحد قريب.</div>'}
    ${past.length ? `<h2 style="font-size:16px;margin:28px 0 12px" class="muted">امتحانات فاتت</h2><div class="grid g2">${past.map(e => card(e, true)).join('')}</div>` : ''}
  </div>`;
};

/* ---- التقويم ---- */
V.calendar = () => {
  const [y, m] = ui.calMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const ws = S.settings.weekStart;
  const lead = (first.getDay() - ws + 7) % 7;
  const dim = new Date(y, m, 0).getDate();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(addDays(ymd(first), i - lead));
  for (let d = 1; d <= dim; d++) cells.push(`${y}-${pad(m)}-${pad(d)}`);
  while (cells.length % 7) cells.push(addDays(cells[cells.length - 1], 1));
  const dows = Array.from({ length: 7 }, (_, i) => { const d = new Date(2024, 0, 7 + ((ws + i) % 7)); return d.toLocaleDateString(LOC, { weekday: 'short' }); });
  const sel = ui.calSel, t = today();
  const items = itemsOn(sel), sm = minutesOn(sel);
  return `<div class="view">
    ${head('التقويم الدراسي', 'محاضراتك وامتحاناتك وتسليماتك وجلسات مذاكرتك.', `<button class="btn primary" data-act="newEvent" data-id="${sel}">${icon('plus')}حدث جديد</button>`)}
    <div class="grid g-main">
      <div class="card">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
          <h2 style="margin:0;font-size:18px">${first.toLocaleDateString(LOC, { month: 'long', year: 'numeric' })}</h2>
          <div style="display:flex;gap:4px"><button class="btn sm" data-act="calToday">النهارده</button><button class="icon-btn" data-act="calPrev">${icon('chevR')}</button><button class="icon-btn" data-act="calNext">${icon('chevL')}</button></div>
        </div>
        <div class="cal">${dows.map(d => `<div class="dow">${d}</div>`).join('')}${cells.map(d => {
          const its = itemsOn(d), md = minutesOn(d);
          const dots = its.slice(0, 5).map(i => `<i class="${i.kind === 'exam' ? 'sq' : i.kind === 'task' ? 'ring2' : ''}"></i>`).join('');
          return `<button class="day ${d.slice(0, 7) !== ui.calMonth ? 'out' : ''} ${d === t ? 'today' : ''} ${d === sel ? 'sel' : ''}" data-act="calSel" data-id="${d}"><span class="n">${Number(d.slice(8))}</span><span class="dots">${dots}${md ? '<i style="height:2px;width:10px;border-radius:2px"></i>' : ''}</span></button>`;
        }).join('')}</div>
        <div class="legend"><span><i></i>حدث / محاضرة</span><span><i class="sq"></i>امتحان</span><span><i class="ring2"></i>موعد تسليم</span><span><i style="height:2px;width:10px;border-radius:2px"></i>مذاكرة</span></div>
      </div>
      <div class="card">
        <h2>${fmtLong(sel)}<small>${relDay(sel)}</small></h2>
        ${sm ? `<div class="tiny" style="margin-bottom:8px">ذاكرت ${fmtMin(sm)} في اليوم ده</div>` : ''}
        <div class="list">${items.length ? items.map(i => dayRow(i)).join('') : '<div class="empty">اليوم فاضي.</div>'}</div>
        <button class="btn" style="width:100%;margin-top:14px" data-act="newEvent" data-id="${sel}">${icon('plus')}ضيف حدث في اليوم ده</button>
      </div>
    </div>
  </div>`;
};
function dayRow(i) {
  const r = i.ref;
  if (i.kind === 'task') return `<div class="item ${r.done ? 'done' : ''}"><span class="kind ring2"></span><div class="body"><div class="t">${esc(r.title)}</div><div class="meta">${subjTag(r.subjectId)}<span class="tiny">موعد تسليم</span></div></div><input type="checkbox" class="check" ${r.done ? 'checked' : ''} data-act="toggleTask" data-id="${r.id}"></div>`;
  if (i.kind === 'exam') return `<div class="item"><span class="kind sq"></span><div class="body"><div class="t">${esc(r.title)}</div><div class="meta">${subjTag(r.subjectId)}<span class="tiny">امتحان${r.time ? ' · ' + r.time : ''}</span></div></div></div>`;
  const lab = r.type === 'study' ? 'مذاكرة' : r.type === 'lecture' ? 'محاضرة' : 'حدث';
  return `<div class="item"><span class="kind"></span><div class="body"><div class="t">${esc(r.title)}</div><div class="meta">${r.subjectId ? subjTag(r.subjectId) : ''}<span class="tiny">${lab}${r.time ? ' · ' + r.time + (r.end ? '–' + r.end : '') : ''}</span></div></div><div class="tools"><button class="icon-btn" data-act="editEvent" data-id="${r.id}">${icon('edit')}</button><button class="icon-btn" data-act="delEvent" data-id="${r.id}">${icon('trash')}</button></div></div>`;
}

/* ---- المذاكرة ---- */
V.focus = () => {
  const t = today();
  const todays = S.sessions.filter(s => s.date === t).sort((a, b) => b.ts - a.ts);
  const C = 2 * Math.PI * 94;
  const openT = openTasks().filter(x => !T.subjectId || x.subjectId === T.subjectId);
  return `<div class="view">
    ${head('جلسات المذاكرة', 'كل دقيقة تركيز موثقة = 2 كوين تتحسب على السيرفر.', `<button class="btn" data-act="openFocusRoom">${icon('timer')}افتح غرفة التركيز</button><button class="btn" data-act="logManual">${icon('plus')}سجّل جلسة سابقة</button>`)}
    <div class="grid g-main">
      <div class="card timer-wrap">
        <div class="seg" role="group"><button data-act="tmMode" data-id="focus" aria-pressed="${T.mode === 'focus'}">تركيز · ${S.settings.focusMin}د</button><button data-act="tmMode" data-id="break" aria-pressed="${T.mode === 'break'}">استراحة · ${S.settings.breakMin}د</button></div>
        <div class="dial"><svg viewBox="0 0 200 200"><circle class="bg" cx="100" cy="100" r="94"/><circle class="fg" id="tmFg" cx="100" cy="100" r="94" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - T.remaining / T.total)}"/></svg>
          <div class="in"><div class="clock" id="tmClock">${mmss(T.remaining)}</div><div class="tiny" style="margin-top:8px">${T.mode === 'focus' ? 'وقت التركيز' : 'وقت الراحة'} · الجلسات: ${T.cycles}</div></div></div>
        <div class="timer-ctl">
          <button class="btn primary big" id="tmBtn" data-act="tmToggle">${T.running ? icon('pause') + 'إيقاف مؤقت' : icon('play') + (T.remaining < T.total ? 'كمّل' : 'ابدأ')}</button>
          <button class="icon-btn" data-act="tmReset" title="إعادة" style="width:44px;height:44px;border:1px solid var(--line)">${icon('reset')}</button>
          ${T.mode === 'focus' ? `<button class="btn" data-act="tmFinish">إنهاء وحفظ</button>` : `<button class="icon-btn" data-act="tmSkip" style="width:44px;height:44px;border:1px solid var(--line)">${icon('skip')}</button>`}
        </div>
        <div class="picks">
          <select id="tmSubj" data-tm="subjectId"><option value="">بدون مادة</option>${S.subjects.map(s => `<option value="${s.id}" ${T.subjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
          <select id="tmTask" data-tm="taskId"><option value="">بدون مهمة</option>${openT.map(x => `<option value="${x.id}" ${T.taskId === x.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select>
        </div>
      </div>
      <div class="stack">
        <div class="card"><h2>النهارده <small>${fmtMin(minutesOn(t))} من ${hours(S.settings.dailyHours * 60)} س</small></h2>
          <div class="bar" style="margin-bottom:14px"><i style="width:${clamp(minutesOn(t) / (S.settings.dailyHours * 60) * 100, 0, 100)}%"></i></div>
          <div class="list">${todays.length ? todays.map(s => `<div class="item"><span class="kind"></span><div class="body"><div class="t">${s.subjectId ? esc(subj(s.subjectId)?.name || 'مادة محذوفة') : 'مذاكرة عامة'}</div><div class="meta"><span class="tiny">${s.coinsEarned ? `+${s.coinsEarned} كوين` : 'تسجيل يدوي'} · ${new Date(s.ts).toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' })}</span></div></div><b class="num">${fmtMin(s.minutes)}</b><button class="icon-btn" data-act="delSession" data-id="${s.id}">${icon('x')}</button></div>`).join('') : '<div class="empty">لسه ما ذاكرتش النهارده. ابدأ جلسة!</div>'}</div></div>
        <div class="card"><h2>التنبيهات والموسيقى</h2><p class="muted">أول ما التايمر يخلص هيطلع صوت تنبيه وإشعار متصفح واهتزاز (تقدر تتحكم فيهم من الإعدادات). جوه غرفة التركيز تقدر تشغل موسيقى هادية وبتقف تلقائيًا مع انتهاء التايمر.</p>
          <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-act="reqNotif">تفعيل إشعارات المتصفح</button><button class="btn sm" data-act="testAlert">تجربة صوت التنبيه</button></div></div>
      </div>
    </div>
  </div>`;
};

/* ---- الرومات الافتراضية + الصوت + الكويز + التفاعل (Features 5 & 6) ---- */
V.rooms = () => {
  if (ui.activeRoom) return renderActiveRoomView();
  const data = ui.roomsData || { openRooms: [], pastRooms: [] };
  return `<div class="view">
    ${head('الروم الافتراضية', 'ذاكر مع صحابك أو مدرّسك (لحد 5 أشخاص) — صوت مباشر وكويز أونلاين وتقييم تفاعل.', `<button class="btn primary" data-act="newRoom">${icon('plus')}إنشاء روم جديدة</button>`)}
    <div class="card" style="margin-bottom:16px">
      <h2>انضم برمز الروم</h2>
      <form data-form="joinRoomCode" style="display:flex;gap:10px;flex-wrap:wrap">
        <input type="text" name="code" placeholder="اكتب كود الروم (مثال: A7X9K2)" maxlength="10" class="field ltr" style="flex:1;min-width:180px;text-transform:uppercase">
        <button class="btn primary" type="submit">دخول الروم</button>
      </form>
    </div>
    <div class="grid g2">
      <div class="card">
        <h2>رومات مفتوحة حاليًا <small>${data.openRooms.length}</small></h2>
        <div class="list">${data.openRooms.length ? data.openRooms.map(r => `
          <div class="item">
            <div class="body">
              <div class="t">${esc(r.title)} <span class="pill mid num ltr">${esc(r.code)}</span></div>
              <div class="meta"><span class="tiny">المدرّس: ${esc(r.hostName)}</span>${r.subjectName ? `<span class="tiny">· ${esc(r.subjectName)}</span>` : ''}<span class="tiny">· ${r.activeCount}/${r.maxParticipants} أشخاص</span></div>
            </div>
            <button class="btn sm primary" data-act="joinRoom" data-id="${r.id}">دخول</button>
          </div>`).join('') : '<div class="empty"><b>مفيش رومات شغالة دلوقتي</b>أنشئ روم وشارك الكود مع صحابك.</div>'}</div>
      </div>
      <div class="card">
        <h2>أرشيف روماتك السابقة</h2>
        <div class="list">${data.pastRooms.length ? data.pastRooms.map(r => `
          <div class="item">
            <div class="body"><div class="t">${esc(r.title)}</div><div class="tiny">تفاعلك: ${r.total_score} نقطة ${r.bonus_awarded ? `· +${r.bonus_awarded} كوين` : ''}</div></div>
          </div>`).join('') : '<div class="empty">لسه ما حضرتش رومات مكتملة.</div>'}</div>
      </div>
    </div>
  </div>`;
};

function renderActiveRoomView() {
  const snap = ui.activeRoom;
  const r = snap.room;
  const me = snap.participants.find(p => p.userId === S.user.id);
  const isTeacher = r.hostId === S.user.id;
  const muted = window.TasklyRTC.isMuted();
  const quiz = snap.activeQuiz;
  const rTimer = snap.timer || { running: false, remainingSec: 1500, totalSec: 1500 };

  return `<div class="view">
    ${head(`${esc(r.title)} <span class="pill hi num ltr">${esc(r.code)}</span>`, `${r.subjectName ? esc(r.subjectName) + ' · ' : ''}${snap.participants.length}/${r.maxParticipants} مشاركين · صوت مباشر WebRTC`,
      `<button class="btn" data-act="copyRoomCode" data-id="${r.code}">نسخ الكود</button>${isTeacher ? `<button class="btn danger" data-act="endRoom">إنهاء الروم وتوزيع الكوينز</button>` : `<button class="btn" data-act="leaveRoom">خروج من الروم</button>`}`)}
    ${ui.roomBonuses ? `<div class="demo-banner" style="border-style:solid;background:var(--soft)"><span>توزيع مكافآت التفاعل: ${ui.roomBonuses.map(b => `${esc(b.name)} (+${b.coins} كوين)`).join(' · ')}</span></div>` : ''}
    <div class="card" style="margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div><b>⏱ مؤقت جلسة الروم</b> <span class="tiny">${rTimer.running ? 'شغّال للجميع الآن' : 'متوقف'}</span></div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span class="pill hi num ltr" id="roomSessionClock">${mmss(rTimer.remainingSec)}</span>
        ${isTeacher ? `
          <button class="btn sm primary" data-act="roomTimer" data-id="${rTimer.running ? 'pause' : 'start'}">${rTimer.running ? 'إيقاف' : 'بدء 25د'}</button>
          <button class="btn sm" data-act="roomTimer" data-id="reset">تصفير</button>
        ` : ''}
      </div>
    </div>
    <div class="grid g-main">
      <div class="stack">
        <div class="card">
          <h2>المتواجدون في الروم (${snap.participants.length}/5)
            <span style="display:flex;gap:8px">
              <button class="btn sm ${muted ? '' : 'primary'}" data-act="toggleMic">${icon('mic')}${muted ? 'افتح المايك' : 'كتم المايك'}</button>
              ${!isTeacher ? `<button class="btn sm" data-act="toggleHand">${icon('hand')}${me?.handRaised ? 'نزل إيدك' : 'ارفع إيدك'}</button>` : ''}
            </span>
          </h2>
          <div class="stage-grid">
            ${snap.participants.map(p => `
              <div class="seat ${p.speaking ? 'speaking' : ''}">
                <div class="av">${p.photoURL ? `<img src="${esc(p.photoURL)}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover">` : esc((p.name || 'ط').charAt(0).toUpperCase())}</div>
                <b>${esc(p.name)}</b>
                <span class="pill ${p.role === 'teacher' ? 'hi' : 'lo'}">${p.role === 'teacher' ? 'المدرّس' : 'مستمع'}</span>
                <div class="tiny" style="display:flex;align-items:center;justify-content:center;gap:5px">${p.muted ? icon('micOff') + ' مكتوم' : p.speaking ? icon('mic') + ' بيتكلم' : icon('mic') + ' مفتوح'} ${p.handRaised ? '· ' + icon('hand') : ''}</div>
                ${isTeacher && p.userId !== S.user.id ? `<div style="display:flex;gap:4px">
                  <button class="btn sm" data-act="teacherMute" data-id="${p.userId}" data-val="${p.muted ? 'unmute' : 'mute'}">${p.muted ? 'سماح بالمايك' : 'كتم'}</button>
                  <button class="btn sm danger" data-act="teacherKick" data-id="${p.userId}">إخراج</button>
                </div>` : ''}
              </div>
            `).join('')}
          </div>
        </div>

        <div class="card">
          <h2>الكويز الأونلاين ${isTeacher && !quiz ? `<button class="btn sm primary" data-act="openQuizModal">${icon('plus')}ابدأ كويز</button>` : isTeacher && quiz ? `<button class="btn sm danger" data-act="endQuiz">إنهاء الكويز</button>` : ''}</h2>
          ${quiz ? quiz.questions.map((q, qi) => {
            const ans = ui.quizAnswers[`${quiz.id}_${qi}`];
            return `<div style="padding:12px 0;border-bottom:1px solid var(--line)">
              <b style="display:block;margin-bottom:8px">${qi + 1}. ${esc(q.q)}</b>
              <div class="grid g2" style="gap:8px">
                ${q.options.map((op, oi) => `<button class="btn sm ${ans && ans.choice === oi ? 'primary' : ''}" ${ans ? 'disabled' : ''} data-act="answerQuiz" data-quiz="${quiz.id}" data-qi="${qi}" data-oi="${oi}" style="justify-content:flex-start">${esc(op)}</button>`).join('')}
              </div>
              ${ans ? `<div class="tiny" style="margin-top:6px">${ans.isCorrect ? `إجابة صحيحة (+${ans.points} نقطة تفاعل)` : `إجابة غير صحيحة (+${ans.points} مشاركة)`}</div>` : ''}
            </div>`;
          }).join('') : '<div class="empty">مفيش كويز شغال حاليًا. المدرّس يقدر يبدأ كويز في أي وقت (أو يولّده بالـAI).</div>'}
        </div>
      </div>

      <div class="stack">
        <div class="card">
          <h2>تقييم التفاعل <small>الأعلى ياخد كوينز أكتر</small></h2>
          <p class="tiny" style="margin-bottom:10px">المعيار: إجابات الكويز (+20) + الأسئلة والمشاركة (+5) + وقت الكلام بالصوت.</p>
          <div class="list">${snap.leaderboard.length ? snap.leaderboard.map((l, idx) => `
            <div class="item">
              <span class="rank num">${idx + 1}</span>
              <div class="body"><div class="t">${esc(l.name)}</div><div class="tiny">كويز: ${l.quizPoints} · أسئلة: ${l.questionsCount} · كلام: ${l.speakSeconds}ث</div></div>
              <b class="num">${l.totalScore} نقطة</b>
            </div>`).join('') : '<div class="empty">لسه مفيش نقاط تفاعل.</div>'}</div>
        </div>

        <div class="card">
          <h2>الأسئلة والشات</h2>
          <div class="chat-box" id="roomChatBox">${ui.roomChat.length ? ui.roomChat.map(m => `
            <div class="chat-msg ${m.isQuestion ? 'q' : ''}">
              <div class="tiny"><b>${esc(m.name)}</b> ${m.isQuestion ? '· سؤال (+5 تفاعل)' : ''}</div>
              <div>${esc(m.text)}</div>
            </div>`).join('') : '<div class="tiny muted">اسأل سؤال أو شارك في النقاش...</div>'}</div>
          <form data-form="roomChatForm" style="display:flex;gap:8px;margin-top:10px">
            <input type="text" name="text" placeholder="اكتب رسالة أو سؤال (؟)..." class="field" style="flex:1" autocomplete="off">
            <button class="btn primary" type="submit">إرسال</button>
          </form>
        </div>
      </div>
    </div>
  </div>`;
}

/* ---- تاب AI + المساعد + YouTube + PDF + الجدول الذكي + المساعد الصوتي ---- */
V.ai = () => {
  const st = ui.aiStatus || { provider: 'builtin', providers: [], history: [], schedules: [] };
  const provMap = { gemini: 'Gemini AI متصل', openai: 'OpenAI متصل', claude: 'Anthropic Claude متصل' };
  const provName = provMap[st.provider] || 'الوضع المدمج (أضف مفاتيح API على السيرفر)';
  return `<div class="view">
    ${head('المساعد الذكي AI', `الحالة: ${provName} · محادثة، مهام، يوتيوب، PDF، جدول ذكي، وصوت`,
      `<div class="seg" role="group">
        <button data-act="aiTab" data-id="chat" aria-pressed="${ui.aiTab === 'chat'}">المساعد الدراسي</button>
        <button data-act="aiTab" data-id="tasks" aria-pressed="${ui.aiTab === 'tasks'}">المهام</button>
        <button data-act="aiTab" data-id="pdf" aria-pressed="${ui.aiTab === 'pdf'}">ملفات PDF</button>
        <button data-act="aiTab" data-id="video" aria-pressed="${ui.aiTab === 'video'}">يوتيوب</button>
        <button data-act="aiTab" data-id="schedule" aria-pressed="${ui.aiTab === 'schedule'}">الجدول الذكي</button>
        <button data-act="aiTab" data-id="voice" aria-pressed="${ui.aiTab === 'voice'}">مساعد صوتي</button>
      </div>`)}

    <div class="card" style="margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div id="attnStatus"></div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <select class="field" style="padding:5px 10px;font-size:13px" data-act="setAiProvider" onchange="ui.aiProvider=this.value">
          <option value="auto" ${ui.aiProvider === 'auto' ? 'selected' : ''}>تلقائي (${esc(st.provider || 'builtin')})</option>
          ${(st.providers || []).map(p => `<option value="${p}" ${ui.aiProvider === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
        </select>
        <span class="num" style="font-weight:700" id="aiMiniClock">${T.running ? '⏱ ' + mmss(T.remaining) : 'التايمر متوقف'}</span>
        <button class="btn sm ${T.running ? '' : 'primary'}" data-act="tmToggle">${T.running ? 'إيقاف التايمر' : 'شغّل التايمر الآن'}</button>
      </div>
    </div>

    ${ui.aiTab === 'chat' ? renderAiChat()
      : ui.aiTab === 'tasks' ? renderAiTasks()
      : ui.aiTab === 'video' ? renderAiVideo()
      : ui.aiTab === 'pdf' ? renderAiPdf()
      : ui.aiTab === 'schedule' ? renderAiSchedule()
      : renderAiVoice()}
  </div>`;
};

function renderAiChat() {
  const savedChats = (ui.aiStatus?.history || []).filter(h => h.kind === 'chat').slice(0, 6);
  return `<div class="grid g-main">
    <div class="card ai-chat-card">
      <div class="ai-chat-head">
        <h2>مساعد Taskly</h2>
        <p class="tiny">اكتب طلبك أو اتكلم بالميكروفون. الموافقة على أي خطوة كتابية تظهر هنا.</p>
      </div>
      <div id="aiAgentHost" class="ai-agent-host"></div>
      ${ui.agentError ? `<div class="ai-fail-line" role="status">${esc(ui.agentError)}</div>` : ''}
    </div>
    <div class="card">
      <h2>محادثات محفوظة</h2>
      <div class="list">${savedChats.length ? savedChats.map(h => `<div class="item"><div class="body"><div class="t">${esc(h.title)}</div><div class="tiny">${esc(h.content?.provider || '')}</div></div></div>`).join('') : '<div class="empty">مفيش محادثات سابقة.</div>'}</div>
    </div>
  </div>`;
}

function renderAiTasks() {
  const prev = ui.aiTasksPreview;
  return `<div class="grid g-main">
    <div class="card">
      <h2>اطلب من AI يكتبلك خطة مهام</h2>
      <form data-form="aiGenTasks">
        <div class="fg2"><label for="aiPrompt">عندك إيه عاوز تذاكره؟</label><textarea id="aiPrompt" name="prompt" placeholder="مثال: عندي امتحان تفاضل وتكامل بعد 5 أيام على النهايات والاشتقاق والتكامل وعاوز أخلص الشيتات"></textarea></div>
        <button class="btn primary" type="submit" id="aiGenBtn">${icon('ai')}اقترح المهام</button>
      </form>
      ${prev ? `<div style="margin-top:20px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><b>${esc(prev.summary)}</b><button class="btn sm primary" data-act="applyAiTasks">إضافة كل المهام لجدولي (${prev.tasks.length})</button></div>
        <div class="list">${prev.tasks.map(t => `<div class="item"><div class="body"><div class="t">${esc(t.title)}</div><div class="tiny">${esc(t.subjectName || 'عام')} · بعد ${t.dueOffsetDays} يوم · ${t.est}د</div></div><span class="pill ${IMP[t.importance]?.[1] || 'mid'}">${IMP[t.importance]?.[0] || 'مهمة'}</span></div>`).join('')}</div>
      </div>` : ''}
    </div>
    <div class="card">
      <h2>آخر عمليات AI</h2>
      <div class="list">${(ui.aiStatus?.history || []).filter(h => h.kind === 'tasks').slice(0, 6).map(h => `<div class="item"><div class="body"><div class="t">${esc(h.title)}</div><div class="tiny">${h.content?.tasks?.length || 0} مهام مقترحة</div></div></div>`).join('') || '<div class="empty">مفيش سجل لسه.</div>'}</div>
    </div>
  </div>`;
}

function renderAiVideo() {
  return `<div class="grid g-main">
    <div class="stack">
      <div class="card">
        <h2>البحث التعليمي على YouTube <small>${ui.aiStatus?.youtubeApi ? 'YouTube Data API v3 متصل' : 'مطلوب YOUTUBE_API_KEY'}</small></h2>
        <form data-form="aiSearchVid" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
          <input type="text" name="query" placeholder="اكتب موضوع الدرس أو الصق رابط YouTube مباشرة..." class="field" style="flex:1;min-width:200px">
          <button class="btn primary" type="submit">بحث / تشغيل</button>
        </form>
        ${ui.aiVideoQueryUsed ? `<p class="tiny" style="margin-bottom:10px">استعلام البحث المُحسّن: <b class="ltr">${esc(ui.aiVideoQueryUsed)}</b></p>` : ''}
        ${ui.activeVideoId ? `<div class="video-wrap"><div id="ytPlayer"></div></div>` : '<div class="empty" style="border:1px dashed var(--line);border-radius:16px">اختار فيديو من النتائج أو الصق رابط يوتيوب عشان يشتغل جوه الموقع وتكسب كوينز المشاهدة.</div>'}
      </div>
    </div>
    <div class="card">
      <h2>نتائج الشرح</h2>
      ${ui.aiVideoMsg ? `<p class="tiny" style="margin-bottom:10px">${esc(ui.aiVideoMsg)}</p>` : ''}
      <div class="list">${ui.aiVideos.length ? ui.aiVideos.map(v => `
        <div class="item">
          <img src="${esc(v.thumb)}" alt="" style="width:88px;height:50px;object-fit:cover;border-radius:8px;flex:none;background:var(--soft)">
          <div class="body"><div class="t" style="font-size:13.5px">${esc(v.title)}</div><div class="tiny">${esc(v.channel)}</div></div>
          <button class="btn sm primary" data-act="playVideo" data-id="${esc(v.videoId)}">تشغيل</button>
        </div>`).join('') : '<div class="empty">ابحث عن أي درس وهيظهرلك هنا.</div>'}</div>
    </div>
  </div>`;
}

function renderAiPdf() {
  return `<div class="grid g-main">
    <div class="stack">
      <div class="card">
        <h2>وكيل البحث وتلخيص ملفات PDF</h2>
        <form data-form="aiPdfForm">
          <div class="fg2"><label for="pdfFile">اختر ملف PDF أو TXT</label><input type="file" id="pdfFile" name="file" accept=".pdf,.txt,.md" class="field"></div>
          <div class="fg2"><label for="pdfTxt">أو الصق النص هنا مباشرة</label><textarea id="pdfTxt" name="text" placeholder="الصق محتوى المحاضرة أو ارفع PDF...">${esc(ui.aiPdfText)}</textarea></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn primary" type="submit" name="mode" value="summary">${icon('ai')}تلخيص</button>
            <button class="btn" type="submit" name="mode" value="explain" data-mode="explain">شرح النقاط الصعبة</button>
            <button class="btn" type="submit" name="mode" value="questions" data-mode="questions">توليد أسئلة مراجعة</button>
          </div>
        </form>
      </div>
      ${ui.aiPdfText ? `<div class="card">
        <h2>وضع القراءة الموثقة <small>تحريك الصفحة يثبت القراءة</small></h2>
        <div class="pdf-reader" id="pdfReaderBox">${esc(ui.aiPdfText)}</div>
      </div>` : ''}
    </div>
    <div class="stack">
      <div class="card">
        <h2>النتيجة والمصادر <small>تمييز المعلومات المستخرجة عن المعرفة العامة</small></h2>
        ${ui.aiPdfResult ? `<div style="white-space:pre-wrap;line-height:1.8;font-size:14.5px">${esc(ui.aiPdfResult.answer)}</div>
          <form data-form="aiPdfAsk" style="display:flex;gap:8px;margin-top:16px">
            <input type="text" name="question" placeholder="اسأل AI سؤال داخل المستند..." class="field" style="flex:1">
            <button class="btn primary" type="submit">اسأل</button>
          </form>` : '<div class="empty">ارفع PDF واضغط تلخيص أو شرح أو أسئلة مراجعة.</div>'}
      </div>
    </div>
  </div>`;
}

function renderAiSchedule() {
  const res = ui.aiScheduleResult;
  const saved = ui.aiStatus?.schedules || [];
  return `<div class="grid g-main">
    <div class="card">
      <h2>وكيل الجدول الدراسي الذكي (Optimizer)</h2>
      <p class="tiny" style="margin-bottom:14px">يستخدم محرك توزيع بالقيود يأخذ في الاعتبار مواعيد امتحاناتك، التزاماتك المسجلة في التقويم، والمواد الثقيلة.</p>
      <form data-form="aiScheduleForm">
        <div class="row" style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">
          <div class="fg2"><label>ساعات المذاكرة/يوم</label><input type="number" name="dailyHours" min="1" max="12" value="${S.settings.dailyHours || 3}"></div>
          <div class="fg2"><label>عدد الأيام</label><input type="number" name="daysCount" min="1" max="14" value="7"></div>
          <div class="fg2"><label>تفضيل البداية (ساعة)</label><input type="number" name="preferredStartHour" min="6" max="21" value="16"></div>
        </div>
        <button class="btn primary" type="submit" id="aiSchedBtn">${icon('cal')}توليد جدول ذكي وحفظه</button>
      </form>
      ${res ? `<div style="margin-top:18px">
        <div class="demo-banner" style="margin-bottom:12px"><span>${esc(res.explanation)}</span></div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><b>الحصص المقترحة (${res.schedule.length})</b><button class="btn sm primary" data-act="applyAiSchedule">إضافة كل الحصص للتقويم</button></div>
        <div class="list">${res.schedule.slice(0, 20).map(s => `<div class="item"><div class="body"><div class="t">${esc(s.subjectName)} · <span class="ltr">${esc(s.date)} (${esc(s.time)}–${esc(s.endTime)})</span></div><div class="tiny">${esc(s.reason)}</div></div></div>`).join('')}</div>
      </div>` : ''}
    </div>
    <div class="card">
      <h2>الجداول المحفوظة في Firestore</h2>
      <div class="list">${saved.length ? saved.map(s => `<div class="item"><div class="body"><div class="t">${esc(s.title)}</div><div class="tiny">${s.schedule?.length || 0} حصص دراسية · ${esc(s.explanation || '').slice(0, 70)}...</div></div></div>`).join('') : '<div class="empty">لم تقم بتوليد جدول ذكي بعد.</div>'}</div>
    </div>
  </div>`;
}

function renderAiVoice() {
  const vp = ui.aiStatus?.voiceProviders || {};
  return `<div class="card">
    <h2>المساعد الصوتي المباشر (Voice AI Architecture)</h2>
    <p class="muted" style="margin-bottom:14px">يتصل المساعد الصوتي عبر مفاتيح جلسة مؤقتة (Ephemeral Tokens) تُنشأ على السيرفر فقط دون كشف أي API Key في المتصفح.</p>
    <div class="grid g2" style="margin-bottom:16px">
      <div class="item"><div class="body"><div class="t">OpenAI Realtime API</div><div class="tiny">${vp.openaiRealtime ? 'مفتاح السيرفر متوفر (يتطلب تفعيل Billing / Realtime)' : 'غير مُعد — يتطلب OPENAI_API_KEY'}</div></div><button class="btn sm primary" data-act="testVoiceToken" data-id="openai">طلب جلسة صوتية</button></div>
      <div class="item"><div class="body"><div class="t">Gemini Live API</div><div class="tiny">${vp.geminiLive ? 'مفتاح Gemini متوفر (يتطلب Live API / Ephemeral Auth)' : 'غير مُعد — يتطلب GEMINI_API_KEY'}</div></div><button class="btn sm" data-act="testVoiceToken" data-id="gemini">فحص الجاهزية</button></div>
    </div>
    ${ui.aiVoiceStatus ? `<div class="demo-banner"><span>${esc(ui.aiVoiceStatus)}</span></div>` : '<div class="empty">اختر مزود الصوت للتحقق من الجاهزية أو بدء جلسة صوتية حقيقية. لا يوجد واجهة صوتية وهمية.</div>'}
  </div>`;
}

/* ---- المتجر (فارغ حاليًا حتى اكتمال تطوير لعبة Unity) ---- */
V.store = () => {
  const st = ui.storeData || { catalog: [] };
  const cat = st.catalog || [];
  return `<div class="view">
    ${head('المتجر', `رصيدك الحالي: ${S.user.coins} كوين · المستوى ${S.user.level || 1} (${S.user.xp || 0} XP)`)}
    ${cat.length === 0 ? `<div class="card empty" style="margin-bottom:20px;padding:38px 24px">
      <div class="big-glyph">${icon('store')}</div>
      <b>المتجر فارغ حاليًا</b>
      <p class="muted" style="max-width:480px;margin:8px auto 0">المتجر جاهز وسيتم إضافة العناصر والمنتجات لاحقًا عند الانتهاء من تطوير اللعبة. كوينزك ومكافآتك من المذاكرة والمهام محفوظة بالكامل في حسابك.</p>
    </div>` : ''}
    <div class="card">
      <h2>سجل معاملات الكوينز (Firestore Ledger)</h2>
      <div class="list">${S.ledger.length ? S.ledger.slice(0, 20).map(l => `<div class="item"><div class="body"><div class="t">${esc(l.reason)}</div><div class="tiny">${l.createdAt ? new Date(l.createdAt).toLocaleString(LOC) : ''} · ${esc(l.status || 'validated')}</div></div><b class="num">${l.type === 'debit' ? '-' : '+'}${l.amount}</b></div>`).join('') : '<div class="empty">لسه مفيش حركات كوينز. خلص مهمة أو جلسة مذاكرة عشان تكسب!</div>'}</div>
    </div>
  </div>`;
};

/* ---- اللعبة (قريبًا حتى انتهاء تطوير لعبة Unity) ---- */
V.game = () => {
  return `<div class="view">
    ${head('اللعبة', 'سيتم ربط لعبة Unity هنا فور الانتهاء من تطويرها.')}
    <div class="card empty" style="padding:40px 24px">
      <div class="big-glyph">${icon('game')}</div>
      <b>اللعبة قيد التطوير حاليًا</b>
      <p class="muted" style="max-width:480px;margin:8px auto 18px">واصل المذاكرة وإنجاز المهام وتجميع الكوينز الآن — بمجرد جاهزية لعبة Unity وإضافة العناصر للمتجر ستعمل مباشرة من هنا.</p>
      <a href="#focus" class="btn primary">ابدأ جلسة مذاكرة واكسب كوينز</a>
    </div>
  </div>`;
};

/* ---- الصحاب (Feature 1) ---- */
V.friends = () => {
  const fd = ui.friendsData || { friends: [], incoming: [], outgoing: [] };
  return `<div class="view">
    ${head('الصحاب', `اسم المستخدم بتاعك: <b class="ltr">@${esc(S.user.username)}</b> — شاركه مع صحابك عشان تدخلوا رومات سوا.`)}
    <div class="card" style="margin-bottom:16px">
      <h2>إضافة صديق</h2>
      <form data-form="addFriend" style="display:flex;gap:10px;flex-wrap:wrap">
        <input type="text" name="username" placeholder="اكتب username صاحبك..." class="field ltr" style="flex:1;min-width:180px">
        <button class="btn primary" type="submit">إرسال طلب صداقة</button>
      </form>
    </div>
    ${fd.incoming.length ? `<div class="card" style="margin-bottom:16px"><h2>طلبات صداقة واردة (${fd.incoming.length})</h2><div class="list">${fd.incoming.map(r => `
      <div class="item"><div class="body"><div class="t">${esc(r.display_name || r.username)} <span class="tiny ltr">@${esc(r.username)}</span></div><div class="tiny">${esc(r.major || '')}</div></div>
      <button class="btn sm primary" data-act="respondFriend" data-id="${r.requestId}" data-val="accept">قبول</button>
      <button class="btn sm" data-act="respondFriend" data-id="${r.requestId}" data-val="reject">رفض</button></div>`).join('')}</div></div>` : ''}
    <div class="card">
      <h2>قائمة الصحاب (${fd.friends.length})</h2>
      <div class="list">${fd.friends.length ? fd.friends.map(f => `
        <div class="item">
          <div class="avatar">${f.photoURL ? `<img src="${esc(f.photoURL)}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover">` : esc((f.name || f.username || 'ص').charAt(0).toUpperCase())}</div>
          <div class="body"><div class="t">${esc(f.name)} <span class="tiny ltr">@${esc(f.username)}</span> ${f.online ? '<span class="pill hi" style="font-size:11px">متصل</span>' : '<span class="pill lo" style="font-size:11px">غير متصل</span>'}</div>
          <div class="tiny">ذاكر النهارده: ${fmtMin(f.minutesToday)} · التزام: ${f.streak} يوم · ${f.coins} كوين</div></div>
          <button class="icon-btn" data-act="removeFriend" data-id="${f.id}" title="حذف الصديق">${icon('trash')}</button>
        </div>`).join('') : '<div class="empty">لسه مفيش صحاب مضافين. ابعت طلب لصاحبك بالـusername بتاعه.</div>'}</div>
    </div>
  </div>`;
};

/* ---- الأهداف ---- */
V.goals = () => {
  const t = today(), days = lastDays(7).reverse(), target = S.settings.dailyHours * 60;
  return `<div class="view">
    ${head('الأهداف اليومية', 'حدد اللي عاوز تنجزه النهارده وتابع التزامك.')}
    <div class="grid g-main">
      <div class="stack">
        <div class="card"><h2>أهداف النهارده <small>${fmtLong(t)}</small></h2>${goalList(t)}${goalForm()}</div>
        <div class="card"><h2>هدف المذاكرة اليومي</h2>
          <div style="display:flex;align-items:center;gap:20px;flex-wrap:wrap">
            <div class="ring"><svg viewBox="0 0 104 104"><circle class="bg" cx="52" cy="52" r="44"/><circle class="fg" cx="52" cy="52" r="44" stroke-dasharray="${2 * Math.PI * 44}" stroke-dashoffset="${2 * Math.PI * 44 * (1 - clamp(minutesOn(t) / target, 0, 1))}"/></svg><div class="in"><b class="num" style="font-size:20px">${Math.round(clamp(minutesOn(t) / target, 0, 1) * 100)}%</b></div></div>
            <div><div class="num" style="font-size:26px;font-weight:700">${fmtMin(minutesOn(t))}</div><div class="muted">من ${hours(target)} ساعة النهارده</div>
            <div style="margin-top:10px;display:flex;gap:6px;align-items:center"><span class="tiny">الهدف:</span><button class="btn sm" data-act="dailyDec">−</button><b class="num">${S.settings.dailyHours}س</b><button class="btn sm" data-act="dailyInc">+</button></div></div>
          </div>
        </div>
      </div>
      <div class="card"><h2>آخر 7 أيام</h2>
        <div class="list">${days.map(d => {
          const g = goalsOn(d), dn = g.filter(x => x.done).length, m = minutesOn(d), hit = m >= target;
          return `<div class="item"><div class="body"><div class="t">${d === t ? 'النهارده' : fmtDate(d, { weekday: 'long', day: 'numeric', month: 'short' })}</div><div class="tiny">${g.length ? `${dn}/${g.length} أهداف` : 'من غير أهداف'} · ${fmtMin(m)} مذاكرة</div></div>${hit ? '<span class="pill hi">حققت الهدف</span>' : g.length && dn === g.length ? '<span class="pill mid">أهداف كاملة</span>' : '<span class="pill lo">—</span>'}</div>`;
        }).join('')}</div></div>
    </div>
  </div>`;
};

/* ---- التحليلات ---- */
V.stats = () => {
  const n = ui.statRange, days = lastDays(n), t = today();
  const mins = days.map(minutesOn), done = days.map(doneOn);
  const totalM = mins.reduce((a, b) => a + b, 0), totalD = done.reduce((a, b) => a + b, 0);
  const dueIn = S.tasks.filter(x => days.includes(x.due));
  const onTime = dueIn.filter(x => x.done && x.doneAt <= x.due).length;
  const commit = dueIn.length ? Math.round(onTime / dueIn.length * 100) : 0;
  const goalDays = days.filter(d => minutesOn(d) >= S.settings.dailyHours * 60).length;
  const activeDays = days.filter(dayActive).length;
  const per = S.subjects.map(s => ({ s, m: S.sessions.filter(x => x.subjectId === s.id && days.includes(x.date)).reduce((a, x) => a + x.minutes, 0) })).sort((a, b) => b.m - a.m);
  const pmax = Math.max(1, ...per.map(p => p.m));
  const maxM = Math.max(60, ...mins), maxD = Math.max(1, ...done);
  const bestIdx = mins.indexOf(Math.max(...mins));
  const dense = n > 7 ? 'dense' : '';
  const lab = i => n > 7 ? '' : fmtDate(days[i], { weekday: 'narrow' });
  return `<div class="view">
    ${head('تحليل الإنتاجية', 'شوف تقدمك ومستوى التزامك بمرور الوقت.', `<div class="seg" role="group">${[7, 30].map(k => `<button data-act="statRange" data-id="${k}" aria-pressed="${n === k}">${k} يوم</button>`).join('')}</div>`)}
    <div class="grid g4" style="margin-bottom:16px">
      <div class="card tile dark"><div class="lab">ساعات المذاكرة</div><div class="big num">${hours(totalM)}<small>ساعة</small></div></div>
      <div class="card tile"><div class="lab">مهام منجزة</div><div class="big num">${totalD}<small>مهمة</small></div></div>
      <div class="card tile"><div class="lab">الالتزام بالمواعيد</div><div class="big num">${commit}<small>%</small></div></div>
      <div class="card tile"><div class="lab">أيام حققت الهدف</div><div class="big num">${goalDays}<small>من ${n}</small></div></div>
    </div>
    <div class="grid g2" style="margin-bottom:16px">
      <div class="card"><h2>ساعات المذاكرة يوميًا <small>متوسط ${fmtMin(totalM / n)}</small></h2>
        <div class="chart ${dense}">${mins.map((m, i) => `<div class="col"><span class="v num">${n > 7 ? '' : (m ? hours(m) : '')}</span><div class="b ${m ? 'fill' : ''} ${days[i] === t ? 'today' : ''}" style="height:${Math.max(3, m / maxM * 100)}%"></div><span class="d">${lab(i)}</span></div>`).join('')}</div></div>
      <div class="card"><h2>المهام المنجزة يوميًا</h2>
        <div class="chart ${dense}">${done.map((m, i) => `<div class="col"><span class="v num">${n > 7 ? '' : (m || '')}</span><div class="b ${m ? 'fill' : ''}" style="height:${Math.max(3, m / maxD * 100)}%"></div><span class="d">${lab(i)}</span></div>`).join('')}</div></div>
    </div>
    <div class="grid g2">
      <div class="card"><h2>الوقت حسب المادة</h2>${per.length ? per.map(p => `<div class="hbar"><span class="subj" style="color:var(--ink)"><span class="mark">${icon(MARKS[p.s.mark % MARKS.length])}</span>${esc(p.s.name)}</span><div class="bar"><i style="width:${p.m / pmax * 100}%"></i></div><b class="num" style="text-align:end">${fmtMin(p.m)}</b></div>`).join('') : '<div class="empty">ضيف مواد عشان يتوزع الوقت.</div>'}</div>
      <div class="card"><h2>ملاحظات</h2><div class="list">
        <div class="item"><div class="body"><div class="t">أيام نشطة</div><div class="tiny">ذاكرت أو أنجزت مهمة في ${activeDays} يوم من ${n}.</div></div></div>
        <div class="item"><div class="body"><div class="t">أفضل يوم</div><div class="tiny">${totalM ? `${fmtDate(days[bestIdx], { weekday: 'long', day: 'numeric', month: 'long' })} بـ ${fmtMin(mins[bestIdx])}` : 'لسه مفيش جلسات مسجلة.'}</div></div></div>
        <div class="item"><div class="body"><div class="t">أيام الالتزام ورا بعض</div><div class="tiny">${streak()} يوم</div></div></div>
      </div></div>
    </div>
  </div>`;
};

/* ---- الإعدادات ---- */
// One card, six previews. Each preview carries its own data-theme, so the
// swatches are the real palette, not a second copy of the colours.
function themePickerHTML() {
  const current = normalizeTheme(document.documentElement.getAttribute('data-theme') || (S && S.settings.theme));
  return `<div class="card theme-card">
    <h2>المظهر <small>يتطبق على كل التطبيق</small></h2>
    <div class="theme-grid" role="group" aria-label="اختيار المظهر">
      ${THEMES.map(t => `<button type="button" class="theme-choice" data-act="setTheme" data-id="${t.id}" aria-pressed="${current === t.id}" title="${t.name}">
        <span class="theme-prev" data-theme="${t.id}" aria-hidden="true">
          <span class="tp-strip"></span>
          <span class="tp-surface"></span>
          <span class="tp-dots"><i class="tp-t"></i><i class="tp-m"></i></span>
        </span>
        <span class="theme-name">${t.name}</span>
        <span class="theme-check" aria-hidden="true">${icon('check')}</span>
      </button>`).join('')}
    </div>
  </div>`;
}

V.prefs = () => {
  const s = S.settings;
  const created = S.user.createdAt ? new Date(S.user.createdAt).toLocaleDateString(LOC) : '—';
  return `<div class="view">
    ${head('الإعدادات والحساب', 'حسابك محفوظ في Cloud Firestore و Firebase Auth.', `<button class="btn danger" data-act="logout">تسجيل الخروج</button>`)}
    ${themePickerHTML()}
    <div class="grid g2">
      <div class="stack">
        <div class="card"><h2>الملف الشخصي (@${esc(S.user.username)})</h2>
          <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px;padding-bottom:14px;border-bottom:1px solid var(--line)">
            <div class="avatar" style="width:52px;height:52px;font-size:20px">${S.user.photoURL ? `<img src="${esc(S.user.photoURL)}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover">` : esc((S.user.name || S.user.username || 'ط').charAt(0).toUpperCase())}</div>
            <div style="flex:1;min-width:0">
              <div class="t"><b>${esc(S.user.name || S.user.username)}</b> · <span class="pill mid">المستوى ${S.user.level || 1}</span></div>
              <div class="tiny ltr">${esc(S.user.email || '')} · UID: ${esc((S.user.uid || S.user.id || '').slice(0, 12))}...</div>
              <div class="tiny">انضمام: ${created} · ${S.user.coins} كوين · مذاكرة ${S.user.studyMinutes || 0} د · ${S.user.completedTasks || 0} مهمة</div>
            </div>
          </div>
          <div class="setrow"><label for="pUser">اسم المستخدم</label><input type="text" id="pUser" class="ltr" data-prof="username" value="${esc(S.user.username)}" maxlength="30"></div>
          <div class="setrow"><label for="pName">الاسم المعروض</label><input type="text" id="pName" data-prof="name" value="${esc(S.user.name)}" maxlength="40"></div>
          <div class="setrow"><label for="pPhoto">رابط الصورة (PFP URL)</label><input type="url" id="pPhoto" class="ltr" data-prof="photoURL" value="${esc(S.user.photoURL || '')}" placeholder="https://..."></div>
          <div class="setrow"><span>رفع صورة شخصية (Storage)</span><input type="file" id="pfpUploadInput" accept="image/*" style="max-width:200px"></div>
          <div class="setrow"><label for="pMajor">التخصص / الفرقة</label><input type="text" id="pMajor" data-prof="major" value="${esc(S.user.major)}" maxlength="50"></div>
          <div class="setrow"><label for="pUni">الجامعة أو المدرسة</label><input type="text" id="pUni" data-prof="uni" value="${esc(S.user.uni)}" maxlength="50"></div>
        </div>
        <div class="card"><h2>المذاكرة والتنبيهات</h2>
          <div class="setrow"><label for="pDaily">هدف المذاكرة اليومي <small>بالساعات</small></label><input type="number" id="pDaily" data-set="dailyHours" data-num value="${s.dailyHours}" min="0.5" max="16" step="0.5"></div>
          <div class="setrow"><label for="pFocus">مدة التركيز <small>بالدقايق</small></label><input type="number" id="pFocus" data-set="focusMin" data-num value="${s.focusMin}" min="5" max="120"></div>
          <div class="setrow"><label for="pBreak">مدة الاستراحة <small>بالدقايق</small></label><input type="number" id="pBreak" data-set="breakMin" data-num value="${s.breakMin}" min="1" max="60"></div>
          <div class="setrow"><span>صوت تنبيه التايمر</span><input type="checkbox" class="check" ${s.soundEnabled ? 'checked' : ''} data-set-chk="soundEnabled"></div>
          <div class="setrow"><span>إشعار المتصفح لما يخلص</span><div style="display:flex;gap:8px;align-items:center"><button class="btn sm" data-act="reqNotif">طلب الإذن</button><input type="checkbox" class="check" ${s.notifEnabled ? 'checked' : ''} data-set-chk="notifEnabled"></div></div>
          <div class="setrow"><span>اهتزاز الموبايل</span><input type="checkbox" class="check" ${s.vibrateEnabled ? 'checked' : ''} data-set-chk="vibrateEnabled"></div>
        </div>
      </div>
      <div class="stack">
        <div class="card"><h2>التنسيق</h2>
          <div class="setrow"><span>الكثافة</span><div class="seg" role="group">${[['comfortable', 'مريح'], ['compact', 'مضغوط']].map(([k, l]) => `<button data-act="setDensity" data-id="${k}" aria-pressed="${s.density === k}">${l}</button>`).join('')}</div></div>
          <div class="setrow"><label for="pWs">أول يوم في الأسبوع</label><select id="pWs" data-set="weekStart" data-num>${[[6, 'السبت'], [0, 'الأحد'], [1, 'الاتنين']].map(([v, l]) => `<option value="${v}" ${s.weekStart === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
        <div class="card"><h2>البيانات والنسخ الاحتياطي <small>Cloud Firestore</small></h2>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="exportData">نسخة احتياطية JSON</button><button class="btn" data-act="importData">استرجاع نسخة</button><button class="btn" data-act="loadDemo">تحميل بيانات تجريبية</button><button class="btn danger" data-act="resetAll">مسح المهام والمواد</button></div></div>
      </div>
    </div>
  </div>`;
};

/* ============ المظهر: ستة لوحات في مكان واحد (توكينز CSS) ============ */
const THEMES = [
  { id: 'night', name: 'الليل' },
  { id: 'ocean', name: 'المحيط' },
  { id: 'dawn', name: 'الشفق' },
  { id: 'forest', name: 'الغابة' },
  { id: 'sun', name: 'الشمس' },
  { id: 'coal', name: 'الفحم' }
];
const THEME_IDS = THEMES.map(t => t.id);
const THEME_KEY = 'taskly.theme';
const LEGACY_THEME = { light: 'night', dark: 'night', auto: 'night' };

function normalizeTheme(v) {
  const id = String(v || '');
  if (THEME_IDS.includes(id)) return id;
  return LEGACY_THEME[id] || 'night';
}

function storedTheme() {
  try { return normalizeTheme(localStorage.getItem(THEME_KEY)); } catch (_) { return 'night'; }
}

function applyTheme(id) {
  const t = normalizeTheme(id);
  document.documentElement.setAttribute('data-theme', t);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    if (bg) meta.setAttribute('content', bg);
  }
  return t;
}

let themeSaveSeq = 0;

async function saveTheme(id) {
  const t = normalizeTheme(id);
  const seq = ++themeSaveSeq;
  try { localStorage.setItem(THEME_KEY, t); } catch (_) { /* private mode */ }
  if (!S) return t;
  S.settings.theme = t;
  try {
    const res = await api('/api/user/settings', { method: 'POST', body: { theme: t } });
    // A newer pick may have been sent while this one was in flight: its answer
    // is older than what is on screen, so it must not overwrite the state.
    if (seq !== themeSaveSeq) return t;
    S = res.state;
    S.settings.theme = t;
    applyTheme(t);
  } catch (err) {
    console.warn('[Taskly theme] save failed:', err.message);
  }
  return t;
}

// Mark the chosen preview without re-rendering the page (no scroll jump).
function paintThemePicker() {
  const current = normalizeTheme(document.documentElement.getAttribute('data-theme'));
  document.querySelectorAll('.theme-choice').forEach(el => {
    el.setAttribute('aria-pressed', String(el.dataset.id === current));
  });
}

/* ============ شاشة الدخول والتسجيل (Firebase Auth) ============ */
function renderAuth() {
  // Never replace the app or show the login form while a session exists.
  if (!ui.authBusy && window.TasklyAuth?.getCurrentUser?.()) {
    console.info('[Taskly boot] login screen skipped: a user is signed in.');
    return;
  }
  // The login screen uses the saved theme too, so signing in never repaints.
  applyTheme(storedTheme());
  window.TasklyHero?.unmount();
  window.TasklyCompanion?.hide();
  // The auth screen is the whole page: no shell, no hero, no dock, no scroll.
  document.getElementById('app')?.remove();
  document.getElementById('layer').innerHTML = '';
  document.body.classList.remove('has-hero', 'hero-scrolled', 'has-dock');
  document.body.classList.add('auth-mode');
  window.scrollTo(0, 0);
  const mode = ui.authMode || 'login';
  const isReg = mode === 'register';
  const isReset = mode === 'reset';
  const fbReady = window.TasklyAuth?.isConfigured();
  const initErr = window.TasklyAuth?.getInitError?.() || window.__TASKLY_AUTH_ERR__ || '';
  const lastAuthErr = window.TasklyAuth?.getLastAuthError?.() || '';

  // While getRedirectResult() resolves, the login form stays off screen so it
  // cannot flash back after the Google round-trip.
  if (ui.authBusy) {
    document.getElementById('root').innerHTML = `
    <div class="auth-wrap"><div class="auth-card" style="text-align:center">
      <div class="auth-head" style="justify-content:center"><i>${icon('check')}</i><div><h1>Taskly</h1><p>جارٍ التحقق من تسجيل الدخول...</p></div></div>
      <div class="auth-spin" role="status" aria-label="جارٍ التحقق من تسجيل الدخول"></div>
      <p class="tiny" style="margin-top:14px">بنستلم نتيجة تسجيل الدخول من جوجل. لحظة واحدة.</p>
    </div></div>`;
    return;
  }

  document.getElementById('root').innerHTML = `
  <div class="auth-wrap">
    <div class="auth-card">
      <div class="auth-head"><i>${icon('check')}</i><div><h1>Taskly</h1><p>مساعدك الدراسي · Firebase Auth + Firestore</p></div></div>
      ${initErr ? `<div class="err" style="margin-bottom:14px;line-height:1.7"><b>خطأ في تهيئة المصادقة</b><br>${esc(initErr)}</div>`
        : !fbReady ? `<div class="err" style="margin-bottom:14px;line-height:1.7">
        <b>إعدادات تطبيق الويب (Firebase Web App) ناقصة</b><br>
        أضف قيم <code>FIREBASE_WEB_API_KEY</code> و <code>FIREBASE_AUTH_DOMAIN</code> و <code>FIREBASE_MESSAGING_SENDER_ID</code> و <code>FIREBASE_APP_ID</code> في ملف <code>.env</code> ثم أعد تشغيل السيرفر.
      </div>` : ''}
      <div class="seg" style="display:flex;margin-bottom:16px">
        <button style="flex:1" data-act="authMode" data-id="login" aria-pressed="${mode === 'login'}">دخول</button>
        <button style="flex:1" data-act="authMode" data-id="register" aria-pressed="${isReg}">حساب جديد</button>
        <button style="flex:1" data-act="authMode" data-id="reset" aria-pressed="${isReset}">استعادة كلمة المرور</button>
      </div>
      <div id="authErr">${lastAuthErr ? `<div class="err" style="margin-bottom:14px;line-height:1.7">${esc(lastAuthErr)}</div>` : ''}</div>
      ${!isReset ? `<button type="button" class="btn google-btn" style="width:100%;margin-bottom:12px" data-act="googleLogin" ${!fbReady ? 'disabled' : ''}>
        <span class="g-wrap" style="color:#111;font-weight:700;font-size:12px;background:#fff;border-radius:50%;width:20px;height:20px;display:grid;place-items:center">G</span><span>المتابعة بحساب Google</span>
      </button>
      <div class="auth-or">أو بالبريد الإلكتروني</div>` : ''}
      <form data-form="authForm">
        <div class="fg2"><label for="aEmail">البريد الإلكتروني</label><input type="email" id="aEmail" name="email" required autocomplete="email" class="ltr" placeholder="student@example.com"></div>
        ${isReg ? `
        <div class="fg2"><label for="aName">اسمك المعروض</label><input type="text" id="aName" name="displayName" placeholder="أحمد محمد"></div>
        <div class="row" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div class="fg2"><label for="aMajor">التخصص</label><input type="text" id="aMajor" name="major" placeholder="هندسة / حاسبات"></div>
          <div class="fg2"><label for="aUni">الجامعة / المدرسة</label><input type="text" id="aUni" name="uni" placeholder="اختياري"></div>
        </div>` : ''}
        ${!isReset ? `<div class="fg2"><label for="aPass">كلمة المرور</label><input type="password" id="aPass" name="password" required autocomplete="${isReg ? 'new-password' : 'current-password'}" placeholder="6 أحرف على الأقل"></div>` : ''}
        ${isReg ? `<label class="chk"><input type="checkbox" name="withDemo" checked><span>ابدأ ببيانات تجريبية تساعدني أجرب الموقع فورًا</span></label>` : ''}
        <button class="btn primary" type="submit" style="width:100%;margin-top:8px" ${!fbReady ? 'disabled' : ''}>${isReset ? 'إرسال رابط إعادة التعيين' : isReg ? 'إنشاء الحساب والدخول' : 'دخول'}</button>
      </form>
    </div>
  </div>`;
}

/* ============ العرض الرئيسي والراوتر ============ */
function ensureShell() {
  const root = document.getElementById('root');
  if (document.getElementById('app')) return;
  // insert, never overwrite: the hero lives in #root as a sibling of #app
  root.insertAdjacentHTML('beforeend', `<div id="app">
    <aside class="side">
      <div class="brand"><div class="brand-l"><i>${icon('check')}</i><span>Taskly</span></div><a href="#store" class="coin-chip" title="المتجر">${icon('coin')}<span class="num" id="coinChipVal">0</span></a></div>
      <button class="nav-toggle" type="button" data-act="toggleSide" id="navToggle" aria-label="إظهار القائمة">${icon('menu')}</button>
      <nav class="nav" id="nav" aria-label="التنقل الرئيسي"></nav>
      <div class="side-foot">
        <a href="#focus" class="mini-timer" id="miniTimer">${icon('timer')}<span>جلسة شغالة</span><b class="num ltr" id="miniClock">00:00</b></a>
        <div class="user"><div class="avatar" id="avatar">ط</div><div><b id="uName">طالب</b><small id="uSub">Taskly</small></div><button class="icon-btn" data-act="toggleTheme" aria-label="تبديل الوضع الليلي" id="themeBtn"></button></div>
      </div>
    </aside>
    <main id="main"></main>
  </div>`);
}

// The phone bar scrolls sideways. Keep the active page in view without
// touching the page scroll. Desktop keeps its own rail scrolled too.
function keepActiveNavInView(nav) {
  const active = nav && nav.querySelector('a[aria-current="page"]');
  if (!nav || !active) return;
  const phone = (() => { try { return matchMedia('(max-width:820px)').matches; } catch (_) { return false; } })();
  requestAnimationFrame(() => {
    if (phone) {
      if (nav.scrollWidth > nav.clientWidth + 2) {
        try { active.scrollIntoView({ inline: 'center', block: 'nearest' }); } catch (_) { /* old browser */ }
      }
      return;
    }
    if (nav.scrollHeight > nav.clientHeight + 2) {
      const ar = active.getBoundingClientRect();
      const nr = nav.getBoundingClientRect();
      nav.scrollTop += (ar.top - nr.top) - (nav.clientHeight - ar.height) / 2;
    }
  });
}

function renderSide() {
  ensureShell();
  const r = route();
  const navEl = document.getElementById('nav');
  navEl.innerHTML = ROUTES.map(([k, l, i]) => `<a href="#${k}" data-route="${k}" ${r === k ? 'aria-current="page"' : ''} title="${l}" aria-label="${l}">${icon(i)}<span class="nav-full">${l}</span><span class="nav-short">${NAV_SHORT[k] || l}</span></a>`).join('');
  keepActiveNavInView(navEl);
  document.getElementById('uName').textContent = S.user.name || S.user.username;
  document.getElementById('uSub').textContent = `${S.user.major || '@' + S.user.username} · Lv.${S.user.level || 1}`;
  const avEl = document.getElementById('avatar');
  if (S.user.photoURL) {
    avEl.innerHTML = `<img src="${esc(S.user.photoURL)}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover">`;
  } else {
    avEl.textContent = (S.user.name || S.user.username || 'ط').charAt(0).toUpperCase();
  }
  document.getElementById('coinChipVal').textContent = S.user.coins;
  const dark = document.documentElement.dataset.theme === 'dark' || (document.documentElement.dataset.theme === undefined && matchMedia('(prefers-color-scheme:dark)').matches);
  document.getElementById('themeBtn').innerHTML = icon(dark ? 'sun' : 'moon');
  paintTimer();
}

function applyPrefs() {
  if (!S) return;
  applyTheme(S.settings.theme);
  document.documentElement.dataset.density = S.settings.density;
}

function render() {
  if (!S) { renderAuth(); return; }
  // Logged in: the auth screen is removed from the page, not only hidden.
  document.body.classList.remove('auth-mode');
  document.querySelectorAll('.auth-wrap').forEach(el => el.remove());
  applyPrefs();
  renderSide();
  const r = route();
  document.getElementById('main').innerHTML = V[r]();
  paintTimer();
  if (r === 'ai') {
    updateAttentionUI();
    attachAiDomHandlers();
  }
  if (r === 'game') startGameCountdown();
  else stopGameCountdown();

  // Section 1: keep the hero in sync with the real session (name, level, photo).
  window.TasklyHero?.sync({
    name: S.user.name || S.user.username || '',
    level: S.user.level || 1,
    photoURL: S.user.photoURL || '',
    greeting: greeting()
  });

  // Section 2: the docked companion lives on every screen with the real name.
  const companionName = S.user.name || S.user.username || '';
  window.TasklyCompanion?.sync({ name: companionName });
  window.TasklyCompanion?.show();
  window.TasklyCompanion?.setRoute(r);
}

async function onRouteEnter() {
  if (!S) return;
  const r = route();
  // Render the page at once so the nav marks the new item. The data refresh
  // re-renders when it arrives; a slow call never leaves the old page on screen.
  if (r === 'store') {
    render();
    api('/api/store')
      .then((d) => { ui.storeData = d; if (route() === 'store') render(); })
      .catch(() => {});
  } else if (r === 'friends') {
    render();
    api('/api/friends')
      .then((d) => { ui.friendsData = d; if (route() === 'friends') render(); })
      .catch(() => {});
  } else if (r === 'rooms') {
    render();
    if (!ui.activeRoom) {
      api('/api/rooms')
        .then((d) => { ui.roomsData = d; if (route() === 'rooms') render(); })
        .catch(() => {});
    }
  } else if (r === 'ai') {
    // Show the page at once; a slow status call must not block the route.
    render();
    api('/api/ai/status')
      .then((s) => { ui.aiStatus = s; if (route() === 'ai') render(); })
      .catch(() => {});
  } else if (r === 'game') {
    ui.gameStatus = await api('/api/game/status').catch(() => ui.gameStatus);
    render();
  } else {
    render();
  }
}

window.addEventListener('hashchange', () => {
  if (T.lock && location.hash !== '#focus') { location.hash = '#focus'; return; }
  onRouteEnter();
  // Home is hero + dashboard in one page: go to the top for home, go straight
  // to the dashboard for every other route so the hero does not hide the view.
  const app = document.getElementById('app');
  if (route() === 'home' || !document.body.classList.contains('has-hero') || !app) {
    window.scrollTo(0, 0);
  } else {
    app.scrollIntoView({ block: 'start' });
  }
});

/* ============ Game Countdown Enforcement (Feature 4) ============ */
function stopGameCountdown() {
  clearInterval(ui.gameTimerIv);
  ui.gameTimerIv = null;
}

function startGameCountdown() {
  stopGameCountdown();
  const act = ui.gameStatus?.activeTicket;
  if (!act) return;
  let rem = act.remainingSeconds;
  let syncCounter = 0;

  ui.gameTimerIv = setInterval(async () => {
    if (route() !== 'game') { stopGameCountdown(); return; }
    rem = Math.max(0, Math.ceil((act.expiresAt - Date.now()) / 1000));
    const badge = document.getElementById('gameTimerBadge');
    if (badge) badge.textContent = mmss(rem);

    syncCounter++;
    if (syncCounter % 15 === 0 || rem <= 0) {
      try {
        const gs = await api('/api/game/status');
        ui.gameStatus = gs;
        if (!gs.activeTicket || gs.activeTicket.remainingSeconds <= 0) {
          rem = 0;
        }
      } catch (_) {}
    }

    if (rem <= 0) {
      stopGameCountdown();
      const frame = document.getElementById('gameFrame');
      if (frame && frame.contentWindow) {
        frame.contentWindow.postMessage({ type: 'ticket_expired' }, '*');
      }
      toast('انتهى وقت التذكرة! تم إغلاق اللعبة.');
      ui.gameStatus = await api('/api/game/status').catch(() => ({ activeTicket: null, unusedTickets: [] }));
      render();
    }
  }, 1000);
}

/* ============ YouTube Player & PDF Reader Verification (Feature 8) ============ */
function attachAiDomHandlers() {
  if (ui.aiTab === 'video' && ui.activeVideoId) {
    mountYoutubePlayer(ui.activeVideoId);
  }
  const reader = document.getElementById('pdfReaderBox');
  if (reader) {
    const touchRead = () => { T.lastReadActivityAt = Date.now(); };
    reader.addEventListener('scroll', touchRead, { passive: true });
    reader.addEventListener('click', touchRead, { passive: true });
    touchRead();
  }
}

function mountYoutubePlayer(videoId) {
  const el = document.getElementById('ytPlayer');
  if (!el) return;
  if (window.YT && window.YT.Player) {
    try {
      T.ytPlayer = new window.YT.Player('ytPlayer', {
        videoId,
        playerVars: { rel: 0, modestbranding: 1 },
        events: {
          onStateChange: ev => {
            T.ytPlaying = (ev.data === window.YT.PlayerState.PLAYING);
            if (T.ytPlaying) {
              T.ytLastAdvanceAt = Date.now();
              T.ytLastTime = T.ytPlayer.getCurrentTime ? T.ytPlayer.getCurrentTime() : 0;
            }
            updateAttentionUI();
          }
        }
      });
    } catch (_) {
      el.outerHTML = `<iframe src="https://www.youtube.com/embed/${encodeURIComponent(videoId)}" allowfullscreen></iframe>`;
    }
  } else {
    el.outerHTML = `<iframe src="https://www.youtube.com/embed/${encodeURIComponent(videoId)}" allowfullscreen></iframe>`;
    T.ytPlaying = true;
    T.ytLastAdvanceAt = Date.now();
  }
}

window.onYouTubeIframeAPIReady = () => {
  if (route() === 'ai' && ui.aiTab === 'video' && ui.activeVideoId) {
    mountYoutubePlayer(ui.activeVideoId);
  }
};

/* ============ نوافذ وتنبيهات ============ */
function closeModal() { document.getElementById('layer').innerHTML = ''; }
function modal(title, body, { onSubmit, submitLabel = 'حفظ', cancel = true } = {}) {
  const layer = document.getElementById('layer');
  layer.innerHTML = `<div class="overlay" data-overlay><form class="modal" role="dialog" aria-modal="true" novalidate><h3>${title}</h3><div id="mErr"></div>${body}<div class="foot">${cancel ? '<button type="button" class="btn" data-act="closeModal">إلغاء</button>' : ''}<button type="submit" class="btn primary">${submitLabel}</button></div></form></div>`;
  const f = layer.querySelector('form');
  f.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const r = onSubmit && (await onSubmit(new FormData(f)));
      if (typeof r === 'string') { document.getElementById('mErr').innerHTML = `<div class="err">${esc(r)}</div>`; }
      else closeModal();
    } catch (err) {
      document.getElementById('mErr').innerHTML = `<div class="err">${esc(err.message)}</div>`;
    }
  });
  const first = f.querySelector('input:not([type=hidden]),select,textarea');
  if (first) setTimeout(() => first.focus(), 30);
}
function confirmBox(msg, yes, label = 'تأكيد') {
  modal('متأكد؟', `<p class="muted" style="margin-bottom:12px">${msg}</p>`, { onSubmit: () => yes(), submitLabel: label });
}
let toastT;
function toast(msg, undo) {
  document.querySelectorAll('.toast').forEach(x => x.remove());
  const el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">تراجع</button>' : ''}`;
  if (undo) el.querySelector('button').onclick = () => { undo(); el.remove(); };
  document.body.appendChild(el); clearTimeout(toastT); toastT = setTimeout(() => el.remove(), undo ? 5000 : 3400);
}
const opt = (list, sel, none) => (none ? `<option value="">${none}</option>` : '') + list.map(([v, l]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');
const subjOpts = (sel, none) => opt(S.subjects.map(s => [s.id, s.name]), sel, none);

/* ============ نماذج CRUD ============ */
function taskForm(t) {
  if (!S.subjects.length) {
    modal('ضيف مادة الأول', '<p class="muted">كل مهمة لازم تتربط بمادة. ضيف مادة وبعدها ارجع.</p>', { onSubmit: () => { location.hash = '#subjects'; setTimeout(() => A.newSubject(), 50); }, submitLabel: 'إضافة مادة' });
    return;
  }
  const v = t || { title: '', subjectId: ui.taskS || S.subjects[0].id, due: addDays(today(), 1), importance: 2, est: 45, notes: '' };
  modal(t ? 'تعديل المهمة' : 'مهمة جديدة', `
    <div class="fg2"><label for="fTitle">اسم المهمة</label><input type="text" id="fTitle" name="title" value="${esc(v.title)}" maxlength="120" placeholder="مثال: حل شيت 3"></div>
    <div class="row"><div class="fg2"><label for="fSub">المادة</label><select id="fSub" name="subjectId">${subjOpts(v.subjectId)}</select></div>
    <div class="fg2"><label for="fDue">ميعاد التسليم</label><input type="date" id="fDue" name="due" value="${v.due}"></div></div>
    <div class="row"><div class="fg2"><span class="l">الأهمية</span><div class="seg" style="display:flex">${[[1, 'عادية'], [2, 'مهمة'], [3, 'عاجلة']].map(([k, l]) => `<label style="flex:1;text-align:center"><input type="radio" name="importance" value="${k}" ${v.importance === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
    <div class="fg2"><label for="fEst">الوقت المتوقع (دقيقة)</label><input type="number" id="fEst" name="est" value="${v.est}" min="5" max="1440" step="5"></div></div>
    <div class="fg2"><label for="fNotes">ملاحظات</label><textarea id="fNotes" name="notes" placeholder="اختياري">${esc(v.notes)}</textarea></div>`,
  {
    onSubmit: async fd => {
      const title = (fd.get('title') || '').trim(); if (!title) return 'اكتب اسم المهمة.';
      if (!fd.get('due')) return 'اختار ميعاد التسليم.';
      const body = { title, subjectId: fd.get('subjectId'), due: fd.get('due'), importance: Number(fd.get('importance')), est: clamp(Number(fd.get('est')) || 30, 5, 1440), notes: (fd.get('notes') || '').trim() };
      const res = t ? await api(`/api/tasks/${t.id}`, { method: 'PUT', body }) : await api('/api/tasks', { method: 'POST', body });
      S = res.state; render(); toast(t ? 'اتحدّثت المهمة' : 'اتضافت المهمة');
    }
  });
}

function subjectForm(s) {
  const v = s || { name: '', code: '', teacher: '', mark: S.subjects.length % MARKS.length, weekly: 4, isHeavy: false };
  modal(s ? 'تعديل المادة' : 'مادة جديدة', `
    <div class="fg2"><label for="sName">اسم المادة</label><input type="text" id="sName" name="name" value="${esc(v.name)}" maxlength="50" placeholder="مثال: تفاضل، ميكانيكس، فيزياء..."></div>
    <div class="row"><div class="fg2"><label for="sCode">الكود</label><input type="text" id="sCode" name="code" value="${esc(v.code)}" maxlength="14" class="ltr"></div>
    <div class="fg2"><label for="sWeekly">هدف أسبوعي (ساعات)</label><input type="number" id="sWeekly" name="weekly" value="${v.weekly}" min="0" max="60"></div></div>
    <div class="fg2"><label for="sTeacher">المدرّس</label><input type="text" id="sTeacher" name="teacher" value="${esc(v.teacher)}" maxlength="40"></div>
    <label class="chk"><input type="checkbox" name="isHeavy" ${v.isHeavy ? 'checked' : ''}><span>مادة تقيلة (مهمتها بـ 60 كوين بدل 30 — تلقائي للماث والميكانيكس والفيزياء)</span></label>
    <div class="fg2"><span class="l">الرمز</span><div class="seg" style="display:flex;flex-wrap:wrap">${MARKS.map((m, i) => `<label><input type="radio" name="mark" value="${i}" ${v.mark === i ? 'checked' : ''}><span>${icon(m, 'width="16" height="16"')}</span></label>`).join('')}</div></div>`,
  {
    onSubmit: async fd => {
      const name = (fd.get('name') || '').trim(); if (!name) return 'اكتب اسم المادة.';
      const body = { name, code: (fd.get('code') || '').trim(), teacher: (fd.get('teacher') || '').trim(), mark: Number(fd.get('mark')), weekly: Number(fd.get('weekly')) || 0 };
      if (s || fd.get('isHeavy')) body.isHeavy = !!fd.get('isHeavy');
      const res = s ? await api(`/api/subjects/${s.id}`, { method: 'PUT', body }) : await api('/api/subjects', { method: 'POST', body });
      S = res.state; render(); toast('اتحفظت المادة');
    }
  });
}

function examForm(e) {
  if (!S.subjects.length) { toast('ضيف مادة الأول من صفحة المواد'); return; }
  const v = e || { title: '', subjectId: S.subjects[0].id, date: addDays(today(), 7), time: '10:00', place: '', topics: [] };
  modal(e ? 'تعديل الامتحان' : 'امتحان جديد', `
    <div class="fg2"><label for="eTitle">اسم الامتحان</label><input type="text" id="eTitle" name="title" value="${esc(v.title)}" maxlength="80"></div>
    <div class="row"><div class="fg2"><label for="eSub">المادة</label><select id="eSub" name="subjectId">${subjOpts(v.subjectId)}</select></div><div class="fg2"><label for="ePlace">المكان</label><input type="text" id="ePlace" name="place" value="${esc(v.place)}" maxlength="40"></div></div>
    <div class="row"><div class="fg2"><label for="eDate">التاريخ</label><input type="date" id="eDate" name="date" value="${v.date}"></div><div class="fg2"><label for="eTime">الساعة</label><input type="time" id="eTime" name="time" value="${v.time}"></div></div>
    <div class="fg2"><label for="eTopics">الموضوعات المطلوبة (موضوع في كل سطر)</label><textarea id="eTopics" name="topics">${esc(v.topics.map(x => x.t).join('\n'))}</textarea></div>`,
  {
    onSubmit: async fd => {
      const title = (fd.get('title') || '').trim(); if (!title) return 'اكتب اسم الامتحان.';
      if (!fd.get('date')) return 'اختار تاريخ الامتحان.';
      const old = e ? e.topics : [];
      const topics = (fd.get('topics') || '').split('\n').map(x => x.trim()).filter(Boolean).map(x => ({ t: x, d: !!(old.find(o => o.t === x) || {}).d }));
      const body = { title, subjectId: fd.get('subjectId'), place: (fd.get('place') || '').trim(), date: fd.get('date'), time: fd.get('time') || '', topics };
      const res = e ? await api(`/api/exams/${e.id}`, { method: 'PUT', body }) : await api('/api/exams', { method: 'POST', body });
      S = res.state; render(); toast('اتحفظ الامتحان');
    }
  });
}

function eventForm(ev, date) {
  const v = ev || { title: '', date: date || today(), time: '09:00', end: '10:30', type: 'lecture', subjectId: '' };
  modal(ev ? 'تعديل الحدث' : 'حدث جديد', `
    <div class="fg2"><label for="vTitle">اسم الحدث</label><input type="text" id="vTitle" name="title" value="${esc(v.title)}" maxlength="80"></div>
    <div class="row"><div class="fg2"><label for="vType">النوع</label><select id="vType" name="type">${opt([['lecture', 'محاضرة'], ['study', 'مذاكرة'], ['other', 'أخرى']], v.type)}</select></div><div class="fg2"><label for="vSub">المادة</label><select id="vSub" name="subjectId">${subjOpts(v.subjectId, 'بدون مادة')}</select></div></div>
    <div class="row"><div class="fg2"><label for="vDate">التاريخ</label><input type="date" id="vDate" name="date" value="${v.date}"></div><div class="fg2" style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div><label for="vTime" class="tiny">من</label><input type="time" id="vTime" name="time" value="${v.time || ''}"></div><div><label for="vEnd" class="tiny">إلى</label><input type="time" id="vEnd" name="end" value="${v.end || ''}"></div></div></div>`,
  {
    onSubmit: async fd => {
      const title = (fd.get('title') || '').trim(); if (!title) return 'اكتب اسم الحدث.';
      const body = { title, type: fd.get('type'), subjectId: fd.get('subjectId') || '', date: fd.get('date') || today(), time: fd.get('time') || '', end: fd.get('end') || '' };
      const res = ev ? await api(`/api/events/${ev.id}`, { method: 'PUT', body }) : await api('/api/events', { method: 'POST', body });
      ui.calSel = body.date; ui.calMonth = body.date.slice(0, 7);
      S = res.state; render(); toast('اتحفظ الحدث');
    }
  });
}

function manualForm() {
  modal('تسجيل جلسة مذاكرة سابقة', `
    <p class="tiny" style="margin-bottom:10px">ملاحظة: الجلسات اليدوية بتتسجل في تحليلاتك، لكن الكوينز بتتحسب فقط في جلسات التايمر الحقيقية.</p>
    <div class="row"><div class="fg2"><label for="mMin">المدة (دقيقة)</label><input type="number" id="mMin" name="minutes" value="45" min="1" max="720"></div><div class="fg2"><label for="mDate">التاريخ</label><input type="date" id="mDate" name="date" value="${today()}" max="${today()}"></div></div>
    <div class="fg2"><label for="mSub">المادة</label><select id="mSub" name="subjectId">${subjOpts('', 'بدون مادة')}</select></div>`,
  {
    onSubmit: async fd => {
      const minutes = Number(fd.get('minutes')); if (!(minutes >= 1)) return 'اكتب مدة صحيحة بالدقايق.';
      const res = await api('/api/sessions/manual', { method: 'POST', body: { minutes, date: fd.get('date') || today(), subjectId: fd.get('subjectId') || null } });
      S = res.state; render(); toast('اتسجلت الجلسة');
    }
  });
}

/* ============ WebSocket Room Events ============ */
window.TasklyRTC.subscribe(msg => {
  if (msg.type === 'room-joined' || msg.type === 'room-state') {
    ui.activeRoom = { room: msg.room, participants: msg.participants, leaderboard: msg.leaderboard, activeQuiz: msg.activeQuiz, timer: msg.timer };
    if (msg.type === 'room-joined') {
      ui.roomChat = [];
      ui.roomBonuses = null;
      ui.quizAnswers = {};
    }
    clearInterval(ui.roomTimerIv);
    if (msg.timer?.running) {
      ui.roomTimerIv = setInterval(() => {
        if (!ui.activeRoom?.timer?.running) return;
        ui.activeRoom.timer.remainingSec = Math.max(0, ui.activeRoom.timer.remainingSec - 1);
        const c = document.getElementById('roomSessionClock');
        if (c) c.textContent = mmss(ui.activeRoom.timer.remainingSec);
      }, 1000);
    }
    if (route() === 'rooms') render();
  } else if (msg.type === 'room-timer-update' && ui.activeRoom) {
    ui.activeRoom.timer = { running: msg.running, remainingSec: msg.remainingSec, totalSec: msg.totalSec };
    clearInterval(ui.roomTimerIv);
    if (msg.running) {
      ui.roomTimerIv = setInterval(() => {
        if (!ui.activeRoom?.timer?.running) return;
        ui.activeRoom.timer.remainingSec = Math.max(0, ui.activeRoom.timer.remainingSec - 1);
        const c = document.getElementById('roomSessionClock');
        if (c) c.textContent = mmss(ui.activeRoom.timer.remainingSec);
      }, 1000);
    }
    if (msg.finished) toast('انتهى وقت جلسة الروم!');
    if (route() === 'rooms') render();
  } else if (msg.type === 'voice-state-update' && ui.activeRoom) {
    const p = ui.activeRoom.participants.find(x => x.userId === msg.userId);
    if (p) {
      p.muted = msg.muted;
      p.speaking = msg.speaking;
      p.handRaised = msg.handRaised;
      if (route() === 'rooms') render();
    }
  } else if (msg.type === 'leaderboard-update' && ui.activeRoom) {
    ui.activeRoom.leaderboard = msg.leaderboard;
    if (route() === 'rooms') render();
  } else if (msg.type === 'room-chat') {
    ui.roomChat.push(msg);
    if (route() === 'rooms') {
      const box = document.getElementById('roomChatBox');
      if (box) {
        box.innerHTML = ui.roomChat.map(m => `<div class="chat-msg ${m.isQuestion ? 'q' : ''}"><div class="tiny"><b>${esc(m.name)}</b> ${m.isQuestion ? '· سؤال (+5 تفاعل)' : ''}</div><div>${esc(m.text)}</div></div>`).join('');
        box.scrollTop = box.scrollHeight;
      }
    }
  } else if (msg.type === 'quiz-started' && ui.activeRoom) {
    ui.activeRoom.activeQuiz = msg.quiz;
    ui.quizAnswers = {};
    toast(`بدأ كويز: ${msg.quiz.title}`);
    if (route() === 'rooms') render();
  } else if (msg.type === 'quiz-answer-ack') {
    ui.quizAnswers[`${msg.quizId}_${msg.qIndex}`] = { choice: msg.correctChoice, isCorrect: msg.isCorrect, points: msg.points };
    if (route() === 'rooms') render();
  } else if (msg.type === 'quiz-ended' && ui.activeRoom) {
    ui.activeRoom.activeQuiz = null;
    ui.activeRoom.leaderboard = msg.leaderboard;
    toast('انتهى الكويز!');
    if (route() === 'rooms') render();
  } else if (msg.type === 'room-ended') {
    clearInterval(ui.roomTimerIv);
    ui.roomBonuses = msg.bonuses;
    toast('انتهت الروم وتم توزيع مكافآت التفاعل!');
    api('/api/me').then(r => { S = r.state; renderSide(); }).catch(() => {});
    setTimeout(() => {
      ui.activeRoom = null;
      onRouteEnter();
    }, 3500);
  } else if (msg.type === 'room-kicked' || msg.type === 'room-left') {
    clearInterval(ui.roomTimerIv);
    ui.activeRoom = null;
    if (msg.reason) toast(msg.reason);
    onRouteEnter();
  } else if (msg.type === 'room-error') {
    toast(msg.error);
  }
});

/* ============ الأفعال (Actions) ============ */
const A = {
  closeModal,
  authMode(id) { ui.authMode = id; renderAuth(); },
  toggleSide() { document.querySelector('.side')?.classList.toggle('expanded'); },
  async googleLogin() {
    const box = document.getElementById('authErr');
    const gbtn = document.querySelector('[data-act="googleLogin"]');
    if (box) box.innerHTML = '';
    window.TasklyAuth?.clearLastAuthError?.();
    if (gbtn) gbtn.disabled = true;
    try {
      await window.TasklyAuth.loginWithGoogle();
    } catch (err) {
      const msg = err?.message || 'تعذر تسجيل الدخول بجوجل.';
      const now = document.getElementById('authErr');
      if (now) now.innerHTML = `<div class="err" style="margin-bottom:14px;line-height:1.7">${esc(msg)}</div>`;
      else console.error('[Taskly auth] googleLogin:', msg);
    } finally {
      const btnNow = document.querySelector('[data-act="googleLogin"]');
      if (btnNow) btnNow.disabled = false;
    }
  },
  async logout() {
    await window.TasklyAuth.logout().catch(() => {});
    window.TasklyRTC.disconnect();
    S = null;
    ui.activeRoom = null;
    window.TasklyAudio.stopMusic();
    render();
  },
  openFocusRoom() {
    const t = openTasks()[0];
    if (t) { A.startTask(t.id); return; }
    A.launch(null, 'room', S.settings.focusMin, false);
  },
  startTask(id) {
    const t = S.tasks.find(x => x.id === id); if (!t || t.done || T.room) return;
    const est = clamp(Math.round(t.est) || 25, 5, 240);
    modal('ابدأ: ' + esc(t.title), `
      <div class="fg2"><label for="sMin">مدة التايمر (دقيقة)</label><input type="number" id="sMin" name="min" min="5" max="240" value="${est}"></div>
      <label class="pick-opt"><input type="radio" name="mode" value="timer" checked><div><b>تايمر عادي</b><span>تايمر على صفحة المذاكرة وتقدر تتنقل أو تشغل فيديو/PDF من تاب AI وتكسب كوينز.</span></div></label>
      <label class="pick-opt"><input type="radio" name="mode" value="room"><div><b>غرفة التركيز (+ موسيقى هادية)</b><span>غرفة افتراضية بموسيقى هادية والتايمر معلّق على الحيطة.</span></div></label>
      <label class="chk"><input type="checkbox" name="strict" id="sStrict"><span>قفل صارم داخل الغرفة: شاشة كاملة وبس ${MAX_EXITS} خروجات في اليوم</span></label>`,
    {
      submitLabel: 'يلا نبدأ',
      onSubmit: fd => {
        const min = clamp(Math.round(Number(fd.get('min'))) || est, 5, 240);
        const mode = fd.get('mode'), strict = mode === 'room' && !!fd.get('strict');
        setTimeout(() => A.launch(id, mode, min, strict), 0);
      }
    });
    const lay = document.getElementById('layer');
    const sync = () => { const r = lay.querySelector('input[name=mode]:checked'); const c = lay.querySelector('#sStrict'); if (c) { c.disabled = !r || r.value !== 'room'; if (c.disabled) c.checked = false; c.closest('.chk').style.opacity = c.disabled ? .45 : 1; } };
    lay.querySelectorAll('input[name=mode]').forEach(r => r.addEventListener('change', sync)); sync();
  },
  async launch(id, mode, min, strict) {
    const t = id ? S.tasks.find(x => x.id === id) : null;
    if (T.room) return;
    if (T.running) timerPause();
    T.back = route(); T.subjectId = t ? (t.subjectId || '') : ''; T.taskId = t ? t.id : ''; T.mode = 'focus';
    T.custom = min * 60; timerReset('focus');
    window.TasklyAudio.requestNotificationPermission();
    if (mode === 'timer') {
      if (location.hash !== '#focus') location.hash = '#focus'; else render();
      await timerStart(); render(); toast('التايمر شغال (2 كوين لكل دقيقة).');
      return;
    }
    T.room = true; T.lock = strict; T.lockState = 'run';
    if (strict) {
      await api('/api/lock', { method: 'POST', body: { active: true } }).then(r => { S = r.state; }).catch(() => {});
      goFs();
      window.addEventListener('beforeunload', guardUnload);
    }
    if (location.hash !== '#focus') location.hash = '#focus';
    render();
    document.getElementById('app').inert = true;
    renderLock(); await timerStart();
  },
  rmToggle() { if (!T.room || T.lock) return; T.running ? timerPause() : timerStart(); },
  async rmLeave() {
    if (!T.room || T.lock) return;
    if (T.running) timerPause();
    const res = await commitFinishSession(elapsedMin(), 'room');
    await endLock();
    toast(`اتسجل الوقت${res?.coinsEarned ? ` (+${res.coinsEarned} كوين)` : ''}`);
  },
  lkResume() { if (T.lockState !== 'away') return; T.lockState = 'run'; goFs(); timerStart(); renderLock(); },
  async lkEnd() {
    const res = await commitFinishSession(elapsedMin(), 'lock');
    await endLock();
    toast(`اتسجل الوقت${res?.coinsEarned ? ` (+${res.coinsEarned} كوين)` : ''}`);
  },
  lkClose() { endLock(); },
  lkExit() {
    const L = lockInfo(); if (L.used >= MAX_EXITS || T.lockState !== 'run') return;
    confirmBox(`هتوقف التايمر وتخرج من وضع التركيز. ده هيستهلك محاولة (باقي ${MAX_EXITS - L.used} من ${MAX_EXITS})، والوقت اللي ذاكرته هيتسجل.`, async () => {
      if (T.lockState !== 'run') return;
      timerPause();
      await api('/api/lock', { method: 'POST', body: { used: lockInfo().used + 1, active: false } }).then(r => { S = r.state; }).catch(() => {});
      await commitFinishSession(elapsedMin(), 'lock');
      await endLock();
      toast('خرجت من وضع التركيز واتسجل وقتك');
    }, 'اخرج');
  },
  async lkDoneTask() {
    if (T.lockState === 'run') { timerPause(); await commitFinishSession(elapsedMin(), T.lock ? 'lock' : 'room'); }
    if (T.taskId) {
      const t = S.tasks.find(x => x.id === T.taskId);
      if (t && !t.done) await api(`/api/tasks/${t.id}/toggle`, { method: 'POST' }).then(r => { S = r.state; }).catch(() => {});
    }
    await endLock();
    toast('أحسنت! المهمة اتنجزت');
  },
  musicToggle() {
    const on = window.TasklyAudio.toggleMusic(S.settings.musicTrack, S.settings.musicVolume);
    const btn = document.getElementById('musicToggleBtn');
    if (btn) btn.innerHTML = `${icon('music')}${on ? 'إيقاف الموسيقى' : 'تشغيل موسيقى هادية'}`;
  },
  newTask: () => taskForm(),
  editTask: id => taskForm(S.tasks.find(t => t.id === id)),
  async toggleTask(id) {
    const res = await api(`/api/tasks/${id}/toggle`, { method: 'POST' });
    S = res.state; render();
    toast(res.coinsEarned ? `أحسنت! كسبت +${res.coinsEarned} كوين` : 'تم تحديث المهمة');
  },
  async delTask(id) {
    const res = await api(`/api/tasks/${id}`, { method: 'DELETE' });
    S = res.state; render(); toast('اتمسحت المهمة');
  },
  taskF(id) { ui.taskF = id; render(); },
  newSubject: () => subjectForm(),
  editSubject: id => subjectForm(subj(id)),
  delSubject(id) {
    const s = subj(id); if (!s) return;
    confirmBox(`هتمسح "${esc(s.name)}" ومهامها وامتحاناتها.`, async () => {
      const res = await api(`/api/subjects/${id}`, { method: 'DELETE' });
      S = res.state; if (ui.taskS === id) ui.taskS = ''; render();
    }, 'امسح المادة');
  },
  newExam: () => examForm(),
  editExam: id => examForm(S.exams.find(e => e.id === id)),
  delExam(id) {
    const e = S.exams.find(x => x.id === id);
    confirmBox(`مسح "${esc(e.title)}"؟`, async () => { const res = await api(`/api/exams/${id}`, { method: 'DELETE' }); S = res.state; render(); }, 'امسح');
  },
  async toggleTopic(id, el) {
    const res = await api(`/api/exams/${id}/topics/${el.dataset.i}/toggle`, { method: 'POST' });
    S = res.state; render();
  },
  newEvent: id => eventForm(null, id && /^\d{4}-/.test(id) ? id : undefined),
  editEvent: id => eventForm(S.events.find(e => e.id === id)),
  async delEvent(id) {
    const res = await api(`/api/events/${id}`, { method: 'DELETE' });
    S = res.state; render(); toast('اتمسح الحدث');
  },
  calPrev() { const [y, m] = ui.calMonth.split('-').map(Number); const d = new Date(y, m - 2, 1); ui.calMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; render(); },
  calNext() { const [y, m] = ui.calMonth.split('-').map(Number); const d = new Date(y, m, 1); ui.calMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; render(); },
  calToday() { ui.calMonth = today().slice(0, 7); ui.calSel = today(); render(); },
  calSel(id) { ui.calSel = id; if (id.slice(0, 7) !== ui.calMonth) ui.calMonth = id.slice(0, 7); render(); },
  async toggleGoal(id) { const res = await api(`/api/goals/${id}/toggle`, { method: 'POST' }); S = res.state; render(); },
  async delGoal(id) { const res = await api(`/api/goals/${id}`, { method: 'DELETE' }); S = res.state; render(); },
  async dailyInc() { const res = await api('/api/user/settings', { method: 'POST', body: { dailyHours: Math.min(16, S.settings.dailyHours + 0.5) } }); S = res.state; render(); },
  async dailyDec() { const res = await api('/api/user/settings', { method: 'POST', body: { dailyHours: Math.max(0.5, S.settings.dailyHours - 0.5) } }); S = res.state; render(); },
  tmToggle() {
    window.TasklyAudio.requestNotificationPermission();
    T.running ? timerPause() : timerStart();
    if (route() === 'ai') render();
  },
  tmReset() { timerPause(); timerReset(); render(); },
  tmMode(id) { timerPause(); timerReset(id); render(); },
  tmSkip() { timerPause(); timerReset('focus'); render(); },
  async tmFinish() {
    const el = Math.round((T.total - T.remaining) / 60);
    if (T.running) timerPause();
    const res = await commitFinishSession(el, 'timer');
    if (el >= 1) toast(`اتسجل ${el} دقيقة مذاكرة${res?.coinsEarned ? ` (+${res.coinsEarned} كوين)` : ''}`);
    else toast('الجلسة أقل من دقيقة، ما اتسجلتش');
    T.custom = null; timerReset('focus'); render();
  },
  logManual: manualForm,
  async delSession(id) { const res = await api(`/api/sessions/${id}`, { method: 'DELETE' }); S = res.state; render(); },
  async reqNotif() {
    const perm = await window.TasklyAudio.requestNotificationPermission();
    toast(perm === 'granted' ? 'اتفعّلت إشعارات المتصفح' : 'المتصفح رفض الإذن أو غير مدعوم');
  },
  testAlert() {
    window.TasklyAudio.triggerAlert({ title: 'Taskly · تجربة التنبيه', body: 'كده هيوصلك التنبيه لما التايمر يخلص.', soundEnabled: true, notifEnabled: true, vibrateEnabled: true });
    toast('تم تشغيل تنبيه تجريبي');
  },
  statRange(id) { ui.statRange = Number(id); render(); },
  async setTheme(id) {
    const t = applyTheme(id);
    paintThemePicker();
    const name = THEMES.find(x => x.id === t)?.name || '';
    toast(`اتغير مظهر التطبيق: ${name}`);
    await saveTheme(t);
  },
  async setDensity(id) { const res = await api('/api/user/settings', { method: 'POST', body: { density: id } }); S = res.state; render(); },
  async toggleTheme() {
    const current = normalizeTheme(document.documentElement.getAttribute('data-theme') || (S && S.settings.theme));
    const next = THEMES[(THEME_IDS.indexOf(current) + 1) % THEMES.length];
    await A.setTheme(next.id);
  },
  clearDemo() { confirmBox('هتتمسح البيانات التجريبية وتبدأ بحساب نظيف.', async () => { const res = await api('/api/user/demo', { method: 'POST', body: { action: 'clear' } }); S = res.state; render(); toast('ابدأ بإضافة موادك'); }, 'امسحها'); },
  loadDemo() { confirmBox('ده هيستبدل بياناتك الحالية ببيانات تجريبية.', async () => { const res = await api('/api/user/demo', { method: 'POST', body: { action: 'load' } }); S = res.state; render(); }, 'حمّل'); },
  resetAll() { confirmBox('هتتمسح مهامك وموادك نهائيًا.', async () => { const res = await api('/api/user/demo', { method: 'POST', body: { action: 'reset' } }); S = res.state; render(); }, 'امسح'); },
  exportData() { modal('نسخة احتياطية', `<textarea class="code" id="exp" readonly>${esc(JSON.stringify(S))}</textarea>`, { submitLabel: 'تم', cancel: false }); },
  importData() {
    modal('استرجاع نسخة', `<textarea class="code" name="json" placeholder="الصق JSON هنا"></textarea>`, {
      submitLabel: 'استرجع',
      onSubmit: async fd => {
        const data = JSON.parse(fd.get('json'));
        const res = await api('/api/user/import', { method: 'POST', body: { data } });
        S = res.state; render(); toast('اتسترجعت البيانات على السيرفر');
      }
    });
  },

  // ---- Store & Game ----
  async buyItem(itemId) {
    try {
      const res = await api('/api/store/buy', { method: 'POST', body: { itemId } });
      S = res.state;
      render();
      toast(`تم الشراء: ${res.bought.name}`);
    } catch (err) { toast(err.message); }
  },
  async equipItem(itemId) {
    try {
      const res = await api('/api/store/equip', { method: 'POST', body: { itemId } });
      S = res.state; render(); toast('تم تحديث المظهر');
    } catch (err) { toast(err.message); }
  },
  async activateTicket(ticketId) {
    try {
      const res = await api('/api/game/activate', { method: 'POST', body: { ticketId } });
      S = res.state;
      ui.gameStatus = await api('/api/game/status');
      render();
      toast('اتفتحت اللعبة — بالتوفيق!');
    } catch (err) { toast(err.message); }
  },

  // ---- Friends ----
  async respondFriend(requestId, el) {
    await api('/api/friends/respond', { method: 'POST', body: { requestId, action: el.dataset.val } });
    ui.friendsData = await api('/api/friends');
    render();
  },
  async removeFriend(id) {
    await api(`/api/friends/${id}`, { method: 'DELETE' });
    ui.friendsData = await api('/api/friends');
    render();
  },

  // ---- Virtual Rooms ----
  newRoom() {
    modal('إنشاء روم افتراضية (حتى 5 أشخاص)', `
      <div class="fg2"><label for="rTitle">عنوان الروم</label><input type="text" id="rTitle" name="title" placeholder="مثال: مراجعة فيزياء قبل الميدتيرم" required></div>
      <div class="fg2"><label for="rSubj">المادة</label><input type="text" id="rSubj" name="subjectName" placeholder="اختياري"></div>`,
    {
      submitLabel: 'افتح الروم',
      onSubmit: async fd => {
        const res = await api('/api/rooms', { method: 'POST', body: { title: fd.get('title'), subjectName: fd.get('subjectName') } });
        await window.TasklyRTC.joinRoom({ id: res.room.id, code: res.room.code, asTeacher: true });
      }
    });
  },
  async joinRoom(id) {
    await window.TasklyRTC.joinRoom({ id, asTeacher: false });
  },
  leaveRoom() { window.TasklyRTC.leaveRoom(); ui.activeRoom = null; onRouteEnter(); },
  endRoom() {
    confirmBox('هتُنهي الروم وتوزع كوينز المكافأة على أكتر المشاركين تفاعلًا.', () => {
      window.TasklyRTC.send({ type: 'room-end' });
    }, 'إنهاء الروم');
  },
  copyRoomCode(code) {
    navigator.clipboard?.writeText(code).then(() => toast(`اتنسخ كود الروم: ${code}`), () => toast(`الكود: ${code}`));
  },
  async toggleMic() {
    const nowMuted = await window.TasklyRTC.setMuted(!window.TasklyRTC.isMuted());
    if (ui.activeRoom) {
      const me = ui.activeRoom.participants.find(p => p.userId === S.user.id);
      if (me) me.muted = nowMuted;
      render();
    }
  },
  toggleHand() {
    if (!ui.activeRoom) return;
    const me = ui.activeRoom.participants.find(p => p.userId === S.user.id);
    const next = !(me && me.handRaised);
    window.TasklyRTC.send({ type: 'voice-state', handRaised: next });
  },
  teacherMute(targetUserId, el) {
    window.TasklyRTC.send({ type: 'teacher-action', targetUserId, action: el.dataset.val });
  },
  teacherKick(targetUserId) {
    window.TasklyRTC.send({ type: 'teacher-action', targetUserId, action: 'kick' });
  },
  openQuizModal() {
    modal('إطلاق كويز أونلاين في الروم', `
      <div class="fg2"><label for="qTitle">عنوان الكويز</label><input type="text" id="qTitle" name="title" value="كويز سريع"></div>
      <div class="fg2"><label for="qTopic">أو اكتب موضوع ويولّده AI تلقائيًا</label><div style="display:flex;gap:8px"><input type="text" id="qTopic" placeholder="مثال: قوانين نيوتن"><button type="button" class="btn sm" id="genQuizBtn">توليد بالـAI</button></div></div>
      <div class="fg2"><label for="qRaw">الأسئلة (صيغة JSON)</label><textarea id="qRaw" name="raw" class="code">[{"q":"ما ناتج مشتقة x^2؟","options":["2x","x","x^2","2"],"correct":0},{"q":"وحدة قياس القوة في النظام الدولي؟","options":["نيوتن","جول","واط","فولت"],"correct":0}]</textarea></div>`,
    {
      submitLabel: 'إطلاق الكويز للكل',
      onSubmit: fd => {
        const questions = JSON.parse(fd.get('raw'));
        window.TasklyRTC.send({ type: 'quiz-start', title: fd.get('title'), questions });
      }
    });
    const btn = document.getElementById('genQuizBtn');
    if (btn) btn.onclick = async () => {
      const topic = document.getElementById('qTopic').value.trim();
      if (!topic) return toast('اكتب موضوع الكويز الأول');
      btn.disabled = true; btn.textContent = 'جاري التوليد...';
      try {
        const res = await api('/api/ai/quiz', { method: 'POST', body: { topic, count: 4 } });
        document.getElementById('qRaw').value = JSON.stringify(res.questions, null, 2);
        document.getElementById('qTitle').value = `كويز: ${topic}`;
      } catch (e) { toast(e.message); }
      btn.disabled = false; btn.textContent = 'توليد بالـAI';
    };
  },
  endQuiz() { window.TasklyRTC.send({ type: 'quiz-end' }); },
  answerQuiz(_id, el) {
    window.TasklyRTC.send({
      type: 'quiz-answer',
      quizId: el.dataset.quiz,
      qIndex: Number(el.dataset.qi),
      choice: Number(el.dataset.oi),
      elapsedMs: 5000
    });
  },

  // ---- AI Tab ----
  aiTab(id) { ui.aiTab = id; render(); },
  toggleAiConsent() { ui.aiRememberConsent = !ui.aiRememberConsent; },
  roomTimer(action) { window.TasklyRTC.send({ type: 'room-timer', action, minutes: 25 }); },
  async applyAiTasks() {
    if (!ui.aiTasksPreview?.tasks?.length) return;
    const res = await api('/api/ai/tasks/apply', { method: 'POST', body: { tasks: ui.aiTasksPreview.tasks } });
    S = res.state;
    ui.aiTasksPreview = null;
    toast(`اتضافت ${res.added} مهام لجدولك!`);
    render();
  },
  async applyAiSchedule() {
    if (!ui.aiScheduleResult?.schedule?.length) return;
    const res = await api('/api/ai/schedule/apply', { method: 'POST', body: { schedule: ui.aiScheduleResult.schedule } });
    S = res.state;
    toast(`اتضافت ${res.added} حصص مذاكرة لتقويمك!`);
    render();
  },
  async testVoiceToken(provider) {
    try {
      const res = await api('/api/ai/voice/token', { method: 'POST', body: { provider } });
      ui.aiVoiceStatus = `تم إصدار Ephemeral Session Token بنجاح من ${res.provider} جاهز لربط WebRTC Audio.`;
    } catch (err) {
      ui.aiVoiceStatus = `${err.message}`;
    }
    render();
  },
  playVideo(videoId) {
    ui.activeVideoId = videoId;
    T.ytPlaying = false;
    render();
  },
  confirmAttention() {
    T.attentionRequired = false;
    T.lastAttentionAt = Date.now();
    T.lastReadActivityAt = Date.now();
    T.ytLastAdvanceAt = Date.now();
    updateAttentionUI();
    toast('تمام! مستمر في احتساب كوينز التركيز.');
  }
};

/* ============ أحداث عامة ============ */
document.addEventListener('click', e => {
  const ov = e.target.closest('[data-overlay]'); if (ov && e.target === ov) { closeModal(); return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const f = A[el.dataset.act]; if (f) f(el.dataset.id, el, e);
});

let pendingRegData = null;

document.addEventListener('submit', async e => {
  const f = e.target;
  if (f.dataset.form === 'authForm') {
    e.preventDefault();
    const fd = new FormData(f);
    const email = String(fd.get('email') || '').trim();
    const password = String(fd.get('password') || '');
    const errBox = document.getElementById('authErr');
    if (errBox) errBox.innerHTML = '';

    try {
      if (ui.authMode === 'reset') {
        await window.TasklyAuth.resetPassword(email);
        if (errBox) errBox.innerHTML = `<div class="demo-banner" style="margin-bottom:12px"><span>اتبعت رابط إعادة تعيين كلمة المرور إلى ${esc(email)}.</span></div>`;
        return;
      }
      if (ui.authMode === 'register') {
        pendingRegData = {
          displayName: String(fd.get('displayName') || '').trim(),
          major: String(fd.get('major') || '').trim(),
          uni: String(fd.get('uni') || '').trim(),
          withDemo: !!fd.get('withDemo')
        };
        await window.TasklyAuth.registerWithEmail({ email, password, displayName: pendingRegData.displayName });
      } else {
        await window.TasklyAuth.loginWithEmail(email, password);
      }
    } catch (err) {
      pendingRegData = null;
      if (errBox) errBox.innerHTML = `<div class="err">${esc(err.message)}</div>`;
    }
  } else if (f.dataset.form === 'goalAdd') {
    e.preventDefault();
    const text = (new FormData(f).get('text') || '').trim(); if (!text) return;
    const res = await api('/api/goals', { method: 'POST', body: { text, date: today() } });
    S = res.state; render();
    const inp = document.querySelector('[data-form="goalAdd"] input'); if (inp) inp.focus();
  } else if (f.dataset.form === 'addFriend') {
    e.preventDefault();
    const username = (new FormData(f).get('username') || '').trim(); if (!username) return;
    try {
      const res = await api('/api/friends/request', { method: 'POST', body: { username } });
      toast(res.message);
      ui.friendsData = await api('/api/friends');
      render();
    } catch (err) { toast(err.message); }
  } else if (f.dataset.form === 'joinRoomCode') {
    e.preventDefault();
    const code = (new FormData(f).get('code') || '').trim().toUpperCase();
    if (!code) return;
    await window.TasklyRTC.joinRoom({ code, asTeacher: false });
  } else if (f.dataset.form === 'roomChatForm') {
    e.preventDefault();
    const inp = f.querySelector('input[name="text"]');
    const text = (inp.value || '').trim(); if (!text) return;
    window.TasklyRTC.send({ type: 'room-chat', text });
    inp.value = '';
  } else if (f.dataset.form === 'aiChatForm') {
    e.preventDefault();
    const inp = f.querySelector('input[name="message"]');
    const message = (inp.value || '').trim(); if (!message) return;
    inp.value = '';
    ui.aiChatMessages.push({ role: 'user', content: message });
    render();
    try {
      const res = await api('/api/ai/chat', {
        method: 'POST',
        body: { message, provider: ui.aiProvider, rememberConsent: ui.aiRememberConsent }
      });
      ui.aiChatMessages.push({ role: 'assistant', content: res.text, provider: res.provider });
      render();
    } catch (err) { toast(err.message); }
  } else if (f.dataset.form === 'aiGenTasks') {
    e.preventDefault();
    const prompt = (new FormData(f).get('prompt') || '').trim(); if (!prompt) return;
    const btn = document.getElementById('aiGenBtn'); if (btn) { btn.disabled = true; btn.textContent = 'بيفكر...'; }
    try {
      ui.aiTasksPreview = await api('/api/ai/tasks', { method: 'POST', body: { prompt, provider: ui.aiProvider } });
      ui.aiStatus = await api('/api/ai/status').catch(() => ui.aiStatus);
      render();
    } catch (err) { toast(err.message); if (btn) { btn.disabled = false; btn.textContent = 'اقترح المهام'; } }
  } else if (f.dataset.form === 'aiSearchVid') {
    e.preventDefault();
    const q = (new FormData(f).get('query') || '').trim(); if (!q) return;
    const ytMatch = q.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/);
    if (ytMatch) {
      ui.activeVideoId = ytMatch[1];
      render();
      return;
    }
    toast('بيدور على فيديوهات الشرح عبر YouTube API...');
    try {
      const res = await api('/api/ai/videos', { method: 'POST', body: { query: q } });
      ui.aiVideos = res.videos || [];
      ui.aiVideoMsg = res.message || '';
      ui.aiVideoQueryUsed = res.formulatedQuery || '';
      if (ui.aiVideos.length) ui.activeVideoId = ui.aiVideos[0].videoId;
      render();
    } catch (err) { toast(err.message); }
  } else if (f.dataset.form === 'aiPdfForm') {
    e.preventDefault();
    const submitter = e.submitter;
    const mode = submitter?.dataset?.mode || 'summary';
    const fileInput = f.querySelector('input[type="file"]');
    const textVal = f.querySelector('textarea[name="text"]').value.trim();
    const file = fileInput?.files?.[0];
    let fileBase64 = '', fileName = 'نص دراسي';
    if (file) {
      fileName = file.name;
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      fileBase64 = btoa(bin);
    }
    if (!fileBase64 && !textVal) return toast('ارفع ملف PDF أو الصق النص الأول');
    toast('بيحلل ويلخص الملف...');
    try {
      const res = await api('/api/ai/pdf', { method: 'POST', body: { fileBase64, fileName, text: textVal, mode, provider: ui.aiProvider } });
      ui.aiPdfResult = res;
      ui.aiPdfText = res.extractedText || textVal;
      ui.aiPdfName = fileName;
      T.lastReadActivityAt = Date.now();
      render();
    } catch (err) { toast(err.message); }
  } else if (f.dataset.form === 'aiPdfAsk') {
    e.preventDefault();
    const q = (new FormData(f).get('question') || '').trim();
    if (!q || !ui.aiPdfText) return;
    toast('بيجاوب على سؤالك...');
    try {
      const res = await api('/api/ai/pdf', { method: 'POST', body: { text: ui.aiPdfText, question: q, provider: ui.aiProvider } });
      ui.aiPdfResult = res;
      render();
    } catch (err) { toast(err.message); }
  } else if (f.dataset.form === 'aiScheduleForm') {
    e.preventDefault();
    const fd = new FormData(f);
    const btn = document.getElementById('aiSchedBtn'); if (btn) { btn.disabled = true; btn.textContent = 'بيحسب أفضل جدول...'; }
    try {
      ui.aiScheduleResult = await api('/api/ai/schedule', {
        method: 'POST',
        body: {
          dailyHours: Number(fd.get('dailyHours')) || 3,
          daysCount: Number(fd.get('daysCount')) || 7,
          preferredStartHour: Number(fd.get('preferredStartHour')) || 16
        }
      });
      ui.aiStatus = await api('/api/ai/status').catch(() => ui.aiStatus);
      render();
    } catch (err) { toast(err.message); if (btn) { btn.disabled = false; btn.textContent = 'توليد جدول ذكي وحفظه'; } }
  }
});

document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.ui === 'taskQ') { ui.taskQ = el.value; const l = document.getElementById('taskList'); if (l) l.innerHTML = taskListHTML(); }
});

document.addEventListener('change', async e => {
  const el = e.target;
  if (el.id === 'pfpUploadInput' && el.files?.[0]) {
    const fd = new FormData();
    fd.append('avatar', el.files[0]);
    try {
      const res = await api('/api/user/avatar', { method: 'POST', body: fd });
      S = res.state;
      await window.TasklyAuth.updateFirebaseProfile({ photoURL: res.photoURL }).catch(() => {});
      render();
      toast('اترفعت الصورة الشخصية بنجاح!');
    } catch (err) { toast(err.message); }
    return;
  }
  if (el.dataset.ui && el.dataset.ui !== 'taskQ') { ui[el.dataset.ui] = el.value; const l = document.getElementById('taskList'); if (l) l.innerHTML = taskListHTML(); }
  if (el.dataset.tm) { T[el.dataset.tm] = el.value; if (el.dataset.tm === 'subjectId') { T.taskId = ''; render(); } }
  if (el.dataset.prof) {
    try {
      const res = await api('/api/user/profile', { method: 'POST', body: { [el.dataset.prof]: el.value } });
      S = res.state;
      if (el.dataset.prof === 'name' || el.dataset.prof === 'photoURL') {
        await window.TasklyAuth.updateFirebaseProfile({
          ...(el.dataset.prof === 'name' ? { displayName: el.value } : {}),
          ...(el.dataset.prof === 'photoURL' ? { photoURL: el.value } : {})
        }).catch(() => {});
      }
      renderSide(); toast('اتحدّث الملف');
    } catch (err) { toast(err.message); }
  }
  if (el.dataset.set) {
    let v = el.value; if ('num' in el.dataset) v = Number(v);
    const res = await api('/api/user/settings', { method: 'POST', body: { [el.dataset.set]: v } });
    S = res.state;
    if ((el.dataset.set === 'focusMin' || el.dataset.set === 'breakMin') && !T.running) timerReset();
    renderSide(); toast('اتحفظت الإعدادات');
  }
  if (el.dataset.setChk) {
    const res = await api('/api/user/settings', { method: 'POST', body: { [el.dataset.setChk]: el.checked } });
    S = res.state; toast('اتحفظت الإعدادات');
  }
});

document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.querySelector('.overlay')) closeModal(); });

/* ============ التشغيل الأولي عبر Firebase Auth ============ */
async function syncSessionFromServer() {
  if (pendingRegData) {
    const reg = pendingRegData;
    pendingRegData = null;
    if (reg.major || reg.uni || reg.displayName) {
      await api('/api/user/profile', { method: 'POST', body: { name: reg.displayName, major: reg.major, uni: reg.uni } }).catch(() => {});
    }
    if (reg.withDemo) {
      await api('/api/user/demo', { method: 'POST', body: { action: 'load' } }).catch(() => {});
    }
  }

  const res = await api('/api/me');
  S = res.state;
  // The saved theme lives with the user's settings: apply it before the first render.
  const serverTheme = String(S.settings?.theme || '');
  if (THEME_IDS.includes(serverTheme)) {
    applyTheme(serverTheme);
    try { localStorage.setItem(THEME_KEY, serverTheme); } catch (_) { /* private mode */ }
  } else {
    applyTheme(storedTheme());
  }
  timerReset('focus');

  // Reconnect/restore active timer safely after page reload
  if (S.activeTimer && S.activeTimer.active) {
    const elapsedSec = Math.floor((Date.now() - S.activeTimer.startedAt) / 1000);
    const targetSec = (S.activeTimer.targetMinutes || 25) * 60;
    if (elapsedSec < targetSec) {
      T.serverTimerId = S.activeTimer.id;
      T.subjectId = S.activeTimer.subjectId || '';
      T.taskId = S.activeTimer.taskId || '';
      T.total = targetSec;
      T.remaining = Math.max(1, targetSec - elapsedSec);
      T.endAt = Date.now() + T.remaining * 1000;
      T.running = true;
      clearInterval(T.iv); T.iv = setInterval(tick, 250);
      clearInterval(T.hbIv); T.hbIv = setInterval(sendTimerHeartbeat, 20000);
      setTimeout(() => toast('تم استئناف جلسة التركيز الجارية بعد إعادة التحميل.'), 350);
    } else {
      await api('/api/focus/finish', { method: 'POST', body: { timerId: S.activeTimer.id, minutes: S.activeTimer.targetMinutes } })
        .then(r => { if (r.state) S = r.state; })
        .catch(() => {});
    }
  }

  await window.TasklyRTC.connect();
  if (S.lock && S.lock.active) {
    await api('/api/lock', { method: 'POST', body: { active: false, used: Math.min(MAX_EXITS, S.lock.used + 1) } }).then(r => { S = r.state; });
    setTimeout(() => toast('الصفحة اتقفلت وقت وضع التركيز، فاتسجلت محاولة خروج.'), 400);
  }
  await onRouteEnter();
}

async function waitForAuthModule(timeoutMs = 8000) {
  if (window.TasklyAuth) return window.TasklyAuth;
  if (window.__TASKLY_AUTH_ERR__) throw new Error(window.__TASKLY_AUTH_ERR__);
  if (window.__TASKLY_AUTH_READY__) {
    return Promise.race([
      window.__TASKLY_AUTH_READY__,
      new Promise((_, reject) => setTimeout(() => reject(new Error('انتهت مهلة تحميل وحدة المصادقة firebase-auth.js.')), timeoutMs))
    ]);
  }
  throw new Error('لم يتم العثور على مهيئ المصادقة firebase-config.js.');
}

function renderBootFatal(message) {
  const root = document.getElementById('root');
  if (!root) return;
  root.innerHTML = `<div class="auth-wrap"><div class="auth-card">
    <div class="auth-head"><i>!</i><div><h1 style="font-size:20px">Taskly</h1><p class="tiny">حدث خطأ أثناء تشغيل التطبيق</p></div></div>
    <div class="err" style="line-height:1.7">${esc(message)}</div>
    <button class="btn primary" style="width:100%;margin-top:12px" onclick="location.reload()">إعادة المحاولة</button>
  </div></div>`;
}

window.render = render;
// One small line under the chat card, only when the last request failed.
window.TasklyAgentStatus = {
  setError(text) {
    const next = String(text || '').trim().slice(0, 200);
    if (!next) return;
    ui.agentError = next;
    if (S && route() === 'ai') render();
  },
  clear() {
    if (!ui.agentError) return;
    ui.agentError = '';
    if (S && route() === 'ai') render();
  }
};

// The server already sends a specific Arabic reason (bad credentials, Firestore,
// clock, network). Only a request that never reached the server needs new text.
function sessionErrorText(err) {
  const message = String(err?.message || '').trim();
  if (err?.status) return message || `فشل الطلب (HTTP ${err.status}).`;
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(message) || !message) {
    return 'مش قادر أوصل للسيرفر. اتأكد إن السيرفر شغال (npm start) وإن النت واصل، وبعدين اضغط «إعادة المحاولة».';
  }
  return message;
}

let startingSession = false;

// One place that turns a Firebase user into the app. Called once at boot and
// again only after a real sign-in event.
async function startUserSession() {
  if (S || startingSession) return;
  startingSession = true;
  try {
    await syncSessionFromServer();
  } catch (err) {
    console.error('[Taskly boot] session sync failed:', err?.status || '', err?.message || err);
    if (!window.TasklyAuth?.getCurrentUser?.()) {
      S = null;
      renderAuth();
    } else {
      // Still signed in with Firebase. A server-side token or data problem must
      // not sign the person out; show the reason with a retry instead.
      renderBootFatal(`أنت مسجل دخول، بس السيرفر مش راضي يجهز بياناتك.\n${sessionErrorText(err)}`);
    }
  } finally {
    startingSession = false;
  }
}

(async function boot() {
  if (!location.hash) history.replaceState(null, '', '#home');
  try {
    const authClient = await waitForAuthModule();
    // The login form must not appear before the Google round-trip is read.
    ui.authBusy = true;
    renderAuth();
    console.info('[Taskly boot] resolving sign-in state (redirect result is read once)...');
    await authClient.init();
    ui.authBusy = false;
    authClient.onAuthChanged(async user => {
      if (ui.authBusy) return;          // redirect result still resolving
      if (!user) {
        if (S) {
          S = null;
          ui.agentError = '';
          window.TasklyRTC.disconnect();
          renderAuth();
        }
        return;
      }
      if (S || startingSession) return; // already showing this user: no re-render
      await startUserSession();
    });
    const current = authClient.getCurrentUser();
    console.info('[Taskly boot] initial user:', current?.uid || '(none)');
    if (current) await startUserSession();
    else renderAuth();
  } catch (err) {
    console.error('[Taskly boot]', err);
    ui.authBusy = false;
    renderBootFatal(err?.message || 'تعذر تشغيل نظام المصادقة.');
  }
})();
