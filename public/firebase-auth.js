const FIREBASE_SDK_VERSION = '11.4.0';

let fbApp = null;
let fbAuth = null;
let app = null;
let auth = null;
let googleProvider = null;
let configured = false;
let initError = '';
let initPromise = null;
let lastAuthError = '';
let redirectChecked = false;
const REDIRECT_MARK = 'taskly.redirect.pending';

// A mark survives the round-trip to Google, so a return with no credential is
// visible in the console instead of looking like a normal cold page load.
function markRedirectPending(on) {
  try {
    if (on) sessionStorage.setItem(REDIRECT_MARK, String(Date.now()));
    else sessionStorage.removeItem(REDIRECT_MARK);
  } catch (_) { /* private mode */ }
}
function hadRedirectPending() {
  try { return Boolean(sessionStorage.getItem(REDIRECT_MARK)); } catch (_) { return false; }
}

function setLastAuthError(msg) {
  lastAuthError = msg || '';
  return lastAuthError;
}

function mapFirebaseError(err) {
  const code = err?.code || '';
  if (code === 'auth/access_denied') {
    return 'جوجل رفض تسجيل الدخول (access_denied). جرّب تختار حسابك من جديد وتوافق على كل شاشات الموافقة. لو الشاشة فيها تحذير إن التطبيق مش متحقق منه، اضغط "متابعة" (Continue) مش "رجوع".';
  }
  if (code === 'auth/popup-blocked') return 'المتصفح منع نافذة تسجيل الدخول بجوجل. اسمح بالنوافذ المنبثقة وأعد المحاولة.';
  if (code === 'auth/operation-not-allowed') return 'تسجيل الدخول بجوجل غير مفعّل في Firebase Auth. فعّل Google في Authentication ← Sign-in method.';
  if (code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/web-storage-unsupported') {
    return 'المتصفح ده مش بيسمح بنافذة تسجيل الدخول بجوجل. جرّب متصفح تاني أو امسح حظر الكوكيز.';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'البريد ده مسجل بطريقة دخول تانية. ادخل بالبريد وكلمة المرور.';
  }
  if (code === 'auth/network-request-failed') return 'تعذر الاتصال بجوجل. راجع الإنترنت وجرب تاني.';
  if (code === 'auth/email-already-in-use') return 'البريد الإلكتروني ده مسجل بالفعل.';
  if (code === 'auth/invalid-email') return 'صيغة البريد الإلكتروني غير صحيحة.';
  if (code === 'auth/weak-password') return 'كلمة المرور لازم تكون 6 أحرف على الأقل.';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'اتقفلت نافذة تسجيل الدخول بجوجل قبل الإكمال.';
  }
  if (code === 'auth/unauthorized-domain') {
    const host = (typeof location !== 'undefined' && location.host) ? location.host : 'ده';
    return `جوجل مش بيقبل تسجيل الدخول من العنوان ${host}، لأنه مش مضاف في قائمة الدومينات المسموح بها في Firebase Auth. الحل: افتح الموقع من http://localhost:3000، أو أضف 127.0.0.1 في Firebase Console ← Authentication ← Settings ← Authorized domains.`;
  }
  if (code === 'auth/redirect-cancelled-by-user') return 'اتلغت جولة تسجيل الدخول بجوجل قبل الإكمال. جرّب تاني.';
  if (code === 'auth/credential-already-in-use') return 'حساب جوجل ده مرتبط بحساب تاني.';
  if (code === 'auth/too-many-requests') return 'محاولات كتير في وقت قصير، جرب تاني بعد شوية.';
  console.error('[Taskly auth] firebase error code:', code || '(no code)', err?.message || err);
  const msg = err?.message || 'حدث خطأ في المصادقة.';
  return code ? `${msg} (${code})` : msg;
}

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(message);
      err.code = 'taskly/popup-timeout';
      reject(err);
    }, ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

// The redirect flow comes back to this page. Read the result once per page load
// so a failed Google round-trip is shown on screen and never a blank auth page.
async function checkRedirectResult() {
  if (redirectChecked) return auth?.currentUser || null;
  redirectChecked = true;
  if (!configured || !fbAuth || !auth) return null;
  const pending = hadRedirectPending();
  try {
    const res = await fbAuth.getRedirectResult(auth);
    markRedirectPending(false);
    console.info('[Taskly auth] getRedirectResult:', JSON.stringify({
      redirectPending: pending,
      signedIn: Boolean(res?.user),
      uid: res?.user?.uid || null,
      email: res?.user?.email || null,
      providerId: res?.providerId || null,
      operationType: res?.operationType || null
    }));
    if (pending && !res?.user) {
      console.warn('[Taskly auth] رجعنا من جوجل بدون نتيجة. حالة التحويل اتمسحت من المتصفح.');
      setLastAuthError('رجعت من جوجل بس مفيش تسجيل دخول. اضغط زر جوجل تاني، وهيفتح نافذة منبثقة بدل التحويل.');
    }
    return res?.user || null;
  } catch (err) {
    markRedirectPending(false);
    console.error('[Taskly auth] getRedirectResult error:', err?.code || '(no code)', err?.message || '', err);
    const msg = mapFirebaseError(err);
    setLastAuthError(msg);
    window.dispatchEvent(new CustomEvent('taskly:auth-error', { detail: msg }));
    return null;
  }
}

async function loadFirebaseModules() {
  if (fbApp && fbAuth) return;
  try {
    const [appMod, authMod] = await Promise.all([
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`)
    ]);
    fbApp = appMod;
    fbAuth = authMod;
  } catch (err) {
    throw new Error(`تعذر تحميل مكتبات Firebase Web SDK من الإنترنت: ${err?.message || err}`);
  }
}

async function init() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    initError = '';
    let cfg = window.__FIREBASE_CONFIG__;
    try {
      const res = await fetch('/api/public-config', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status} من /api/public-config`);
      const data = await res.json();
      if (data?.configured && data.firebaseConfig) cfg = data.firebaseConfig;
    } catch (err) {
      initError = `تعذر قراءة إعدادات التطبيق من السيرفر (${err?.message || 'network error'}).`;
      configured = false;
      return false;
    }

    if (!cfg || !cfg.apiKey || !cfg.projectId || !cfg.appId) {
      configured = false;
      return false;
    }

    try {
      await loadFirebaseModules();
      app = fbApp.initializeApp(cfg);
      auth = fbAuth.getAuth(app);
      googleProvider = new fbAuth.GoogleAuthProvider();
      googleProvider.setCustomParameters({ prompt: 'select_account' });
      configured = true;
      await checkRedirectResult();
      return true;
    } catch (err) {
      initError = mapFirebaseError(err);
      configured = false;
      return false;
    }
  })();
  return initPromise;
}

const TasklyAuth = {
  init,
  isConfigured: () => configured,
  getInitError: () => initError,
  getLastAuthError: () => lastAuthError,
  clearLastAuthError: () => setLastAuthError(''),
  getCurrentUser: () => auth?.currentUser || null,
  isRedirectResolved: () => redirectChecked,
  async getIdToken(forceRefresh = false) {
    await init();
    if (!auth?.currentUser) return null;
    return auth.currentUser.getIdToken(forceRefresh === true);
  },
  // Google sign-in: popup first. In Edge the redirect round-trip can lose its
  // stored state (tracking prevention blocks the firebaseapp.com storage), and
  // the user lands back on the login page. A popup runs in the top-level page,
  // so it keeps its state. The full-page redirect stays as the second choice
  // for browsers that block the popup.
  async loginWithGoogle() {
    await init();
    if (!configured || !fbAuth) throw new Error(initError || 'إعدادات Firebase Web غير مفعّلة بعد.');
    setLastAuthError('');
    // Desktop app: Google blocks OAuth inside Electron windows, so the shell
    // opens Google in the system browser (loopback flow) and returns an ID token.
    if (window.tasklyDesktop && typeof window.tasklyDesktop.googleLogin === 'function') {
      try {
        const result = await window.tasklyDesktop.googleLogin();
        const idToken = result && result.idToken;
        if (!idToken) throw new Error('مفيش رد من جوجل. جرّب تاني.');
        const res = await fetch('/api/auth/google/desktop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.customToken) {
          throw new Error(data.error || 'تعذر إكمال تسجيل الدخول بجوجل.');
        }
        const cred = await fbAuth.signInWithCustomToken(auth, data.customToken);
        console.info('[Taskly auth] desktop google signed in:', JSON.stringify({ uid: cred?.user?.uid || null }));
        return cred?.user || null;
      } catch (err) {
        const msg = (err && err.message) || 'تعذر تسجيل الدخول بجوجل.';
        throw new Error(setLastAuthError(msg));
      }
    }
    try {
      const cred = await withTimeout(fbAuth.signInWithPopup(auth, googleProvider), 180000, 'انتهت مهلة نافذة جوجل.');
      console.info('[Taskly auth] google popup signed in:', JSON.stringify({ uid: cred?.user?.uid || null, providerId: cred?.providerId || null, operationType: cred?.operationType || null }));
      return cred?.user || null;
    } catch (err) {
      const code = err?.code || '';
      console.error('[Taskly auth] google popup error:', code || '(no code)', err?.message || '', err);
      const popupImpossible = code === 'auth/popup-blocked'
        || code === 'auth/operation-not-supported-in-this-environment'
        || code === 'auth/web-storage-unsupported'
        || code === 'auth/timeout'
        || code === 'taskly/popup-timeout';
      // Note: 'auth/popup-closed-by-user' is NOT here — that is the person
      // cancelling, so it shows a message instead of a second round-trip.
      if (popupImpossible) {
        console.info('[Taskly auth] popup not possible (' + code + '): using the full-page redirect.');
        markRedirectPending(true);
        try {
          await fbAuth.signInWithRedirect(auth, googleProvider);
          return null;
        } catch (err2) {
          markRedirectPending(false);
          console.error('[Taskly auth] google redirect error:', err2?.code || '(no code)', err2?.message || '', err2);
          throw new Error(setLastAuthError(mapFirebaseError(err2)));
        }
      }
      throw new Error(setLastAuthError(mapFirebaseError(err)));
    }
  },
  async loginWithGoogleRedirect() {
    return TasklyAuth.loginWithGoogle();
  },
  getRedirectResult: checkRedirectResult,
  async loginWithEmail(email, password) {
    await init();
    if (!configured || !fbAuth) throw new Error(initError || 'إعدادات Firebase Web غير مفعّلة بعد.');
    try {
      const cred = await fbAuth.signInWithEmailAndPassword(auth, email, password);
      return cred.user;
    } catch (err) {
      throw new Error(mapFirebaseError(err));
    }
  },
  async registerWithEmail({ email, password, displayName }) {
    await init();
    if (!configured || !fbAuth) throw new Error(initError || 'إعدادات Firebase Web غير مفعّلة بعد.');
    try {
      const cred = await fbAuth.createUserWithEmailAndPassword(auth, email, password);
      if (displayName) {
        await fbAuth.updateProfile(cred.user, { displayName });
      }
      return cred.user;
    } catch (err) {
      throw new Error(mapFirebaseError(err));
    }
  },
  async resetPassword(email) {
    await init();
    if (!configured || !fbAuth) throw new Error(initError || 'إعدادات Firebase Web غير مفعّلة بعد.');
    try {
      await fbAuth.sendPasswordResetEmail(auth, email);
    } catch (err) {
      throw new Error(mapFirebaseError(err));
    }
  },
  async updateFirebaseProfile({ displayName, photoURL }) {
    if (!auth?.currentUser || !fbAuth) return;
    await fbAuth.updateProfile(auth.currentUser, {
      ...(displayName !== undefined ? { displayName } : {}),
      ...(photoURL !== undefined ? { photoURL } : {})
    });
  },
  async logout() {
    if (auth && fbAuth) await fbAuth.signOut(auth);
  },
  onAuthChanged(cb) {
    if (!auth || !fbAuth) {
      cb(null);
      return () => {};
    }
    return fbAuth.onAuthStateChanged(auth, cb);
  }
};

window.TasklyAuth = TasklyAuth;
if (typeof window.__resolveTasklyAuth === 'function') {
  window.__resolveTasklyAuth(TasklyAuth);
}
window.dispatchEvent(new CustomEvent('taskly:auth-ready', { detail: TasklyAuth }));
