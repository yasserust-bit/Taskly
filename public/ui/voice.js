'use strict';

/* ============================================================
   TasklyVoice · speech in only. Output goes to Gemini Live.
   In:  Web Speech recognition (ar-EG, English fallback).
   Out: speak(text) sends the text to TasklyLive (Gemini Live,
        model gemini-3.8-live, voice Kore). There is no browser
        voice (no speechSynthesis). If Gemini fails, speak()
        resolves false and nothing is spoken.
   API: window.TasklyVoice
        micSupported() startListening(h) stopListening() listening()
        speak(text) stop(opts) speaking()
        muted() setMute(v) toggleMute()
   ============================================================ */
(function () {
  const UI = window.TasklyUI;
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const MUTE_KEY = 'taskly.voice.muted';

  let muted = readMute();
  let seq = 0;
  let speakingFlag = false;
  let pendingResolve = null;
  let levelTimer = null;

  let rec = null;
  let recActive = false;
  let recHandlers = null;
  let silenceTimer = null;
  let recSent = false;

  const setState = (s) => { try { UI?.setCompanionState(s); } catch (_) {} };
  const getState = () => (UI ? UI.getCompanionState().state : 'idle');
  const setLevel = (v) => { try { UI?.setCompanionLevel(v); } catch (_) {} };

  function readMute() {
    try { return sessionStorage.getItem(MUTE_KEY) === '1'; } catch (_) { return false; }
  }
  function writeMute() {
    try { sessionStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (_) { /* private mode */ }
  }

  /* ---------- text to speak ---------- */

  function plain(text) {
    return String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/[*_#>~|]/g, ' ')
      .replace(/\{[^{}]*\}/g, ' ')
      .replace(/^\s*[-•]\s*/gm, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* ---------- speech out: Gemini Live only ---------- */

  function resolvePending(value) {
    const r = pendingResolve;
    pendingResolve = null;
    if (r) r(value);
  }

  function clearLevel() {
    clearTimeout(levelTimer);
    levelTimer = null;
    setLevel(0);
  }

  function stop(opts = {}) {
    const L = window.TasklyLive;
    const was = speakingFlag || !!(L && L.speaking && L.speaking());
    seq++;
    speakingFlag = false;
    clearLevel();
    resolvePending(false);
    try { L?.stopSpeak?.(); } catch (_) { /* nothing playing */ }
    document.body.classList.remove('dock-speaking');
    if (opts.interrupt && was) {
      setState('interrupted');
      setTimeout(() => {
        if (getState() === 'interrupted') setState(recActive ? 'listening' : 'idle');
      }, 650);
    } else if (was) {
      setState(recActive ? 'listening' : 'idle');
    }
  }

  function speak(text) {
    const clean = plain(text);
    if (muted || !clean) return Promise.resolve(false);
    const L = window.TasklyLive;
    if (!L || typeof L.speakText !== 'function' || !L.supported()) {
      console.info('[Taskly voice] Gemini Live غير متاح — لا يوجد صوت بديل.');
      return Promise.resolve(false);
    }
    if (speakingFlag) stop({ silent: true });

    const my = ++seq;
    speakingFlag = true;
    return new Promise((resolve) => {
      pendingResolve = resolve;
      Promise.resolve(L.speakText(clean.slice(0, 2000))).then((ok) => {
        if (my !== seq) return;
        speakingFlag = false;
        clearLevel();
        document.body.classList.remove('dock-speaking');
        if (getState() === 'speaking') setState(recActive ? 'listening' : 'idle');
        if (!ok) console.info('[Taskly voice] صوت Gemini فشل — بدون صوت.');
        resolvePending(!!ok);
      }).catch(() => {
        if (my !== seq) return;
        speakingFlag = false;
        clearLevel();
        document.body.classList.remove('dock-speaking');
        if (getState() === 'speaking') setState(recActive ? 'listening' : 'idle');
        resolvePending(false);
      });
    });
  }

  /* ---------- speech in ---------- */

  function micSupported() {
    return !!Rec;
  }

  function armSilence() {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => {
      if (recActive) stopListening();
    }, 8000);
  }

  function startListening(handlers = {}) {
    if (!Rec) return false;
    stopListening({ silent: true });
    stop({ silent: true });          // never talk over him
    recHandlers = handlers;
    recSent = false;
    let langTried = false;

    try {
      rec = new Rec();
    } catch (_) {
      handlers.onError?.('unsupported');
      return false;
    }

    rec.lang = 'ar-EG';
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      recActive = true;
      setState('listening');
      handlers.onStart?.();
      armSilence();
    };

    rec.onresult = (e) => {
      armSilence();
      let finalText = '';
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      const live = (finalText + interim).trim();
      if (live) handlers.onPartial?.(live);
      if (finalText.trim() && !recSent) {
        recSent = true;
        stopListening({ silent: true });
        handlers.onFinal?.(finalText.trim());
      }
    };

    rec.onerror = (e) => {
      const code = (e && e.error) || 'recognition_error';
      if (!langTried && (code === 'language-not-supported' || code === 'service-not-allowed')) {
        langTried = true;
        try {
          rec.lang = 'en-US';
          rec.start();
          return;
        } catch (_) { /* fall through to the error */ }
      }
      handlers.onError?.(code);
      stopListening();
    };

    rec.onend = () => {
      recActive = false;
      clearTimeout(silenceTimer);
      const had = recSent;
      rec = null;
      if (!had) {
        handlers.onEnd?.();
        if (getState() === 'listening') setState('idle');
      }
    };

    try {
      rec.start();
      return true;
    } catch (_) {
      rec = null;
      recActive = false;
      handlers.onError?.('start_failed');
      return false;
    }
  }

  function stopListening(opts = {}) {
    clearTimeout(silenceTimer);
    const was = recActive;
    recActive = false;
    if (rec) {
      rec.onresult = null;
      rec.onend = null;
      rec.onerror = null;
      try { rec.stop(); } catch (_) { try { rec.abort(); } catch (_) { /* gone */ } }
      rec = null;
    }
    if (was && !opts.silent && getState() === 'listening') setState('idle');
  }

  /* ---------- mute ---------- */

  function setMute(next) {
    muted = !!next;
    writeMute();
    if (muted) stop({ silent: true });
    return muted;
  }

  function toggleMute() {
    return setMute(!muted);
  }

  /* ---------- tab hidden: stop, never leave audio running ---------- */

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopListening({ silent: true });
      stop({ silent: true });
    }
  });

  window.TasklyVoice = {
    micSupported,
    startListening,
    stopListening,
    listening: () => recActive,
    speak,
    stop,
    speaking: () => speakingFlag,
    muted: () => muted,
    setMute,
    toggleMute,
    voices: () => [],
    cleanForSpeech: plain
  };
})();
