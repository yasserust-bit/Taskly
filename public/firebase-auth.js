const FIREBASE_SDK_VERSION = '11.4.0';

let fbApp = null;
let fbAuth = null;
let app = null;
let auth = null;
let googleProvider = null;
let configured = false;
let initError = '';
let initPromise = null;

function mapFirebaseError(err) {
  const code = err?.code || '';
  if (code === 'auth/email-already-in-use') return 'البريد الإلكتروني ده مسجل بالفعل.';
  if (code === 'auth/invalid-email') return 'صيغة البريد الإلكتروني غير صحيحة.';
  if (code === 'auth/weak-password') return 'كلمة المرور لازم تكون 6 أحرف على الأقل.';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  }
  if (code === 'auth/popup-closed-by-user') return 'اتقفلت نافذة تسجيل الدخول بجوجل قبل الإكمال.';
  if (code === 'auth/unauthorized-domain') return 'الدومين ده غير مصرح به في Firebase Auth (أضفه في Authorized Domains).';
  if (code === 'auth/too-many-requests') return 'محاولات كتير في وقت قصير، جرب تاني بعد شوية.';
  return err?.message || 'حدث خطأ في المصادقة.';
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
  getCurrentUser: () => auth?.currentUser || null,
  async getIdToken() {
    await init();
    if (!auth?.currentUser) return null;
    return auth.currentUser.getIdToken();
  },
  async loginWithGoogle() {
    await init();
    if (!configured || !fbAuth) throw new Error(initError || 'إعدادات Firebase Web غير مفعّلة بعد.');
    try {
      const cred = await fbAuth.signInWithPopup(auth, googleProvider);
      return cred.user;
    } catch (err) {
      throw new Error(mapFirebaseError(err));
    }
  },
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
