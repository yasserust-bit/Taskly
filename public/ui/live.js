'use strict';

/* ============================================================
   TasklyLive · real audio-to-audio with Gemini Live.
   The browser gets a short-lived token from /api/ai/voice/token,
   opens BidiGenerateContentConstrained, sends 16 kHz mono PCM
   from the mic and plays the 24 kHz PCM that comes back.
   Server-side VAD waits for a clear silence before replying, and
   intentional barge-in stops the model audio. Every connection
   gets a brand-new single-use token. The voice session exposes the
   same registry tools as the chat agent (tasks, subjects, calendar)
   through Live function calling; writes still need user approval.
   Text replies go through speakText(): the same Live session
   speaks them with the same voice. There is no browser voice.
   API: window.TasklyLive
        supported() start(opts) stop() active() speaking()
        speakText(text) stopSpeak()
   ============================================================ */
(function () {
  const UI = window.TasklyUI;

  /* One place to change the voice and the model. */
  const VOICE = 'Kore';                 // Kore or Charon suit Arabic
  const MODEL = 'gemini-3.8-live';
  const LANGUAGE = 'ar-EG';
  const WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
  const IN_RATE = 16000;
  const OUT_RATE = 24000;
  const MAX_RECONNECT = 3;
  const SILENCE_MS = 1500;              // wait for a clear pause before replying
  const PREFIX_PADDING_MS = 400;        // keep the start of the sentence

  /* Mic capture worklet: buffers 2048 samples, then posts a copy.
     Replaces the deprecated ScriptProcessorNode when available. */
  const MIC_WORKLET_SRC = `
    class TasklyMicProcessor extends AudioWorkletProcessor {
      constructor() {
        super();
        this.buf = new Float32Array(2048);
        this.len = 0;
      }
      process(inputs) {
        const ch = inputs[0] && inputs[0][0];
        if (ch) {
          let i = 0;
          while (i < ch.length) {
            const n = Math.min(ch.length - i, 2048 - this.len);
            this.buf.set(ch.subarray(i, i + n), this.len);
            this.len += n;
            i += n;
            if (this.len >= 2048) {
              this.port.postMessage(this.buf.slice(0));
              this.len = 0;
            }
          }
        }
        return true;
      }
    }
    registerProcessor('taskly-mic', TasklyMicProcessor);
  `;

  /* Tool declarations for Gemini Live. Names and arguments match the
     server agent registry 1:1, so every call runs through the same gate. */
  const VOICE_FUNCTIONS = [
    {
      name: 'list_subjects',
      description: 'يقرأ المواد الدراسية المسجلة للطالب مع عدد المهام المفتوحة لكل مادة.',
      parameters: { type: 'OBJECT', properties: { limit: { type: 'INTEGER', description: 'الحد الأقصى للنتائج' } } }
    },
    {
      name: 'list_tasks',
      description: 'يقرأ مهام الطالب مع حالتها وموعدها وأهميتها.',
      parameters: {
        type: 'OBJECT',
        properties: {
          status: { type: 'STRING', enum: ['open', 'done', 'all'] },
          subjectId: { type: 'STRING', nullable: true },
          dueWithinDays: { type: 'INTEGER' },
          limit: { type: 'INTEGER' }
        }
      }
    },
    {
      name: 'get_schedule',
      description: 'يقرأ جدول المواعيد والأحداث القادمة خلال عدد أيام من اليوم.',
      parameters: { type: 'OBJECT', properties: { days: { type: 'INTEGER', description: 'عدد الأيام القادمة، افتراضي 7' } } }
    },
    {
      name: 'create_subject',
      description: 'ينشئ مادة دراسية جديدة. يتطلب موافقة المستخدم قبل التنفيذ.',
      parameters: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING', description: 'اسم المادة' },
          code: { type: 'STRING' },
          teacher: { type: 'STRING' },
          weekly: { type: 'INTEGER' },
          isHeavy: { type: 'BOOLEAN' }
        },
        required: ['name']
      }
    },
    {
      name: 'create_task',
      description: 'ينشئ مهمة جديدة، ويمكن ربطها بمادة. يتطلب موافقة المستخدم قبل التنفيذ.',
      parameters: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING', description: 'عنوان المهمة' },
          subjectId: { type: 'STRING', nullable: true },
          due: { type: 'STRING', description: 'التاريخ بصيغة YYYY-MM-DD' },
          importance: { type: 'INTEGER', description: 'الأهمية من 1 إلى 3' },
          est: { type: 'INTEGER', description: 'الوقت المتوقع بالدقائق' },
          notes: { type: 'STRING' }
        },
        required: ['title']
      }
    },
    {
      name: 'update_task',
      description: 'يعدّل مهمة موجودة. يتطلب موافقة المستخدم قبل التنفيذ.',
      parameters: {
        type: 'OBJECT',
        properties: {
          taskId: { type: 'STRING' },
          title: { type: 'STRING' },
          due: { type: 'STRING', description: 'التاريخ بصيغة YYYY-MM-DD' },
          notes: { type: 'STRING' },
          subjectId: { type: 'STRING', nullable: true },
          importance: { type: 'INTEGER' },
          est: { type: 'INTEGER' }
        },
        required: ['taskId']
      }
    },
    {
      name: 'complete_task',
      description: 'يحدد مهمة كمنجزة. يتطلب موافقة المستخدم قبل التنفيذ.',
      parameters: {
        type: 'OBJECT',
        properties: { taskId: { type: 'STRING' } },
        required: ['taskId']
      }
    },
    {
      name: 'create_calendar_event',
      description: 'ينشئ موعدًا أو حصة في التقويم. يتطلب موافقة المستخدم قبل التنفيذ.',
      parameters: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          date: { type: 'STRING', description: 'التاريخ بصيغة YYYY-MM-DD' },
          time: { type: 'STRING', description: 'وقت البداية HH:MM' },
          end: { type: 'STRING', description: 'وقت النهاية HH:MM' },
          type: { type: 'STRING', description: 'lecture أو study أو exam أو other' },
          subjectId: { type: 'STRING', nullable: true }
        },
        required: ['title', 'date']
      }
    },
    {
      name: 'add_study_session',
      description: 'يسجل جلسة مذاكرة بالدقائق. يتطلب موافقة المستخدم قبل التنفيذ.',
      parameters: {
        type: 'OBJECT',
        properties: {
          minutes: { type: 'INTEGER' },
          subjectId: { type: 'STRING', nullable: true }
        },
        required: ['minutes']
      }
    },
    {
      name: 'create_goal',
      description: 'ينشئ هدفًا يوميًا. يتطلب موافقة المستخدم قبل التنفيذ.',
      parameters: {
        type: 'OBJECT',
        properties: {
          text: { type: 'STRING' },
          date: { type: 'STRING', description: 'التاريخ بصيغة YYYY-MM-DD' }
        },
        required: ['text']
      }
    }
  ];

  let ws = null;
  let tokenExpiresAt = 0;
  let outCtx = null;
  let nextAt = 0;
  let micStream = null;
  let micCtx = null;
  let micNode = null;
  let micSink = null;
  let workletUrl = '';
  let resumableHandle = '';
  let running = false;
  let speakingFlag = false;
  let micGated = true;
  let turnDone = true;
  let reconnectTries = 0;
  let setupDone = false;
  let levelTimer = null;
  let opts = {};
  let sentFirstChunk = false;
  let firstOutFrame = false;
  let stage = 'idle';
  let lastError = '';
  let pendingSpeak = null; // { resolve, timer } while speakText() plays
  let firstFrameLogged = false;
  let gen = 0;             // bumped on every teardown; stale sockets are ignored
  let reconnectTimer = null;
  let toolBusy = false;    // mic stays gated while a tool call/approval runs
  const sources = new Set(); // scheduled output buffers (for barge-in stop)
  // Small, read-only counters for the browser check. No user data leaves here.
  const dbg = { frames: 0, outFrames: 0, micRate: 0, peak: 0, heard: [], said: [], errors: [] };

  const log = (msg) => console.info('[Taskly live] ' + msg);

  function setState(s) {
    try { UI?.setCompanionState(s); } catch (_) { /* no UI */ }
  }
  function setLevel(v) {
    try { UI?.setCompanionLevel(v); } catch (_) { /* no UI */ }
  }

  /* ---------- audio helpers ---------- */

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(view) {
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    let out = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(out);
  }

  function int16FromFloat(f32) {
    const i16 = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) {
      const s = Math.max(-1, Math.min(1, f32[i]));
      i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return i16;
  }

  function downsample(input, from, to) {
    if (from === to) return input;
    const ratio = from / to;
    const length = Math.floor(input.length / ratio);
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = start; j < end; j++) sum += input[j];
      out[i] = sum / Math.max(1, end - start);
    }
    return out;
  }

  function levelFrom(i16) {
    let sum = 0;
    for (let i = 0; i < i16.length; i += 4) sum += Math.abs(i16[i]);
    return Math.min(1, (sum / Math.max(1, i16.length / 4)) / 2600);
  }

  /* ---------- output ---------- */

  function ensureOut() {
    if (outCtx && outCtx.state !== 'closed') return outCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw new Error('no AudioContext');
    outCtx = new Ctx({ sampleRate: OUT_RATE });
    nextAt = 0;
    return outCtx;
  }

  function stopAudio() {
    for (const src of Array.from(sources)) {
      try { src.onended = null; src.stop(); } catch (_) { /* already ended */ }
      try { src.disconnect(); } catch (_) { /* gone */ }
    }
    sources.clear();
    nextAt = 0;
    speakingFlag = false;
    document.body.classList.remove('dock-speaking');
    setLevel(0);
  }

  function playPcm(b64) {
    let bytes;
    try { bytes = b64ToBytes(b64); } catch (_) { return; }
    if (bytes.length < 2) return;
    // 16-bit little-endian mono at 24 kHz
    const i16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
    dbg.outFrames++;
    if (!firstOutFrame) {
      firstOutFrame = true;
      log('first audio out (' + i16.length + ' samples @ ' + OUT_RATE + ' Hz)');
    }
    const ctx = ensureOut();
    if (ctx.state === 'suspended') {
      log('audio context is suspended — resume requested');
      ctx.resume().catch(() => { /* blocked by browser autoplay */ });
    }
    const buf = ctx.createBuffer(1, i16.length, OUT_RATE);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < i16.length; i++) ch[i] = i16[i] / 0x8000;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const at = Math.max(ctx.currentTime + 0.04, nextAt);
    src.start(at);
    nextAt = at + buf.duration;
    sources.add(src);

    if (!speakingFlag) {
      speakingFlag = true;
      setState('speaking');
      document.body.classList.add('dock-speaking');
    }
    const lvl = levelFrom(i16);
    setLevel(lvl);
    clearTimeout(levelTimer);
    levelTimer = setTimeout(() => setLevel(0), 140);
    src.onended = () => {
      sources.delete(src);
      if (!sources.size && nextAt - ctx.currentTime < 0.08) endSpeech();
    };
  }

  function speakDone(ok) {
    const p = pendingSpeak;
    pendingSpeak = null;
    if (!p) return;
    clearTimeout(p.timer);
    p.resolve(!!ok);
  }

  function sendTextTurn(text) {
    micGated = true;
    turnDone = false;
    if (!speakingFlag && running) setState('speaking');
    send({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text: `قول فقط هذا النص بصوتك وبنفس الكلمات بدون أي إضافة: ${text}` }] }],
        turnComplete: true
      }
    });
  }

  function endSpeech() {
    if (!speakingFlag) return;
    speakingFlag = false;
    document.body.classList.remove('dock-speaking');
    setLevel(0);
    if (running && !micGated) setState('listening');
  }

  /* ---------- mic ---------- */

  function ensureMic() {
    if (micStream) return Promise.resolve();
    return startMic();
  }

  function resumeMic() {
    if (!running || toolBusy) return;
    ensureMic().then(() => {
      if (!running || toolBusy) return;
      micGated = false;
      setState('listening');
    }).catch((err) => log('mic error: ' + (err && err.message || err)));
  }

  function pauseMic() {
    micGated = true;
    if (running) setState('thinking');
  }

  function sendMicChunk(input) {
    if (!running || micGated) return;
    const sock = ws;
    if (!sock || sock.readyState !== WebSocket.OPEN) return;
    if (!micCtx) return;
    const down = downsample(input, micCtx.sampleRate, IN_RATE);
    const pcm = int16FromFloat(down);
    try {
      sock.send(JSON.stringify({
        realtimeInput: { audio: { data: bytesToB64(pcm), mimeType: 'audio/pcm;rate=16000' } }
      }));
    } catch (_) { return; }
    dbg.frames++;
    if (!sentFirstChunk) { sentFirstChunk = true; log('first audio in (' + pcm.length + ' samples, mic ' + dbg.micRate + ' Hz)'); }
    let peak = 0;
    for (let i = 0; i < pcm.length; i += 8) peak = Math.max(peak, Math.abs(pcm[i]));
    dbg.peak = Math.max(dbg.peak || 0, peak);
  }

  async function startMic() {
    if (micStream) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('no getUserMedia');
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    const Ctx = window.AudioContext || window.webkitAudioContext;
    micCtx = new Ctx();
    if (micCtx.state === 'suspended') { try { await micCtx.resume(); } catch (_) { /* no gesture */ } }
    dbg.micRate = micCtx.sampleRate;
    log('mic ready at ' + micCtx.sampleRate + ' Hz');
    const source = micCtx.createMediaStreamSource(micStream);
    micSink = micCtx.createGain();
    micSink.gain.value = 0;                   // process, never echo the mic
    micNode = null;

    if (micCtx.audioWorklet && window.AudioWorkletNode && window.Blob && window.URL) {
      try {
        workletUrl = URL.createObjectURL(new Blob([MIC_WORKLET_SRC], { type: 'application/javascript' }));
        await micCtx.audioWorklet.addModule(workletUrl);
        const node = new AudioWorkletNode(micCtx, 'taskly-mic', {
          numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1
        });
        node.port.onmessage = (e) => sendMicChunk(e.data);
        micNode = node;
        log('mic capture: AudioWorklet');
      } catch (err) {
        if (workletUrl) { try { URL.revokeObjectURL(workletUrl); } catch (_) { /* gone */ } workletUrl = ''; }
        micNode = null;
        log('worklet unavailable (' + (err && err.message || err) + ') — fallback');
      }
    }
    if (!micNode) {
      const sp = micCtx.createScriptProcessor(2048, 1, 1);
      sp.onaudioprocess = (e) => sendMicChunk(e.inputBuffer.getChannelData(0));
      micNode = sp;
    }
    source.connect(micNode);
    micNode.connect(micSink);
    micSink.connect(micCtx.destination);
  }

  function stopMic() {
    if (micNode) {
      try {
        if (micNode.port) micNode.port.onmessage = null;
        if (micNode.onaudioprocess !== undefined) micNode.onaudioprocess = null;
        micNode.disconnect();
      } catch (_) { /* gone */ }
      micNode = null;
    }
    if (micSink) { try { micSink.disconnect(); } catch (_) { /* gone */ } micSink = null; }
    if (micStream) {
      micStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) { /* gone */ } });
      micStream = null;
    }
    if (workletUrl) { try { URL.revokeObjectURL(workletUrl); } catch (_) { /* gone */ } workletUrl = ''; }
    if (micCtx && micCtx.state !== 'closed') { try { micCtx.close(); } catch (_) { /* gone */ } }
    micCtx = null;
  }

  /* ---------- setup message ---------- */

  function setupMessage() {
    const userName = String(opts.name || '').trim() || 'ياسر';
    const today = new Date().toISOString().slice(0, 10);
    const instruction = [
      'أنت Taskly، رفيق مذاكرة مصري، ودود وخفيف وطبيعي.',
      `بتتكلم مع ${userName} بالعربي المصري.`,
      'ردودك قصيرة وواضحة، صوتك هادي ومشجع. ساعده في تنظيم يومه ومذاكرته.',
      `تاريخ اليوم هو ${today}. احسب التواريخ النسبية (النهارده، بكرة، يوم كذا) من التاريخ ده بصيغة YYYY-MM-DD.`,
      'لو المستخدم قال كلمات زي "يعني" أو "امم" أو سكت ثانية، ده مش معناه إنه خلص كلامه؛ استنى يكمل.',
      'عندك أدوات للمهام والمواد والتقويم. لو المستخدم قال إنه أخد درس أو عايز يضيف مادة أو مهمة أو حصة أو موعد، استخدم الأدوات المناسبة فورًا.',
      'قبل الإضافة: لو فيه مادة بنفس الاسم استخدمها؛ لو مفيش، أنشئ المادة أولًا وبعدين ضيف المهمة أو الموعد عليها.',
      'لو المستخدم قال "أخدت ميكانكس الدرس الأول" اعمل مهمة مذاكرة للدرس الأول على مادة ميكانكس، ولو المادة مش موجودة أنشئها الأول.',
      'لو المستخدم قال "عندي حصة يوم كذا" ضيفها في التقويم كموعد بالتاريخ والوقت المناسبين.',
      'كل خطوة كتابية بتظهر للمستخدم بطاقة موافقة قبل التنفيذ؛ لو رفض، قول إنك فهمت ومش هتعملها.',
      'ما تقرأش رموز أو ماركداون. متقولش أرقام معرفات.'
    ].join(' ');
    const config = {
      responseModalities: ['AUDIO'],
      speechConfig: {
        languageCode: LANGUAGE,
        voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } }
      }
    };
    const setup = {
      model: `models/${MODEL}`,
      generationConfig: config,
      systemInstruction: { parts: [{ text: instruction }] },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      contextWindowCompression: { slidingWindow: {} },
      // Wait for a clear pause before replying; intentional speech still
      // interrupts the model (barge-in).
      realtimeInputConfig: {
        automaticActivityDetection: {
          disabled: false,
          startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
          endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
          prefixPaddingMs: PREFIX_PADDING_MS,
          silenceDurationMs: SILENCE_MS
        },
        activityHandling: 'START_OF_ACTIVITY_INTERRUPTS'
      }
    };
    if (!opts.once) setup.tools = [{ functionDeclarations: VOICE_FUNCTIONS }];
    if (resumableHandle) setup.sessionResumption = { handle: resumableHandle };
    else setup.sessionResumption = {};
    return { setup };
  }

  /* ---------- token ---------- */

  // Every socket needs its own token: "uses: 1" and a 1-minute window to
  // open a new session. Never reuse a token for a second connection.
  async function fetchFreshToken() {
    stage = 'token';
    log('token: requesting a fresh token from /api/ai/voice/token (provider=gemini)');
    try {
      const auth = window.TasklyAuth;
      const idToken = auth ? await auth.getIdToken() : null;
      const res = await fetch('/api/ai/voice/token', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, idToken ? { Authorization: 'Bearer ' + idToken } : {}),
        body: JSON.stringify({ provider: 'gemini' })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) throw new Error((data && data.error) || ('token HTTP ' + res.status));
      const expiresAt = Date.parse(data.expiresAt || '') || (Date.now() + 20 * 60000);
      const openBy = Date.parse(data.newSessionExpiresAt || '') || (Date.now() + 60000);
      if (data.model) opts.model = data.model;
      return { token: data.token, expiresAt, openBy };
    } catch (err) {
      log('token error: ' + (err && err.message || err));
      throw err;
    }
  }

  /* ---------- authenticated calls for voice tools ---------- */

  async function authedFetch(path, init = {}) {
    const auth = window.TasklyAuth;
    let idToken = null;
    try { idToken = auth ? await auth.getIdToken() : null; } catch (_) { /* no auth */ }
    const headers = Object.assign(
      { 'Content-Type': 'application/json' },
      idToken ? { Authorization: 'Bearer ' + idToken } : {},
      init.headers || {}
    );
    return fetch(path, Object.assign({}, init, { headers }));
  }

  async function refreshScreens() {
    try {
      if (typeof window.syncSessionFromServer === 'function') await window.syncSessionFromServer();
      if (typeof window.render === 'function') window.render();
    } catch (_) { /* a failed refresh must not hide a real write result */ }
  }

  async function askApproval(step) {
    const C = window.TasklyCompanion;
    if (C && typeof C.askApproval === 'function') return C.askApproval(step);
    return false;
  }

  async function runToolCall(call, myGen) {
    const name = String(call.name || '');
    const args = call.args && typeof call.args === 'object' ? call.args : {};
    log('tool call: ' + name + ' ' + JSON.stringify(args).slice(0, 160));
    try {
      if (!name) return { ok: false, error: 'missing tool name' };
      const res = await authedFetch('/api/agent/tools/call', {
        method: 'POST',
        body: JSON.stringify({ toolId: name, args })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      if (data.status === 'awaiting_approval') {
        if (myGen !== gen || !running) return { ok: false, error: 'session closed' };
        const ok = await askApproval({
          toolId: data.toolId || name,
          explanation: data.explanation || data.toolName || name,
          arguments: data.arguments || args
        });
        if (myGen !== gen || !running) return { ok: false, error: 'session closed' };
        if (!ok) {
          await authedFetch('/api/agent/approvals/' + encodeURIComponent(data.stepId) + '/reject', {
            method: 'POST',
            body: JSON.stringify({ runId: data.runId, stepId: data.stepId })
          }).catch(() => {});
          log('tool rejected by user: ' + name);
          return { ok: false, rejected: true, message: 'المستخدم رفض العملية.' };
        }
        const ap = await authedFetch('/api/agent/approvals', {
          method: 'POST',
          body: JSON.stringify({ runId: data.runId, stepId: data.stepId })
        });
        const apr = await ap.json().catch(() => ({}));
        if (!ap.ok) throw new Error(apr.error || ('approval HTTP ' + ap.status));
        const done = await authedFetch('/api/agent/approvals/' + encodeURIComponent(apr.approvalId) + '/approve', {
          method: 'POST',
          body: JSON.stringify({ runId: data.runId, stepId: data.stepId, token: apr.token })
        });
        const out = await done.json().catch(() => ({}));
        if (!done.ok) throw new Error(out.error || ('approve HTTP ' + done.status));
        if (out.status === 'succeeded') await refreshScreens();
        log('tool approved: ' + name + ' → ' + out.status);
        return { ok: out.status === 'succeeded', status: out.status, output: out.output || {}, verified: out.verification?.verified === true };
      }
      if (data.status === 'succeeded') await refreshScreens();
      log('tool done: ' + name + ' → ' + data.status);
      return { ok: data.status === 'succeeded', status: data.status, output: data.output || {}, verified: data.verification?.verified === true };
    } catch (err) {
      const msg = String(err && err.message || err);
      log('tool error (' + name + '): ' + msg);
      return { ok: false, error: msg };
    }
  }

  async function handleToolCall(msg, myGen) {
    const calls = Array.isArray(msg.functionCalls) ? msg.functionCalls : [];
    if (!calls.length) return;
    toolBusy = true;
    micGated = true;
    if (running) setState('thinking');
    const responses = [];
    for (const call of calls) {
      const result = await runToolCall(call, myGen);
      responses.push({ id: call.id, name: call.name, response: { result } });
    }
    toolBusy = false;
    if (myGen !== gen || !running) return;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    send({ toolResponse: { functionResponses: responses } });
    log('tool response sent (' + responses.length + ')');
    resumeMic();
  }

  /* ---------- socket ---------- */

  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }

  function open(tok, myGen) {
    if (!tok) return Promise.reject(new Error('missing token'));
    return new Promise((resolve, reject) => {
      const sock = new WebSocket(`${WS_BASE}?access_token=${encodeURIComponent(tok)}`);
      ws = sock;
      let settled = false;
      let timer = null;
      const alive = () => myGen === gen && ws === sock;
      const detach = () => {
        try { sock.onopen = null; sock.onmessage = null; sock.onclose = null; sock.onerror = null; } catch (_) { /* gone */ }
      };
      const cleanup = () => { if (timer) { clearTimeout(timer); timer = null; } };
      const fail = (err) => {
        cleanup();
        if (settled) return;
        settled = true;
        if (ws === sock) ws = null;
        detach();
        try { sock.close(); } catch (_) { /* gone */ }
        reject(err instanceof Error ? err : new Error(String(err)));
      };
      const ok = () => {
        cleanup();
        if (settled) return;
        settled = true;
        resolve();
      };
      timer = setTimeout(() => fail(new Error('setup timeout')), 12000);

      sock.onopen = () => {
        if (!alive()) { detach(); try { sock.close(); } catch (_) { /* gone */ } return; }
        stage = 'socket';
        log('socket open — sending setup (model ' + (opts.model || MODEL) + ', voice ' + VOICE + ')');
        sock.send(JSON.stringify(setupMessage()));
      };
      sock.onmessage = async (event) => {
        if (!alive()) return;
        // Live sends binary frames; the browser gives a Blob (or ArrayBuffer).
        let msg;
        try {
          const data = event.data;
          const text = typeof data === 'string' ? data
            : data instanceof Blob ? await data.text()
            : new TextDecoder().decode(data);
          if (!alive()) return;
          if (!firstFrameLogged) {
            firstFrameLogged = true;
            log('first frame from server (' + text.length + ' chars): ' + text.replace(/\s+/g, ' ').slice(0, 90));
          }
          msg = JSON.parse(text);
        } catch (err) {
          log('frame parse error: ' + (err && err.message || err));
          return;
        }
        if (msg.setupComplete) {
          setupDone = true;
          reconnectTries = 0;
          log('setup complete · audio=' + (outCtx ? outCtx.state : 'none'));
          cleanup();
          if (opts.once && opts.text) {
            log('text turn: speaking via Live');
            sendTextTurn(opts.text);
          } else if (opts.greet && !opts.greeted) {
            opts.greeted = true;
            turnDone = false;
            micGated = true;
            setState('speaking');
            send({
              clientContent: {
                turns: [{ role: 'user', parts: [{ text: `قول فقط هذه التحية بصوتك وبنفس الكلمات: ${opts.greeting}` }] }],
                turnComplete: true
              }
            });
          } else {
            ensureMic().then(resumeMic).catch((err) => {
              log('mic error: ' + (err && err.message || err));
              fail(err);
            });
          }
          ok();
          return;
        }
        if (msg.serverContent) onServerContent(msg.serverContent);
        if (msg.toolCall) { handleToolCall(msg.toolCall, myGen); return; }
        if (msg.toolCallCancellation) { log('tool call cancelled by server'); return; }
        if (msg.sessionResumptionUpdate) {
          const u = msg.sessionResumptionUpdate;
          if (u.resumable && u.newHandle) resumableHandle = u.newHandle;
        }
        if (msg.goAway) {
          log('goAway: ' + (msg.goAway.timeLeft || '') + ' — reconnect');
          if (ws === sock) ws = null;
          detach();
          try { sock.close(); } catch (_) { /* gone */ }
          reconnectSoon(myGen);
          return;
        }
        if (msg.error) {
          log('server error: ' + JSON.stringify(msg.error).slice(0, 400));
          fail(new Error('server error'));
        }
      };
      sock.onclose = (e) => {
        const wasAlive = alive();
        if (ws === sock) ws = null;
        cleanup();
        log('socket closed code=' + e.code + ' reason=' + (e.reason || '(none)') + ' clean=' + e.wasClean + (setupDone ? '' : ' (before setup complete)'));
        if (!settled) {
          detach();
          fail(new Error('closed ' + e.code));
          return;
        }
        if (wasAlive && running) reconnectSoon(myGen);
      };
      sock.onerror = () => {
        if (!alive()) return;
        log('socket error');
        if (!settled) fail(new Error('socket error'));
      };
    });
  }

  function onServerContent(sc) {
    if (sc.interrupted) {
      // User barged in: stop the queued audio at once and keep listening.
      stopAudio();
      turnDone = true;
      if (running && !opts.once) {
        micGated = false;
        setState('listening');
      }
    }
    if (sc.modelTurn?.parts) {
      for (const part of sc.modelTurn.parts) {
        if (part.inlineData?.data) playPcm(part.inlineData.data);
        // Text parts are ignored: the voice is the interface here.
      }
    }
    if (sc.inputTranscription?.text) dbg.heard.push(String(sc.inputTranscription.text).slice(0, 120));
    if (sc.outputTranscription?.text) dbg.said.push(String(sc.outputTranscription.text).slice(0, 120));
    if (sc.turnComplete) {
      turnDone = true;
      const wait = Math.max(0, nextAt - (outCtx ? outCtx.currentTime : 0));
      setTimeout(() => {
        speakingFlag = false;
        document.body.classList.remove('dock-speaking');
        setLevel(0);
        if (opts.once) {
          running = false;
          speakDone(true);
          teardown();
          setState('idle');
          return;
        }
        if (running && !toolBusy) resumeMic();
        if (pendingSpeak) speakDone(true);
      }, wait * 1000 + 80);
    }
  }

  function reconnectSoon(myGen) {
    if (!running || myGen !== gen) return;
    if (reconnectTimer) return;
    if (reconnectTries >= MAX_RECONNECT) {
      log('reconnect limit reached — stop');
      running = false;
      teardown();
      setState('idle');
      opts.onFail?.('reconnect limit');
      return;
    }
    reconnectTries++;
    const delay = 500 * reconnectTries;
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      if (!running || myGen !== gen) return;
      try {
        const tk = await fetchFreshToken();
        if (!running || myGen !== gen) return;
        tokenExpiresAt = tk.expiresAt;
        log('token: ok (reconnect), model=' + (opts.model || MODEL) + ', open-session-by=' + new Date(tk.openBy).toISOString());
        await open(tk.token, myGen);
        log('reconnected');
      } catch (err) {
        log('reconnect failed: ' + (err.message || err));
        if (running && myGen === gen) reconnectSoon(myGen);
      }
    }, delay);
  }

  /* ---------- public ---------- */

  function supported() {
    return !!(window.WebSocket && navigator.mediaDevices && (window.AudioContext || window.webkitAudioContext));
  }

  async function start(next) {
    if (running) return true;
    opts = Object.assign({ name: '', greeting: '', greet: false }, next || {});
    running = true;
    lastError = '';
    const myGen = ++gen;
    reconnectTries = 0;
    stage = 'token';
    // Create and resume the audio context right inside the click,
    // before any await, so the browser lets the audio play.
    try {
      ensureOut();
      if (outCtx.state === 'suspended') await outCtx.resume().catch(() => {});
    } catch (_) { /* reported below if it fails */ }
    try {
      const tk = await fetchFreshToken();
      if (myGen !== gen || !running) return false;   // stopped during token fetch
      tokenExpiresAt = tk.expiresAt;
      log('token: ok, model=' + (opts.model || MODEL) + ', expires=' + new Date(tk.expiresAt).toISOString() + ', open-session-by=' + new Date(tk.openBy).toISOString());
      stage = 'audio';
      ensureOut();
      if (outCtx.state === 'suspended') await outCtx.resume().catch(() => {});
      log('audio context ' + outCtx.state);
      stage = 'socket';
      await open(tk.token, myGen);
      if (myGen !== gen || !running) return false;
      log('live session ready');
      return true;
    } catch (err) {
      if (myGen !== gen) return false;               // stale attempt, ignore
      lastError = String(err && err.message || err);
      log('failed at ' + stage + ': ' + lastError);
      dbg.errors.push((stage + ': ' + lastError).slice(0, 160));
      running = false;
      teardown();
      opts.onFail?.(err);
      return false;
    }
  }

  function teardown() {
    gen++;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    speakDone(false);
    const sock = ws;
    ws = null;
    if (sock) {
      try { sock.onopen = null; sock.onmessage = null; sock.onclose = null; sock.onerror = null; } catch (_) { /* gone */ }
      try { sock.close(); } catch (_) { /* gone */ }
    }
    log('teardown' + (setupDone ? '' : ' (before setup completed)'));
    firstOutFrame = false;
    firstFrameLogged = false;
    sentFirstChunk = false;
    stage = 'idle';
    stopAudio();
    stopMic();
    if (outCtx && outCtx.state !== 'closed') { try { outCtx.close(); } catch (_) { /* gone */ } }
    outCtx = null;
    micGated = true;
    toolBusy = false;
    setupDone = false;
    nextAt = 0;
    setState('idle');
  }

  function stop() {
    if (!running) return;
    running = false;
    teardown();
  }

  /* Speak a text line with the Live voice. Uses the open session when there
     is one; otherwise opens a short one-shot session and closes it when the
     audio ends. Resolves true only when the audio was played by Gemini. */
  function speakText(text) {
    const clean = String(text || '').trim();
    if (!clean || !supported()) return Promise.resolve(false);
    if (pendingSpeak) stopSpeak();
    return new Promise((resolve) => {
      const timer = setTimeout(() => stopSpeak(), 60000);
      pendingSpeak = { resolve, timer };
      if (running && ws && ws.readyState === WebSocket.OPEN && setupDone && !opts.once) {
        sendTextTurn(clean);
        return;
      }
      if (running) stop();
      start({ once: true, text: clean }).then((ok) => {
        if (!ok) speakDone(false);
      }).catch(() => speakDone(false));
    });
  }

  function stopSpeak() {
    if (!pendingSpeak) return;
    if (opts.once && running) {
      running = false;
      teardown();
      setState('idle');
      return;
    }
    speakDone(false);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && running) stop();
  });

  window.TasklyLive = {
    supported,
    start,
    stop,
    speakText,
    stopSpeak,
    active: () => running,
    speaking: () => speakingFlag,
    voice: VOICE,
    model: MODEL,
    lastError: () => lastError,
    debug: () => ({ frames: dbg.frames, outFrames: dbg.outFrames, micRate: dbg.micRate, peak: dbg.peak, heard: dbg.heard.slice(-3), said: dbg.said.slice(-3), errors: dbg.errors.slice(-3), stage, lastError, audio: outCtx ? outCtx.state : 'none' })
  };
})();
