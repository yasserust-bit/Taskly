'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tasklyDesktop', {
  isDesktop: true,
  // Opens Google sign-in in the system browser and returns a Google ID token.
  googleLogin: async () => {
    try {
      return await ipcRenderer.invoke('taskly:google-login');
    } catch (err) {
      const text = String((err && err.message) || err || '');
      const clean = text.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
      throw new Error(clean || 'تعذر تسجيل الدخول بجوجل.');
    }
  }
});
