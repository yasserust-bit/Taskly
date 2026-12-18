'use strict';

/**
 * Taskly desktop shell (Electron).
 *
 * Runs the existing Taskly Express server in-process and shows it in a window.
 * The server reads its secrets from a .env file outside the app bundle:
 *   1. TASKLY_ENV_FILE (explicit path)
 *   2. next to the exe (or the portable exe folder)
 *   3. %APPDATA%\Taskly\.env (userData)
 *
 * Modes:
 *   (default)    normal window with the native title bar, close button and menus
 *   --fullscreen fullscreen window, Esc or F11 leaves fullscreen
 *   --kiosk      locked fullscreen kiosk (for the future focus room). No close
 *                button; emergency exit is Ctrl+Alt+Shift+Q.
 */

const { app, BrowserWindow, Menu, dialog, shell, session, ipcMain } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');

const argv = process.argv.slice(1);
const IS_KIOSK = argv.includes('--kiosk') || process.env.TASKLY_KIOSK === '1';
const IS_FULLSCREEN = IS_KIOSK || argv.includes('--fullscreen') || process.env.TASKLY_FULLSCREEN === '1';
const PORT = Number(process.env.TASKLY_PORT || process.env.PORT) || 3000;
const HOST = '127.0.0.1';
const APP_URL = `http://${HOST}:${PORT}`;

app.setName('Taskly');

// Hide Electron from the user agent so Google sign-in does not reject the window.
try {
  app.userAgentFallback = app.userAgentFallback.replace(/\s(Electron|Taskly)\/\S+/g, '');
} catch (_) { /* ignore */ }

let mainWindow = null;
let forceQuit = false;

function uniqueExisting(paths) {
  const seen = new Set();
  const out = [];
  for (const p of paths) {
    if (!p) continue;
    const full = path.resolve(p);
    const key = full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) out.push(full);
  }
  return out;
}

function findEnvFile() {
  const list = [];
  if (process.env.TASKLY_ENV_FILE) list.push(process.env.TASKLY_ENV_FILE);
  if (process.env.PORTABLE_EXECUTABLE_DIR) list.push(path.join(process.env.PORTABLE_EXECUTABLE_DIR, '.env'));
  list.push(path.join(path.dirname(app.getPath('exe')), '.env'));
  list.push(path.join(app.getPath('userData'), '.env'));
  if (!app.isPackaged) list.push(path.join(app.getAppPath(), '.env'));
  return uniqueExisting(list)[0] || null;
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, HOST);
  });
}

function healthCheck() {
  return new Promise((resolve) => {
    const req = http.get(`${APP_URL}/api/health`, { timeout: 1500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try {
          const json = JSON.parse(body);
          resolve(res.statusCode === 200 && json && json.ok === true);
        } catch (_) { resolve(false); }
      });
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function waitForServer(attempts = 40) {
  for (let i = 0; i < attempts; i += 1) {
    if (await healthCheck()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function showMissingEnvDialog(userEnvPath) {
  const example = app.isPackaged
    ? path.join(process.resourcesPath, 'env.example')
    : path.join(app.getAppPath(), '.env.example');
  const choices = ['فتح مجلد الإعداد', 'إغلاق التطبيق'];
  const detail = [
    'مش لاقي ملف الإعدادات .env.',
    '',
    'انسخ ملف .env بتاع Taskly إلى أحد المكانين:',
    `1) ${userEnvPath}`,
    `2) ${path.join(path.dirname(app.getPath('exe')), '.env')}`,
    '',
    example && fs.existsSync(example) ? `فيه نسخة فاضية كنموذج هنا: ${example}` : '',
    'بعد ما تحط الملف، افتح Taskly تاني.'
  ].filter(Boolean).join('\n');
  const res = dialog.showMessageBoxSync({
    type: 'warning',
    title: 'Taskly',
    message: 'ملف الإعدادات .env مش موجود',
    detail,
    buttons: choices,
    defaultId: 0,
    cancelId: 1,
    noLink: true
  });
  if (res === 0) {
    try {
      fs.mkdirSync(path.dirname(userEnvPath), { recursive: true });
      shell.openPath(path.dirname(userEnvPath));
    } catch (_) { /* ignore */ }
  }
}

function appIconPath() {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'icon.ico')]
    : [path.join(__dirname, '..', 'build', 'icon.ico')];
  return candidates.find((p) => fs.existsSync(p));
}

function createMainWindow() {
  const icon = appIconPath();
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Taskly',
    icon,
    backgroundColor: '#050816',
    autoHideMenuBar: true,
    frame: !IS_KIOSK,
    kiosk: IS_KIOSK,
    fullscreen: IS_FULLSCREEN,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  Menu.setApplicationMenu(null);
  if (!IS_KIOSK) mainWindow.setMenuBarVisibility(false);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (IS_KIOSK) mainWindow.focus();
  });

  // Keep popups (Google sign-in) inside Electron with safe web preferences;
  // send non-web links to the default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!/^https?:\/\//i.test(url)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        autoHideMenuBar: true,
        backgroundColor: '#050816',
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
      }
    };
  });

  // Main window stays on the local app; other sites open in the default browser.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      if (new URL(url).origin !== new URL(APP_URL).origin) {
        event.preventDefault();
        shell.openExternal(url);
      }
    } catch (_) { /* ignore */ }
  });

  // Windowed: F11 toggles fullscreen, Esc leaves fullscreen.
  // Kiosk: Ctrl+Alt+Shift+Q is the emergency exit.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (IS_KIOSK) {
      if (input.control && input.alt && input.shift && input.key.toLowerCase() === 'q') {
        forceQuit = true;
        event.preventDefault();
        app.quit();
      }
      return;
    }
    if (input.key === 'F11') {
      event.preventDefault();
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    } else if (input.key === 'Escape' && mainWindow.isFullScreen()) {
      event.preventDefault();
      mainWindow.setFullScreen(false);
    } else if (input.control && input.key.toLowerCase() === 'w') {
      event.preventDefault();
      mainWindow.close();
    }
  });

  mainWindow.on('close', (event) => {
    if (IS_KIOSK && !forceQuit) event.preventDefault();
  });

  mainWindow.on('closed', () => { mainWindow = null; });

  mainWindow.loadURL(APP_URL);
}

// Google blocks sign-in inside embedded Electron windows ("this browser or app
// may not be secure"). So the desktop app signs in with the OAuth loopback flow:
// open Google in the system browser, catch the redirect on 127.0.0.1, exchange
// the code (PKCE) for a Google ID token, and let the page finish Firebase sign-in.
let googleLoginAbort = null;

function googleLoopbackLogin() {
  const clientId = (process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
  if (!clientId) {
    return Promise.reject(new Error('تسجيل الدخول بجوجل في تطبيق الديسكتوب محتاج GOOGLE_OAUTH_CLIENT_ID في ملف .env. اضبطه من Google Cloud Console ثم أعد تشغيل Taskly.'));
  }
  if (googleLoginAbort) googleLoginAbort();

  return new Promise((resolve, reject) => {
    const state = crypto.randomBytes(24).toString('hex');
    const verifier = crypto.randomBytes(48).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    let redirectUri = '';
    let settled = false;
    let server = null;
    let timer = null;

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (googleLoginAbort === cancel) googleLoginAbort = null;
      try { if (server) server.close(); } catch (_) { /* ignore */ }
      if (err) reject(err instanceof Error ? err : new Error(String(err)));
      else resolve(value);
    };
    const cancel = () => finish(new Error('تم إلغاء تسجيل الدخول بجوجل.'));
    googleLoginAbort = cancel;

    const page = (title, text) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title}</title></head><body style="font-family:Segoe UI,Tahoma,sans-serif;background:#050816;color:#fff;display:grid;place-items:center;height:100vh;margin:0;text-align:center"><div><h2>${title}</h2><p>${text}</p></div></body></html>`;

    server = http.createServer(async (req, res) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname !== '/oauth2callback') { res.writeHead(404); res.end(); return; }
        const sendPage = (status, title, text) => {
          res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(page(title, text));
        };
        if (u.searchParams.get('error')) {
          sendPage(200, 'لم يكتمل تسجيل الدخول', 'اقفل الصفحة وارجع لتطبيق Taskly وجرّب تاني.');
          finish(new Error('جوجل رفض تسجيل الدخول. جرّب تاني واختار حسابك ووافق على الصلاحيات.'));
          return;
        }
        const code = u.searchParams.get('code') || '';
        if (!code || u.searchParams.get('state') !== state) {
          sendPage(400, 'طلب غير صالح', 'ارجع لتطبيق Taskly وجرّب تاني.');
          if (code) finish(new Error('رد جوجل مش مطابق للطلب. جرّب تاني.'));
          return;
        }
        sendPage(200, 'تم تسجيل الدخول', 'تقدر تقفل الصفحة وترجع لتطبيق Taskly.');
        const body = new URLSearchParams({
          code,
          client_id: clientId,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: verifier
        });
        if (clientSecret) body.set('client_secret', clientSecret);
        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
          signal: AbortSignal.timeout(20000)
        });
        const data = await tokenRes.json().catch(() => ({}));
        if (!tokenRes.ok || !data.id_token) {
          console.error('[Taskly auth] google token exchange failed:', tokenRes.status, data.error || '');
          finish(new Error('تعذر إكمال تسجيل الدخول بجوجل. جرّب تاني.'));
          return;
        }
        finish(null, { idToken: data.id_token });
      } catch (err) {
        try { res.writeHead(500); res.end(); } catch (_) { /* ignore */ }
        finish(err);
      }
    });

    server.once('error', (err) => finish(new Error(`تعذر فتح منفذ محلي لاستقبال رد جوجل: ${err.message}`)));
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', 'openid email profile');
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('code_challenge', challenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('prompt', 'select_account');
      shell.openExternal(authUrl.toString()).catch((err) => finish(new Error(`تعذر فتح المتصفح: ${err.message}`)));
    });

    timer = setTimeout(() => finish(new Error('انتهت مهلة تسجيل الدخول بجوجل. جرّب تاني.')), 300000);
  });
}

ipcMain.handle('taskly:google-login', () => googleLoopbackLogin());

function configurePermissions() {
  const allow = new Set([
    'media', 'audioCapture', 'videoCapture', 'notifications', 'clipboard-read',
    'clipboard-sanitized-write', 'fullscreen', 'pointerLock'
  ]);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(allow.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allow.has(permission));
}

async function start() {
  const envFile = findEnvFile();
  if (!envFile) {
    const userEnv = path.join(app.getPath('userData'), '.env');
    showMissingEnvDialog(userEnv);
    app.quit();
    return;
  }
  process.env.TASKLY_ENV_FILE = envFile;
  process.env.TASKLY_HOST = HOST;
  process.env.PORT = String(PORT);

  const portFree = await isPortFree(PORT);
  if (portFree) {
    try {
      require(path.join(app.getAppPath(), 'server.js'));
    } catch (err) {
      dialog.showErrorBox('Taskly', `تعذر تشغيل سيرفر Taskly المحلي:\n${(err && err.message) || err}`);
      app.quit();
      return;
    }
  } else if (!(await healthCheck())) {
    dialog.showErrorBox('Taskly', `المنفذ ${PORT} مستخدم من برنامج تاني. اقفل البرنامج اللي بيستخدمه وجرب تاني.`);
    app.quit();
    return;
  }

  const ready = await waitForServer();
  if (!ready) {
    dialog.showErrorBox('Taskly', 'سيرفر Taskly المحلي مش بيرد. اقفل التطبيق وجرب تاني.');
    app.quit();
    return;
  }

  configurePermissions();
  createMainWindow();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(start);

  app.on('window-all-closed', () => {
    app.quit();
  });
}
