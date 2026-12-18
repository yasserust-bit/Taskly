'use strict';

/**
 * server.js — Production Firebase-powered Taskly backend
 *
 * Replaces SQLite with Firebase Auth + Cloud Firestore + Firebase Storage via Admin SDK.
 * All coin calculations, task rewards, AI calls, YouTube API calls, and voice ephemeral
 * tokens run strictly server-side behind verified Firebase ID tokens.
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const helmet = require('helmet');

// Load .env if present (never exposed to browser).
// The desktop (Electron) shell sets TASKLY_ENV_FILE to a .env stored outside the app bundle.
(function loadEnv() {
  const envFiles = [];
  if (process.env.TASKLY_ENV_FILE) envFiles.push(process.env.TASKLY_ENV_FILE);
  envFiles.push(path.join(__dirname, '.env'));
  for (const envPath of envFiles) {
    if (!envPath || !fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq === -1) continue;
      const key = t.slice(0, eq).trim();
      let val = t.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
    break;
  }
})();

const { storage, credentialSelfCheck, credentialStatus } = require('./firebase-admin');
const store = require('./firestore');
const ai = require('./ai');
const { extractPdfText } = require('./pdf');
const { attachWebSocketServer, getOnlineUserIds, getActiveRoomMemberCount } = require('./ws-firebase');
const agent = require('./src/agent');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.TASKLY_HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Behind a reverse proxy (Embarko) set TRUST_PROXY=1 so rate limits key on the real client IP.
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

// Simple per-user sliding-window rate limiter for expensive AI/YouTube endpoints
const aiRateBucket = new Map();
function rateLimitAi(req, res, next) {
  const key = req.uid || req.ip;
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const maxReqs = 40;
  const hits = (aiRateBucket.get(key) || []).filter(ts => now - ts < windowMs);
  if (hits.length >= maxReqs) {
    return res.status(429).json({ error: 'تجاوزت الحد المؤقت لطلبات الذكاء الاصطناعي. انتظر بضع دقائق وحاول مجددًا.' });
  }
  hits.push(now);
  aiRateBucket.set(key, hits);
  next();
}

/* ── Security Middleware ────────────────────── */

// Helmet sets baseline security headers. CSP stays off because the SPA loads the
// Firebase Web SDK from gstatic and uses inline handlers; a strict CSP would need
// a full audit of public/index.html and public/app.js before it could be enabled.
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  // same-origin would sever the link to every cross-origin popup, so the Google
  // sign-in popup would look "closed" in the opener page. allow-popups keeps the
  // isolation and lets our own popups talk back to the page.
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  crossOriginResourcePolicy: { policy: 'same-site' }
}));

const NODE_ENV = process.env.NODE_ENV || 'development';
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(o => o.trim())
    .map(o => {
      try { return o ? new URL(o).origin : ''; } catch (_) { return ''; }
    })
    .filter(Boolean)
);

function isAllowedOrigin(origin, hostHeader) {
  if (!origin) return true; // same-origin fetches and non-browser clients send no Origin
  let parsed;
  try { parsed = new URL(origin); } catch (_) { return false; }
  if (hostHeader && parsed.host === hostHeader) return true; // same host, any port
  if (ALLOWED_ORIGINS.has(parsed.origin)) return true;
  if (NODE_ENV !== 'production' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) return true;
  return false;
}

const corsOptions = {
  credentials: true,
  maxAge: 600,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
};

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (!isAllowedOrigin(origin, req.headers.host)) {
    return res.status(403).json({ error: 'مصدر الطلب غير مسموح.' });
  }
  if (!origin) return next();
  return cors({ ...corsOptions, origin })(req, res, next);
});

// Global API rate limit (per client IP, sliding window, in-process).
// The AI endpoints keep their stricter per-user limiter on top of this.
const API_RATE_WINDOW_MS = 60 * 1000;
const API_RATE_MAX = Number(process.env.API_RATE_MAX) || 240;
const apiRateBuckets = new Map();

function globalRateLimit(req, res, next) {
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const hits = (apiRateBuckets.get(key) || []).filter(ts => now - ts < API_RATE_WINDOW_MS);
  if (hits.length >= API_RATE_MAX) {
    res.setHeader('Retry-After', String(Math.ceil(API_RATE_WINDOW_MS / 1000)));
    return res.status(429).json({ error: 'عدد الطلبات كبير. انتظر قليلاً وحاول مجددًا.' });
  }
  hits.push(now);
  apiRateBuckets.set(key, hits);
  if (apiRateBuckets.size > 5000) {
    for (const [k, v] of apiRateBuckets) {
      if (!v.length || now - v[v.length - 1] > API_RATE_WINDOW_MS) apiRateBuckets.delete(k);
    }
  }
  next();
}

/* ── Error Responses ────────────────────────── */
// Application-level messages (Arabic, user-facing) are safe to return to clients.
// Anything else (SDK internals, provider payloads, stack traces) is logged
// server-side and replaced with a generic message so implementation details
// never reach the browser.
const PUBLIC_ERROR_MESSAGES = new Set(['Not found', 'Unauthorized', 'Forbidden']);
const ARABIC_TEXT = /[\u0600-\u06FF]/;

function isPublicErrorMessage(message) {
  return ARABIC_TEXT.test(message) || PUBLIC_ERROR_MESSAGES.has(message);
}

function respondError(res, err, status = 500) {
  const message = String((err && err.message) || '');
  const isPublic = isPublicErrorMessage(message);
  if (!isPublic) console.error('[api-error]', (err && err.stack) || message || 'unknown error');
  return res.status(status).json({
    error: isPublic ? message : 'حدث خطأ غير متوقع. حاول مرة أخرى.'
  });
}

app.use('/api', globalRateLimit);
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '14mb' }));
app.use(express.static(PUBLIC_DIR, { maxAge: 0, etag: false }));

/* ── Firebase Auth Middleware ────────────────── */

// A rejected token is a 401. Anything else (bad credentials, a server clock far
// from real time, Firestore unreachable, quota, network) is a server problem and
// must say so, because signing in again does not fix it.
const TOKEN_REJECTION_CODES = new Set([
  'auth/invalid-id-token', 'auth/id-token-expired', 'auth/id-token-revoked',
  'auth/invalid-argument', 'auth/argument-error', 'auth/user-disabled',
  'auth/user-not-found', 'auth/invalid-credential'
]);

function isClockSkewError(err) {
  const text = `${err?.code || ''} ${err?.message || ''}`;
  // Service-account sign-in and ID-token checks describe the same clock problem
  // in different words. A token minted on real time looks "issued in the future"
  // to a slow server clock, so this must be tested before the 401 code list.
  return /not in a reasonable timeframe|short-lived token|invalid_grant|invalid jwt|clock|'iat' claim|iat.*future|not yet valid/i.test(text);
}

async function requireAuth(req, res, next) {
  // Only the Authorization header carries a credential for HTTP APIs. Query
  // parameters end up in proxy logs, browser history and Referer headers; the
  // WebSocket upgrade has its own `?token=` path (ws-firebase.js) and does not
  // reuse this middleware.
  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token) return res.status(401).json({ error: 'غير مسجل دخول' });

  let decoded;
  try {
    decoded = await store.verifyIdToken(token);
  } catch (err) {
    const code = String(err?.code || '');
    // Admin SDK is not initialized at all: a server configuration problem.
    if (/Firebase Auth غير مهيأ/.test(String(err?.message || ''))) {
      console.error('[auth] verifyIdToken failed: Firebase Admin is not configured');
      return res.status(503).json({ error: 'السيرفر مش مهيأ للتحقق من تسجيل الدخول (إعدادات Firebase ناقصة على السيرفر). المشكلة في السيرفر مش في حسابك.' });
    }
    if (isClockSkewError(err)) {
      console.error('[auth] token check failed because the server clock is off:', code || '(no code)', err?.message || err);
      return res.status(503).json({ error: 'ساعة السيرفر مش مظبوطة (فرقها عن الوقت الحقيقي كبير)، عشان كده مش قادر يتحقق من تسجيل الدخول. ظبّط الوقت في ويندوز ثم أعد تشغيل السيرفر — حسابك سليم.' });
    }
    if (TOKEN_REJECTION_CODES.has(code)) {
      console.warn('[auth] ID token rejected:', code, err?.message || '');
      return res.status(401).json({ error: 'جلسة الدخول غير صالحة أو منتهية. سجل الدخول مرة أخرى.' });
    }
    console.error('[auth] token verification failed (server side):', code || '(no code)', err?.message || err);
    return res.status(503).json({ error: 'السيرفر مش قادر يتحقق من جلسة الدخول دلوقتي (مشكلة في السيرفر). جرّب «إعادة المحاولة» بعد شوية، ولو كملت شوف سجل السيرفر.' });
  }

  try {
    req.user = await store.getOrCreateUser(decoded.uid, {
      email: decoded.email || '',
      displayName: decoded.name || '',
      photoURL: decoded.picture || ''
    });
  } catch (err) {
    console.error('[auth] user data load failed:', err?.code || '(no code)', err?.message || err);
    // The startup credential probe tells us whether the server's own Firebase
    // credential works. If it does not, the database call fails because of the
    // server (clock or key), not because of the user's session.
    const cred = credentialStatus();
    if (isClockSkewError(err) || (!cred.ok && cred.checked && isClockSkewError({ message: cred.error || '' }))) {
      return res.status(503).json({ error: 'ساعة السيرفر مش مظبوطة (فرقها عن الوقت الحقيقي كبير)، عشان كده مش قادر يقرأ بياناتك. ظبّط الوقت في ويندوز ثم أعد تشغيل السيرفر — حسابك سليم.' });
    }
    if (!cred.ok && cred.checked) {
      return res.status(503).json({ error: 'السيرفر مش قادر يوصل لـ Firebase ببيانات الخدمة بتاعته (المشكلة في إعدادات السيرفر مش في حسابك). شوف سجل السيرفر.' });
    }
    return res.status(503).json({ error: 'تم التحقق من حسابك، بس السيرفر مش قادر يقرأ بياناتك من قاعدة البيانات دلوقتي. جرّب «إعادة المحاولة» بعد شوية.' });
  }
  req.uid = decoded.uid;
  next();
}


/* ── Public Endpoints (Safe config & health only) ── */
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    ts: Date.now(),
    firebaseConfigured: Boolean(process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY),
    webConfigReady: Boolean(process.env.FIREBASE_WEB_API_KEY && process.env.FIREBASE_PROJECT_ID),
    // false here means the server cannot verify ID tokens, whatever the browser says.
    serverAuthReady: credentialStatus().ok
  });
});

app.get('/api/public-config', (req, res) => {
  const firebaseWeb = {
    apiKey: (process.env.FIREBASE_WEB_API_KEY || '').trim(),
    authDomain: (process.env.FIREBASE_AUTH_DOMAIN || (process.env.FIREBASE_PROJECT_ID ? `${process.env.FIREBASE_PROJECT_ID}.firebaseapp.com` : '')).trim(),
    projectId: (process.env.FIREBASE_PROJECT_ID || '').trim(),
    storageBucket: (process.env.FIREBASE_STORAGE_BUCKET || (process.env.FIREBASE_PROJECT_ID ? `${process.env.FIREBASE_PROJECT_ID}.appspot.com` : '')).trim(),
    messagingSenderId: (process.env.FIREBASE_MESSAGING_SENDER_ID || '').trim(),
    appId: (process.env.FIREBASE_APP_ID || '').trim()
  };
  const configured = Boolean(firebaseWeb.apiKey && firebaseWeb.projectId && firebaseWeb.appId);
  res.json({ configured, firebaseConfig: configured ? firebaseWeb : null });
});

// Desktop (Electron) Google sign-in: the desktop shell signs in with Google in the
// system browser (OAuth loopback + PKCE), gets a Google ID token, and posts it
// here. The token is verified against GOOGLE_OAUTH_CLIENT_ID, then mapped to a
// Firebase user (uid = Google account id, the same uid the Google provider uses)
// and exchanged for a Firebase custom token for the web SDK.
app.post('/api/auth/google/desktop', async (req, res) => {
  try {
    const clientId = (process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
    if (!clientId) {
      return res.status(503).json({ error: 'تسجيل الدخول بجوجل في تطبيق الديسكتوب محتاج GOOGLE_OAUTH_CLIENT_ID في ملف .env. اضبطه ثم أعد تشغيل Taskly.' });
    }
    const idToken = String(req.body?.idToken || '').trim();
    if (!idToken) return res.status(400).json({ error: 'رد جوجل ناقص. جرّب تسجيل الدخول تاني.' });

    const adminAuth = require('./firebase-admin').auth;
    if (!adminAuth) {
      return res.status(503).json({ error: 'Firebase Admin مش مهيأ على السيرفر، فمش قادر أكمّل تسجيل الدخول بجوجل.' });
    }

    let payload;
    try {
      const { OAuth2Client } = require('google-auth-library');
      const ticket = await new OAuth2Client(clientId).verifyIdToken({ idToken, audience: clientId });
      payload = ticket.getPayload();
    } catch (err) {
      console.warn('[auth] desktop google id_token rejected:', err?.message || err);
      return res.status(401).json({ error: 'تعذر التحقق من حساب جوجل. جرّب تسجيل الدخول تاني.' });
    }
    if (!payload?.sub || !payload.email || payload.email_verified !== true) {
      return res.status(401).json({ error: 'حساب جوجل ده مش فيه بريد موثّق.' });
    }

    let uid = String(payload.sub);
    try {
      await adminAuth.getUser(uid);
    } catch (err) {
      if (err?.code !== 'auth/user-not-found') throw err;
      try {
        await adminAuth.createUser({
          uid,
          email: payload.email,
          emailVerified: true,
          displayName: payload.name || '',
          photoURL: payload.picture || ''
        });
      } catch (err2) {
        if (err2?.code === 'auth/email-already-exists') {
          const existing = await adminAuth.getUserByEmail(payload.email);
          uid = existing.uid;
        } else {
          throw err2;
        }
      }
    }

    const customToken = await adminAuth.createCustomToken(uid);
    res.json({ customToken, uid });
  } catch (err) {
    respondError(res, err);
  }
});

app.get('/api/rtc/config', requireAuth, (req, res) => {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ];
  if (process.env.TURN_URL) {
    iceServers.push({
      urls: process.env.TURN_URL,
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_CREDENTIAL || ''
    });
  }
  res.json({ iceServers, turnConfigured: Boolean(process.env.TURN_URL) });
});

/* ── User Profile & State ────────────────────── */
app.get('/api/me', requireAuth, async (req, res) => {
  try {
    const state = await store.getFullUserState(req.uid);
    res.json({ state });
  } catch (err) {
    respondError(res, err);
  }
});

app.post('/api/user/profile', requireAuth, async (req, res) => {
  try {
    const b = req.body || {};
    const fields = {};
    if (b.name !== undefined) fields.displayName = b.name;
    if (b.displayName !== undefined) fields.displayName = b.displayName;
    if (b.username !== undefined) fields.username = b.username;
    if (b.major !== undefined) fields.major = b.major;
    if (b.uni !== undefined) fields.uni = b.uni;
    if (b.photoURL !== undefined) fields.photoURL = b.photoURL;
    await store.updateUserProfile(req.uid, fields);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) {
    respondError(res, err, 400);
  }
});

app.post('/api/user/avatar', requireAuth, upload.single('avatar'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'اختر صورة أولاً.' });
    if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(req.file.mimetype)) {
      return res.status(400).json({ error: 'صيغة الصورة غير مدعومة (PNG/JPG/WEBP فقط).' });
    }
    const bucketName = (process.env.FIREBASE_STORAGE_BUCKET || '').trim();
    if (!storage || !bucketName) {
      return res.status(503).json({ error: 'رفع الصور يتطلب تفعيل FIREBASE_STORAGE_BUCKET على السيرفر. يمكنك لصق رابط صورة خارجي في ملفك الشخصي مؤقتًا.' });
    }
    const bucket = storage.bucket(bucketName);
    const ext = req.file.mimetype.split('/')[1] || 'png';
    const filePath = `users/${req.uid}/avatar_${Date.now()}.${ext}`;
    const file = bucket.file(filePath);
    await file.save(req.file.buffer, { metadata: { contentType: req.file.mimetype }, public: true });
    const publicUrl = `https://storage.googleapis.com/${bucketName}/${filePath}`;
    await store.updateUserProfile(req.uid, { photoURL: publicUrl });
    res.json({ photoURL: publicUrl, state: await store.getFullUserState(req.uid) });
  } catch (err) {
    respondError(res, err);
  }
});

app.post('/api/user/settings', requireAuth, async (req, res) => {
  try {
    const b = req.body || {};
    const upd = {};
    // Six palettes plus the old values (mapped to الليل on the client).
    if (['night', 'ocean', 'dawn', 'forest', 'sun', 'coal', 'light', 'dark', 'auto'].includes(b.theme)) upd.theme = b.theme;
    if (['comfortable', 'compact'].includes(b.density)) upd.density = b.density;
    if (b.dailyHours !== undefined) upd.dailyHours = store.clamp(b.dailyHours || 3, 0.5, 16);
    if (b.focusMin !== undefined) upd.focusMin = store.clamp(Math.round(b.focusMin) || 25, 5, 120);
    if (b.breakMin !== undefined) upd.breakMin = store.clamp(Math.round(b.breakMin) || 5, 1, 60);
    if ([0, 1, 6].includes(Number(b.weekStart))) upd.weekStart = Number(b.weekStart);
    if (b.soundEnabled !== undefined) upd.soundEnabled = Boolean(b.soundEnabled);
    if (b.notifEnabled !== undefined) upd.notifEnabled = Boolean(b.notifEnabled);
    if (b.vibrateEnabled !== undefined) upd.vibrateEnabled = Boolean(b.vibrateEnabled);
    if (b.musicTrack) upd.musicTrack = String(b.musicTrack).slice(0, 20);
    if (b.musicVolume !== undefined) upd.musicVolume = store.clamp(b.musicVolume, 0, 1);
    await store.updateSettings(req.uid, upd);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) {
    respondError(res, err);
  }
});

app.post('/api/user/demo', requireAuth, async (req, res) => {
  try {
    const action = req.body?.action;
    if (action === 'load') await store.seedDemoData(req.uid);
    else await store.clearUserStudyData(req.uid);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) {
    respondError(res, err);
  }
});

app.post('/api/user/import', requireAuth, async (req, res) => {
  try {
    const data = req.body?.data;
    if (!data || !Array.isArray(data.subjects) || !Array.isArray(data.tasks)) {
      return res.status(400).json({ error: 'ملف النسخة الاحتياطية غير صالح.' });
    }
    await store.importUserData(req.uid, data);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) {
    respondError(res, err);
  }
});

/* ── Subjects ────────────────────────────────── */
app.post('/api/subjects', requireAuth, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'اكتب اسم المادة.' });
    const created = await store.createSubject(req.uid, req.body);
    res.status(201).json({ id: created.id, state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

app.put('/api/subjects/:id', requireAuth, async (req, res) => {
  try {
    if (!String(req.body?.name || '').trim()) return res.status(400).json({ error: 'اكتب اسم المادة.' });
    await store.updateSubject(req.uid, req.params.id, req.body);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err, err.message === 'Not found' ? 404 : 500); }
});

app.delete('/api/subjects/:id', requireAuth, async (req, res) => {
  try {
    await store.deleteSubject(req.uid, req.params.id);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err, err.message === 'Not found' ? 404 : 500); }
});

/* ── Tasks ───────────────────────────────────── */
app.post('/api/tasks', requireAuth, async (req, res) => {
  try {
    const title = String(req.body?.title || '').trim();
    if (!title) return res.status(400).json({ error: 'اكتب اسم المهمة.' });
    const created = await store.createTask(req.uid, req.body);
    res.status(201).json({ id: created.id, state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

app.post('/api/tasks/:id/toggle', requireAuth, async (req, res) => {
  try {
    const result = await store.toggleTask(req.uid, req.params.id);
    res.json({ coinsEarned: result.coinsEarned, state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err, 404); }
});

app.put('/api/tasks/:id', requireAuth, async (req, res) => {
  try {
    if (!String(req.body?.title || '').trim()) return res.status(400).json({ error: 'اكتب اسم المهمة.' });
    await store.updateTask(req.uid, req.params.id, req.body);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err, err.message === 'Not found' ? 404 : 500); }
});

app.delete('/api/tasks/:id', requireAuth, async (req, res) => {
  try {
    await store.deleteTask(req.uid, req.params.id);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err, err.message === 'Not found' ? 404 : 500); }
});

/* ── Exams ───────────────────────────────────── */
app.post('/api/exams', requireAuth, async (req, res) => {
  try {
    if (!String(req.body?.title || '').trim()) return res.status(400).json({ error: 'اكتب اسم الامتحان.' });
    const created = await store.createExam(req.uid, req.body);
    res.status(201).json({ id: created.id, state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

app.post('/api/exams/:id/topics/:idx/toggle', requireAuth, async (req, res) => {
  try {
    await store.toggleExamTopic(req.uid, req.params.id, Number(req.params.idx));
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err, 404); }
});

app.put('/api/exams/:id', requireAuth, async (req, res) => {
  try {
    if (!String(req.body?.title || '').trim()) return res.status(400).json({ error: 'اكتب اسم الامتحان.' });
    await store.updateExam(req.uid, req.params.id, req.body);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err, err.message === 'Not found' ? 404 : 500); }
});

app.delete('/api/exams/:id', requireAuth, async (req, res) => {
  try {
    await store.deleteExam(req.uid, req.params.id);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err, err.message === 'Not found' ? 404 : 500); }
});

/* ── Events ──────────────────────────────────── */
app.post('/api/events', requireAuth, async (req, res) => {
  try {
    if (!String(req.body?.title || '').trim()) return res.status(400).json({ error: 'اكتب اسم الحدث.' });
    const created = await store.createEvent(req.uid, req.body);
    res.status(201).json({ id: created.id, state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

app.put('/api/events/:id', requireAuth, async (req, res) => {
  try {
    if (!String(req.body?.title || '').trim()) return res.status(400).json({ error: 'اكتب اسم الحدث.' });
    await store.updateEvent(req.uid, req.params.id, req.body);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err, err.message === 'Not found' ? 404 : 500); }
});

app.delete('/api/events/:id', requireAuth, async (req, res) => {
  try {
    await store.deleteEvent(req.uid, req.params.id);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err, err.message === 'Not found' ? 404 : 500); }
});

/* ── Daily Goals ─────────────────────────────── */
app.post('/api/goals', requireAuth, async (req, res) => {
  try {
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ error: 'اكتب الهدف.' });
    const created = await store.createDailyGoal(req.uid, req.body?.date, text);
    res.status(201).json({ id: created.id, state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

app.post('/api/goals/:id/toggle', requireAuth, async (req, res) => {
  try {
    await store.toggleDailyGoal(req.uid, req.params.id);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

app.delete('/api/goals/:id', requireAuth, async (req, res) => {
  try {
    await store.deleteDailyGoal(req.uid, req.params.id);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

/* ── Focus Lock & Verified Timer Coins ───────── */
app.post('/api/lock', requireAuth, async (req, res) => {
  try {
    await store.updateFocusLock(req.uid, req.body || {});
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

app.post('/api/focus/start', requireAuth, async (req, res) => {
  try {
    const timer = await store.startActiveTimer(req.uid, req.body || {});
    res.status(201).json({ timerId: timer.id, startedAt: timer.startedAt });
  } catch (err) { respondError(res, err); }
});

app.post('/api/focus/heartbeat', requireAuth, async (req, res) => {
  try {
    const resHb = await store.heartbeatActiveTimer(req.uid, req.body || {});
    res.json(resHb);
  } catch (err) { respondError(res, err, 404); }
});

app.post('/api/focus/finish', requireAuth, async (req, res) => {
  try {
    const result = await store.finishActiveTimer(req.uid, req.body || {});
    res.json({ ...result, state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

app.post('/api/sessions/manual', requireAuth, async (req, res) => {
  try {
    await store.addManualSession(req.uid, req.body || {});
    res.status(201).json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

app.delete('/api/sessions/:id', requireAuth, async (req, res) => {
  try {
    await store.deleteSession(req.uid, req.params.id);
    res.json({ state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

/* ── Store (EMPTY until Unity game is added) ─── */
app.get('/api/store', requireAuth, async (req, res) => {
  try {
    const catalog = await store.getStoreItems();
    res.json({ catalog, empty: catalog.length === 0, state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

app.post('/api/store/buy', requireAuth, (req, res) => {
  res.status(503).json({ error: 'المتجر فارغ حاليًا — سيتم فتح الشراء عند إضافة المنتجات ولعبة Unity لاحقًا.' });
});

app.get('/api/game/status', requireAuth, (req, res) => {
  res.json({
    comingSoon: true,
    hasCustomUnity: fs.existsSync(path.join(PUBLIC_DIR, 'unity-game', 'Build')),
    activeTicket: null,
    unusedTickets: []
  });
});

/* ── Friends ─────────────────────────────────── */
app.get('/api/friends', requireAuth, async (req, res) => {
  try {
    res.json(await store.getFriendsSummary(req.uid, getOnlineUserIds()));
  } catch (err) { respondError(res, err); }
});

app.post('/api/friends/request', requireAuth, async (req, res) => {
  try {
    const r = await store.sendFriendRequestByUsername(req.uid, req.body?.username);
    res.status(r.autoAccepted ? 200 : 201).json(r);
  } catch (err) { respondError(res, err, 400); }
});

app.post('/api/friends/respond', requireAuth, async (req, res) => {
  try {
    await store.respondFriendRequest(req.uid, req.body?.requestId, req.body?.action);
    res.json({ ok: true });
  } catch (err) { respondError(res, err, 400); }
});

app.delete('/api/friends/:id', requireAuth, async (req, res) => {
  try {
    await store.removeFriend(req.uid, req.params.id);
    res.json({ ok: true });
  } catch (err) { respondError(res, err); }
});

/* ── Virtual Focus Rooms ─────────────────────── */
app.get('/api/rooms', requireAuth, async (req, res) => {
  try {
    res.json(await store.listRoomsForUser(req.uid, getActiveRoomMemberCount));
  } catch (err) { respondError(res, err); }
});

app.post('/api/rooms', requireAuth, async (req, res) => {
  try {
    const room = await store.createRoom(req.uid, req.body || {});
    res.status(201).json({ room });
  } catch (err) { respondError(res, err); }
});

/* ── AI Agent System ─────────────────────────── */
app.get('/api/ai/status', requireAuth, async (req, res) => {
  try {
    const cfg = ai.getAiConfig();
    const providers = ai.getAvailableProviders();
    const provider = providers[0] || 'builtin';
    const history = await store.getAiHistory(req.uid, null, 15);
    const schedules = await store.getSchedules(req.uid);
    const docs = await store.getUploadedDocuments(req.uid);
    res.json({
      provider,
      providers,
      youtubeApi: Boolean(cfg.youtubeKey),
      voiceProviders: { openaiRealtime: Boolean(cfg.openaiKey), geminiLive: Boolean(cfg.geminiKey) },
      history,
      schedules,
      docs
    });
  } catch (err) { respondError(res, err); }
});

app.post('/api/ai/chat', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const message = String(req.body?.message || '').trim();
    if (!message) return res.status(400).json({ error: 'اكتب رسالتك للمساعد.' });
    const preferredProvider = String(req.body?.provider || 'auto');
    const rememberConsent = req.body?.rememberConsent !== false;
    const convId = String(req.body?.conversationId || 'study-chat');

    let history = [];
    if (rememberConsent) {
      const saved = await store.getAiHistory(req.uid, 'chat', 12);
      history = saved.reverse().flatMap(item => [
        { role: 'user', content: item.content?.user || '' },
        { role: 'assistant', content: item.content?.assistant || '' }
      ]).filter(m => m.content);
    }

    const subjects = await store.getSubjects(req.uid);
    const ctx = subjects.length ? `مواد الطالب المسجلة: ${subjects.map(s => s.name).join('، ')}` : '';
    const reply = await ai.chat(message, history, preferredProvider, ctx);

    if (rememberConsent && reply.mode !== 'error') {
      await store.saveAiHistory(req.uid, {
        kind: 'chat',
        conversationId: convId,
        title: message.slice(0, 80),
        content: { user: message, assistant: reply.text, provider: reply.provider }
      });
    }
    res.json(reply);
  } catch (err) { respondError(res, err); }
});

app.post('/api/ai/tasks', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const prompt = String(req.body?.prompt || '').trim();
    if (!prompt) return res.status(400).json({ error: 'اكتب اللي عاوز تذاكره.' });
    const subjects = await store.getSubjects(req.uid);
    const result = await ai.generateTasks(prompt, subjects, req.body?.provider || 'auto');
    await store.saveAiHistory(req.uid, { kind: 'tasks', title: prompt.slice(0, 80), content: result });
    res.json(result);
  } catch (err) { respondError(res, err); }
});

app.post('/api/ai/tasks/apply', requireAuth, async (req, res) => {
  try {
    const list = Array.isArray(req.body?.tasks) ? req.body.tasks.slice(0, 12) : [];
    if (!list.length) return res.status(400).json({ error: 'مفيش مهام للإضافة.' });
    const subjects = await store.getSubjects(req.uid);
    const t = store.today();
    let added = 0;
    for (const item of list) {
      const title = String(item.title || '').trim().slice(0, 140);
      if (!title) continue;
      const sub = subjects.find(s => s.name === item.subjectName) || subjects[0] || null;
      await store.createTask(req.uid, {
        subjectId: sub ? sub.id : null,
        title,
        due: store.addDays(t, store.clamp(item.dueOffsetDays || 1, 0, 30)),
        importance: store.clamp(item.importance || 2, 1, 3),
        est: store.clamp(item.est || 45, 5, 240),
        notes: String(item.notes || ''),
        created: t
      });
      added++;
    }
    res.status(201).json({ added, state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

app.post('/api/ai/videos', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const query = String(req.body?.query || '').trim();
    if (!query) return res.status(400).json({ error: 'اكتب موضوع البحث.' });
    res.json(await ai.searchVideos(query, String(req.body?.subjectName || '')));
  } catch (err) { respondError(res, err); }
});

app.post('/api/ai/pdf', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const b = req.body || {};
    let extractedText = String(b.text || '').trim();
    const fileName = String(b.fileName || 'مستند دراسي').slice(0, 80);
    if (!extractedText && b.fileBase64) {
      const buf = Buffer.from(String(b.fileBase64), 'base64');
      extractedText = extractPdfText(buf);
    }
    if (!extractedText) {
      return res.status(400).json({ error: 'تعذر استخراج نص من الملف (تأكد أنه PDF نصي أو الصق النص مباشرة).' });
    }
    const result = await ai.summarizeAndExplain(extractedText, String(b.question || '').trim(), b.mode || 'summary', b.provider || 'auto');
    if (!b.question) {
      await store.saveUploadedDocument(req.uid, { fileName, charCount: extractedText.length, summary: result.answer });
      await store.saveAiHistory(req.uid, { kind: 'pdf', title: fileName, content: { answer: result.answer, mode: result.mode } });
    }
    res.json({ ...result, extractedText: extractedText.slice(0, 15000), charCount: extractedText.length });
  } catch (err) { respondError(res, err); }
});

app.post('/api/ai/quiz', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const topic = String(req.body?.topic || '').trim();
    if (!topic) return res.status(400).json({ error: 'اكتب موضوع الكويز.' });
    res.json(await ai.generateQuizQuestions(topic, store.clamp(req.body?.count || 4, 2, 8), req.body?.provider || 'auto'));
  } catch (err) { respondError(res, err); }
});

app.post('/api/ai/schedule', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const b = req.body || {};
    const [subjects, exams, tasks, events] = await Promise.all([
      store.getSubjects(req.uid),
      store.getExams(req.uid),
      store.getTasks(req.uid),
      store.getEvents(req.uid)
    ]);
    const result = await ai.generateSchedule({
      subjects,
      exams,
      tasks,
      dailyHours: b.dailyHours || req.user.dailyHours || 3,
      daysCount: b.daysCount || 7,
      preferredStartHour: b.preferredStartHour || 16,
      existingCommitments: [...events, ...(Array.isArray(b.commitments) ? b.commitments : [])],
      preferences: b.preferences || {}
    });
    const saved = await store.saveSchedule(req.uid, {
      title: `جدول ${store.today()}`,
      explanation: result.explanation,
      schedule: result.schedule
    });
    res.json({ ...result, savedId: saved.id });
  } catch (err) { respondError(res, err); }
});

app.post('/api/ai/schedule/apply', requireAuth, async (req, res) => {
  try {
    const items = Array.isArray(req.body?.schedule) ? req.body.schedule.slice(0, 42) : [];
    if (!items.length) return res.status(400).json({ error: 'مفيش حصص للتطبيق.' });
    let added = 0;
    for (const slot of items) {
      await store.createEvent(req.uid, {
        subjectId: slot.subjectId || '',
        title: `مذاكرة: ${slot.subjectName || 'عام'}`,
        date: slot.date || store.today(),
        time: slot.time || '16:00',
        end: slot.endTime || '17:00',
        type: 'study'
      });
      added++;
    }
    res.status(201).json({ added, state: await store.getFullUserState(req.uid) });
  } catch (err) { respondError(res, err); }
});

/* ── Agent Core (Phase 3A: read-only) ────────── */
// The agent never accepts a uid from the client or the model: req.uid is set by
// requireAuth from a verified Firebase ID token and is the only identity used.
function respondAgentError(res, err) {
  if (agent.isAgentError(err)) {
    return res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
  }
  return respondError(res, err);
}

app.get('/api/agent/capabilities', requireAuth, (req, res) => {
  const caps = agent.getAgentService().capabilities();
  res.json({ ...caps, tools: caps.tools.map(t => ({ id: t.id, name: t.name, description: t.description, scope: t.scope, requiresApproval: t.requiresApproval, timeoutMs: t.timeoutMs })) });
});

app.post('/api/agent/plan', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const plan = await agent.getAgentService().plan({ uid: req.uid, request: req.body?.request });
    res.json({ summary: plan.summary, steps: plan.steps, planHash: plan.planHash, provider: plan.provider, repaired: plan.repaired });
  } catch (err) { respondAgentError(res, err); }
});

app.post('/api/agent/runs', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const idempotencyKey = String(req.get('Idempotency-Key') || req.body?.idempotencyKey || '').trim();
    const { run, duplicate } = await agent.getAgentService().startRun({
      uid: req.uid,
      request: req.body?.request,
      idempotencyKey: idempotencyKey || undefined
    });
    // Usage accounting for text runs. A provider that reported tokens is stored
    // as provider_reported; otherwise the record says 'unavailable' — it is never
    // turned into a zero-token "reported" row.
    if (!duplicate && run && run.runId) {
      try {
        const usageStore = agent.createUsageStore(() => require('./firebase-admin').db);
        await usageStore.record(req.uid, agent.usageEntryFromRun(run));
      } catch (_) { /* usage accounting must never fail a run */ }
    }
    res.status(duplicate ? 200 : 201).json({
      runId: run.runId,
      duplicate,
      status: run.status,
      planHash: run.planHash,
      error: run.error || null,
      run
    });
  } catch (err) { respondAgentError(res, err); }
});

app.get('/api/agent/runs', requireAuth, async (req, res) => {
  try {
    const limit = store.clamp(Number(req.query?.limit) || 20, 1, 50);
    res.json({ runs: await agent.getAgentService().listRuns({ uid: req.uid, limit }) });
  } catch (err) { respondAgentError(res, err); }
});

app.get('/api/agent/runs/:id', requireAuth, async (req, res) => {
  try {
    res.json({ run: await agent.getAgentService().getRun({ uid: req.uid, runId: req.params.id }) });
  } catch (err) { respondAgentError(res, err); }
});

/* Voice function calling: same registry tools and approval flow as chat. */
app.post('/api/agent/tools/call', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const result = await agent.getAgentService().callTool({
      uid: req.uid,
      toolId: req.body?.toolId,
      args: req.body?.args || {}
    });
    res.json(result);
  } catch (err) { respondAgentError(res, err); }
});

/* ── Agent Approvals (Phase 3B) ─────────────── */
app.get('/api/agent/approvals', requireAuth, async (req, res) => {
  // list pending approvals is not stored centrally; return empty scaffold
  res.json({ approvals: [] });
});

// Fails closed: while write execution is disabled (the default) no approval can
// be minted. The gate lives in this single handler — a second stub handler for
// the same route used to shadow it, which made the approval API unreachable.
app.post('/api/agent/approvals', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const svc = agent.getAgentService();
    if (!svc.capabilities().writeExecutionEnabled) {
      throw new agent.AgentError('AGENT_WRITE_DISABLED', 'اعتماد التنفيذ الكتابي غير مفعّل في هذه المرحلة. الأدوات القرائية فقط متاحة.');
    }
    const { runId, stepId } = req.body || {};
    const rec = await svc.requestApproval({ uid: req.uid, runId, stepId });
    res.status(201).json(rec);
  } catch (err) { respondAgentError(res, err); }
});

app.post('/api/agent/approvals/:id/approve', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const { runId, stepId, token } = req.body || {};
    const result = await agent.getAgentService().approveApproval({ uid: req.uid, runId, stepId, token: token || req.params.id });
    res.json(result);
  } catch (err) { respondAgentError(res, err); }
});

app.post('/api/agent/approvals/:id/reject', requireAuth, async (req, res) => {
  try {
    const { runId, stepId } = req.body || {};
    const result = await agent.getAgentService().rejectApproval({ uid: req.uid, runId, stepId: stepId || req.params.id });
    res.json(result);
  } catch (err) { respondAgentError(res, err); }
});

/* ── Agent Conversations ───────────────────── */
app.get('/api/agent/conversations', requireAuth, async (req, res) => {
  try {
    const list = await agent.getAgentService().conversations.list(req.uid, Number(req.query?.limit) || 50);
    res.json({ conversations: list });
  } catch (err) { respondAgentError(res, err); }
});
app.post('/api/agent/conversations', requireAuth, async (req, res) => {
  try {
    const conv = await agent.getAgentService().conversations.create(req.uid, req.body || {});
    res.status(201).json({ conversation: conv });
  } catch (err) { respondAgentError(res, err); }
});
app.get('/api/agent/conversations/:id', requireAuth, async (req, res) => {
  try {
    const conv = await agent.getAgentService().conversations.get(req.uid, req.params.id);
    res.json({ conversation: conv });
  } catch (err) { respondAgentError(res, err); }
});
app.patch('/api/agent/conversations/:id', requireAuth, async (req, res) => {
  try {
    await agent.getAgentService().conversations.rename(req.uid, req.params.id, req.body?.title);
    res.json({ ok: true });
  } catch (err) { respondAgentError(res, err); }
});
app.delete('/api/agent/conversations/:id', requireAuth, async (req, res) => {
  try {
    await agent.getAgentService().conversations.remove(req.uid, req.params.id);
    res.json({ ok: true });
  } catch (err) { respondAgentError(res, err); }
});
app.post('/api/agent/conversations/:id/messages', requireAuth, async (req, res) => {
  try {
    const id = await agent.getAgentService().conversations.appendMessage(req.uid, req.params.id, {
      role: req.body?.role || 'user',
      content: String(req.body?.content || ''),
      runId: req.body?.runId || null,
      toolCalls: req.body?.toolCalls || null
    });
    res.status(201).json({ id });
  } catch (err) { respondAgentError(res, err); }
});

/* ── Agent Memory ──────────────────────────── */
app.get('/api/agent/memories', requireAuth, async (req, res) => {
  try {
    const list = await agent.getAgentService().memories.list(req.uid, Number(req.query?.limit) || 100);
    res.json({ memories: list });
  } catch (err) { respondAgentError(res, err); }
});
app.post('/api/agent/memories', requireAuth, async (req, res) => {
  try {
    const rec = await agent.getAgentService().memories.create(req.uid, req.body || {});
    res.status(201).json({ memory: rec });
  } catch (err) { respondAgentError(res, err); }
});
app.delete('/api/agent/memories/:id', requireAuth, async (req, res) => {
  try {
    await agent.getAgentService().memories.remove(req.uid, req.params.id);
    res.json({ ok: true });
  } catch (err) { respondAgentError(res, err); }
});

/* ── Voice Sessions ────────────────────────── */
app.post('/api/voice/session', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const provider = String(req.body?.provider || 'auto');
    const voice = agent.getAgentService().voice;
    const maxConcurrent = Number(process.env.VOICE_MAX_CONCURRENT_SESSIONS) || 2;
    const active = voice.listForUser(req.uid).filter(s => s.status !== 'expired' && s.status !== 'closed').length;
    if (active >= maxConcurrent) {
      return res.status(429).json({ error: 'تجاوزت عدد جلسات الصوت المتزامنة المسموح.', code: 'AGENT_QUOTA_EXCEEDED' });
    }
    const session = voice.create({ uid: req.uid, provider, mode: req.body?.mode || 'audio' });
    const status = agent.getAgentService().providerConfig.getProviderStatus();
    // Record an honest, provider-independent usage row: no token/audio numbers are
    // invented; the provider does not report them to this endpoint.
    try {
      const usageStore = agent.createUsageStore(() => require('./firebase-admin').db);
      await usageStore.record(req.uid, {
        provider: status.voice.provider,
        model: status.gemini.model,
        conversationId: null,
        runId: null,
        usageSource: 'unavailable',
        status: 'session_created'
      });
    } catch (_) { /* usage accounting must never block a session */ }
    res.status(201).json({ session, providerStatus: status });
  } catch (err) { respondAgentError(res, err); }
});
app.get('/api/voice/session/:id', requireAuth, async (req, res) => {
  try {
    const s = agent.getAgentService().voice.get(req.params.id, req.uid);
    res.json({ session: s });
  } catch (err) { respondAgentError(res, err); }
});
app.post('/api/voice/session/:id/close', requireAuth, async (req, res) => {
  try {
    const r = agent.getAgentService().voice.close(req.params.id, req.uid);
    res.json(r);
  } catch (err) { respondAgentError(res, err); }
});

/* ── Integrations ──────────────────────────── */
app.get('/api/integrations', requireAuth, async (req, res) => {
  try {
    const svc = agent.getAgentService().integrations;
    const conns = await svc.listConnections(req.uid);
    res.json({ status: svc.status(), connections: conns });
  } catch (err) { respondAgentError(res, err); }
});
app.post('/api/integrations/:provider/connect', requireAuth, async (req, res) => {
  try {
    const origin = (process.env.APP_ORIGIN || '').trim().replace(/\/$/, '');
    const callbackUrl = origin ? `${origin}/integrations/callback` : undefined;
    const r = await agent.getAgentService().integrations.connect(req.uid, req.params.provider, { callbackUrl });
    res.json(r);
  } catch (err) { respondAgentError(res, err); }
});
app.get('/api/integrations/:provider/status', requireAuth, async (req, res) => {
  try {
    const r = await agent.getAgentService().integrations.getStatus(req.uid, req.params.provider);
    res.json(r);
  } catch (err) { respondAgentError(res, err); }
});
app.post('/api/integrations/:provider/disconnect', requireAuth, async (req, res) => {
  try {
    const r = await agent.getAgentService().integrations.disconnect(req.uid, req.params.provider);
    res.json(r);
  } catch (err) { respondAgentError(res, err); }
});

/* ── Provider Config ───────────────────────── */
app.get('/api/agent/provider-status', requireAuth, (req, res) => {
  res.json(agent.getAgentService().providerConfig.getProviderStatus());
});

/* ── Usage and quotas ──────────────────────── */
app.get('/api/agent/usage', requireAuth, async (req, res) => {
  try {
    const usageStore = agent.createUsageStore(() => require('./firebase-admin').db);
    const sinceMs = Number(req.query?.sinceMs) || 0;
    const summary = await usageStore.summary(req.uid, { sinceMs });

    // Daily quota window. The boundary is the server's local midnight; the window
    // is reported explicitly so the numbers are never ambiguous. Quota must be
    // evaluated over that window only — evaluating lifetime totals against a daily
    // cap would permanently block a user once their history exceeded the cap.
    const QUOTA_TZ_OFFSET_MINUTES = Number(process.env.AGENT_QUOTA_TZ_OFFSET_MINUTES);
    const nowMs = Date.now();
    const localNow = Number.isFinite(QUOTA_TZ_OFFSET_MINUTES)
      ? new Date(nowMs + QUOTA_TZ_OFFSET_MINUTES * 60000)
      : new Date(nowMs);
    const dayStartMs = Number.isFinite(QUOTA_TZ_OFFSET_MINUTES)
      ? Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate()) - QUOTA_TZ_OFFSET_MINUTES * 60000
      : (() => { const d = new Date(nowMs); d.setHours(0, 0, 0, 0); return d.getTime(); })();

    const daySummary = dayStartMs > 0 ? await usageStore.summary(req.uid, { sinceMs: dayStartMs }) : summary;
    const runs = await agent.getAgentService().listRuns({ uid: req.uid, limit: 50 });
    const runsToday = runs.filter(r => Number(r.createdAtMs) >= dayStartMs).length;
    const limits = agent.limitsFromEnv();
    const quota = agent.evaluateQuota({ summary: daySummary, limits, runsToday });
    res.set('Cache-Control', 'private, no-store');
    res.json({
      summary,
      quota: {
        ...quota,
        window: {
          startMs: dayStartMs,
          endMs: nowMs,
          timezone: Number.isFinite(QUOTA_TZ_OFFSET_MINUTES) ? `utc${QUOTA_TZ_OFFSET_MINUTES >= 0 ? '+' : ''}${QUOTA_TZ_OFFSET_MINUTES}min` : 'server_local'
        },
        used: { ...quota.used, tokens: (daySummary.totals?.inputTokens || 0) + (daySummary.totals?.outputTokens || 0) }
      }
    });
  } catch (err) { respondAgentError(res, err); }
});

/* ── Voice AI Ephemeral Token ────────────────── */
app.post('/api/ai/voice/token', requireAuth, rateLimitAi, async (req, res) => {
  try {
    const provider = String(req.body?.provider || 'openai');
    if (provider === 'openai') {
      const openaiKey = (process.env.OPENAI_API_KEY || '').trim();
      if (!openaiKey) {
        return res.status(503).json({
          error: 'يتطلب المساعد الصوتي المباشر إعداد OPENAI_API_KEY (مع تفعيل Realtime API Billing على حساب OpenAI).',
          docs: 'https://platform.openai.com/docs/guides/realtime'
        });
      }
      // gpt-4o-realtime-preview is shut down upstream (all snapshots retired), so
      // the model is configurable and defaults to the current recommended one.
      const session = await ai.httpJson('https://api.openai.com/v1/realtime/sessions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' }
      }, {
        model: (process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime-2.1').trim(),
        voice: 'alloy',
        instructions: 'You are Taskly Voice Study Assistant. Speak clearly in Arabic or English to help the student organize study sessions and understand concepts.'
      });
      return res.json({ provider: 'openai', clientSecret: session.client_secret });
    }

    if (provider === 'gemini') {
      const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!geminiKey) {
        return res.status(503).json({
          error: 'يتطلب المساعد الصوتي المباشر إعداد GEMINI_API_KEY. راجع docs/GEMINI-LIVE.md للتفاصيل.',
          docs: 'https://ai.google.dev/gemini-api/docs/live-api/ephemeral-tokens'
        });
      }
      // Short-lived token for the browser: the real key stays on the server.
      // Defaults: 1 minute to open the session, 30 minutes to use it.
      const model = (process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live').trim().replace(/^models\//, '');
      const now = Date.now();
      const token = await ai.httpJson('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey }
      }, {
        uses: 1,
        expireTime: new Date(now + 30 * 60000).toISOString(),
        newSessionExpireTime: new Date(now + 60000).toISOString()
      });
      res.set('Cache-Control', 'private, no-store');
      return res.json({
        provider: 'gemini',
        model,
        token: token.name,
        expiresAt: token.expireTime || new Date(now + 30 * 60000).toISOString(),
        newSessionExpiresAt: token.newSessionExpireTime || new Date(now + 60000).toISOString(),
        endpoint: 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained'
      });
    }

    return res.status(503).json({
      error: 'مزود الصوت غير معروف. استخدم openai أو gemini. راجع docs/GEMINI-LIVE.md.',
      providers: {
        openaiRealtime: Boolean(process.env.OPENAI_API_KEY),
        geminiLive: Boolean(process.env.GEMINI_API_KEY)
      }
    });
  } catch (err) {
    respondError(res, err);
  }
});

/* ── SPA Fallback ────────────────────────────── */
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'المسار غير موجود' });
  }
  const indexPath = path.join(PUBLIC_DIR, 'index.html');
  if (fs.existsSync(indexPath)) return res.sendFile(indexPath);
  res.status(404).send('Taskly frontend not found');
});

/* ── Error Handler (body parsing, uploads, unexpected) ── */
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'حجم الملف أكبر من الحد المسموح (10 ميجابايت).' });
  }
  const status = Number(err && (err.status || err.statusCode)) || 500;
  if (status === 413) return res.status(413).json({ error: 'حجم الطلب كبير جدًا.' });
  console.error('[unhandled]', (err && err.stack) || (err && err.message) || 'unknown error');
  return res.status(status >= 400 && status < 500 ? status : 500).json({
    error: 'حدث خطأ غير متوقع. حاول مرة أخرى.'
  });
});

const server = http.createServer(app);
attachWebSocketServer(server);

server.listen(PORT, HOST, () => {
  console.log(`Taskly Firebase server running at http://${HOST}:${PORT}`);
  try { ai.logProviderChoice(); } catch (err) { console.warn('[ai] provider check failed:', err && err.message); }
  // Fail loudly at startup instead of turning every request into "session expired".
  credentialSelfCheck().then(result => {
    if (result.ok) console.log('[firebase-admin] credential check: OK — the server can verify ID tokens.');
    else console.error('[firebase-admin] credential check FAILED — the server cannot verify ID tokens:', result.error);
  }).catch(err => console.error('[firebase-admin] credential check crashed:', err && err.message));
});
