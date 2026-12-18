'use strict';

/* ============================================================
   One companion face.
   There is one <taskly-orb> element. It sits in the hero until
   the hero face leaves the viewport, then the same element moves
   to the small dock at the bottom (and back on scroll up).
   Chat (messages, input, mic, approvals) exists only inside the
   "المساعد AI" page host. Clicking a face never opens a panel.
   API: window.TasklyCompanion
        show() hide() sync({name}) setRoute(r) activate()
        say(lines, ms) puzzled(line) express(state, ms)
   ============================================================ */
(function () {
  const I = window.TasklyIcons || { svg: () => '' };
  const UI = window.TasklyUI;
  const V = () => window.TasklyVoice;

  const IDLE_SLEEPY_MS = 75000;
  const GREETING_MS = 6500;
  const DOCK_BOTTOM = 70;
  const HERO_BACK = 180;

  let root, dockFace, bubble, orb, strip, input, micBtn, stopBtn, muteBtn, liveEl, noticeEl;
  let name = '';
  let docked = false;
  let greetShown = false;
  let spokenGreet = false;
  let wantShow = false;
  let micOn = false;
  let route = '';
  let pendingText = '';
  let greetTimer = null;
  let bubbleTimer = null;
  let sleepyTimer = null;
  let expressTimer = null;
  let noticeTimer = null;
  let scrollTick = 0;
  let lastActivate = 0;
  let pendingApproval = null;

  const $ = (id) => document.getElementById(id);
  const reduce = () => {
    try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; }
  };

  /* ---------- build ---------- */

  function build() {
    if (root) return;

    root = document.createElement('div');
    root.id = 'dock';
    root.hidden = true;
    root.setAttribute('data-docked', '0');
    root.innerHTML = `<button class="dock-face" id="dockFace" type="button" aria-label="اتكلم مع Taskly"></button>`;
    document.body.appendChild(root);
    dockFace = $('dockFace');

    bubble = document.createElement('div');
    bubble.id = 'faceBubble';
    bubble.className = 'dock-bubble';
    bubble.setAttribute('role', 'status');
    bubble.setAttribute('aria-live', 'polite');
    document.body.appendChild(bubble);

    orb = document.createElement('taskly-orb');
    orb.id = 'faceOrb';
    orb.setAttribute('state', 'idle');

    buildStrip();

    dockFace.addEventListener('click', activate);
    orb.addEventListener('click', activate);
    stopBtn.addEventListener('click', () => V()?.stop({ interrupt: true }));
    muteBtn.addEventListener('click', () => paintMute(V() ? V().toggleMute() : false));
    micBtn?.addEventListener('click', () => {
      if (micOn) stopMic();
      else beginListening('chat');
    });

    paintMute(V() ? V().muted() : false);
    syncControls();
    if (wantShow) doShow();
    placeFace(false);
  }

  function buildStrip() {
    const canMic = !!(V() && V().micSupported());
    strip = document.createElement('section');
    strip.className = 'dock-strip';
    strip.setAttribute('aria-label', 'محادثة المساعد');
    strip.innerHTML = `
      <div class="dock-strip-top">
        <span class="dock-status">
          <i></i><span id="dockStatusText">Taskly</span>
          <span class="dock-live" id="dockLive" hidden aria-hidden="true"><b></b><b></b><b></b><b></b></span>
        </span>
        <div class="dock-actions">
          <button class="dock-icon" id="dockMute" type="button" aria-label="كتم الصوت" aria-pressed="false">${I.svg('volume', 16)}</button>
          <button class="dock-icon" id="dockStop" type="button" aria-label="إيقاف الكلام" disabled>${I.svg('stop', 15)}</button>
        </div>
      </div>
      <div class="dock-msgs" id="ag-msgs" role="log" aria-live="polite"></div>
      <div class="dock-notice" id="dockNotice" role="status" hidden></div>
      <form class="dock-input" id="ag-form" autocomplete="off">
        <input id="ag-input" type="text" placeholder="اكتب طلبك..." aria-label="رسالتك إلى Taskly" autocomplete="off">
        ${canMic ? `<button class="dock-mic" id="ag-mic" type="button" aria-label="ابدأ الاستماع" aria-pressed="false">${I.svg('mic', 17)}</button>` : ''}
        <button id="ag-send" type="submit" aria-label="إرسال">${I.svg('send', 17)}</button>
      </form>`;

    input = strip.querySelector('#ag-input');
    noticeEl = strip.querySelector('#dockNotice');
    liveEl = strip.querySelector('#dockLive');
    stopBtn = strip.querySelector('#dockStop');
    muteBtn = strip.querySelector('#dockMute');
    micBtn = strip.querySelector('#ag-mic');
  }

  /* ---------- the one face: hero <-> dock ---------- */

  function flip(before, after) {
    if (reduce() || !before.width || !after.width) return;
    const dx = (before.left + before.width / 2) - (after.left + after.width / 2);
    const dy = (before.top + before.height / 2) - (after.top + after.height / 2);
    const scale = before.width / after.width;
    try {
      orb.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, transformOrigin: '50% 50%' },
        { transform: 'none', transformOrigin: '50% 50%' }
      ], { duration: 560, easing: 'cubic-bezier(.22,.8,.24,1)' });
    } catch (_) { /* no WAAPI: snap */ }
  }

  function dockFaceToDock(animate) {
    if (docked) return;
    const before = orb.getBoundingClientRect();
    docked = true;
    if (orb.parentElement !== dockFace) dockFace.appendChild(orb);
    orb.setAttribute('size', 'dock');
    root.hidden = false;
    root.setAttribute('data-docked', '1');
    if (animate) flip(before, orb.getBoundingClientRect());
    positionBubble();
  }

  function dockFaceToHero(animate) {
    if (!docked) return;
    const slot = $('heroOrbSlot');
    if (!slot) return;
    const before = orb.getBoundingClientRect();
    docked = false;
    root.hidden = true;
    root.setAttribute('data-docked', '0');
    if (orb.parentElement !== slot) slot.appendChild(orb);
    orb.removeAttribute('size');
    if (animate) flip(before, orb.getBoundingClientRect());
    positionBubble();
  }

  function placeFace(animate) {
    const slot = $('heroOrbSlot');
    if (!slot) {
      orb.remove();
      root.hidden = true;
      return;
    }
    if (docked) dockFaceToDock(animate === true);
    else {
      if (orb.parentElement !== slot) slot.appendChild(orb);
      orb.removeAttribute('size');
      root.hidden = true;
    }
    updateScroll();
  }

  function updateScroll() {
    const slot = $('heroOrbSlot');
    if (!slot) return;
    const r = slot.getBoundingClientRect();
    if (!docked && r.bottom < DOCK_BOTTOM) dockFaceToDock(true);
    else if (docked && r.bottom > HERO_BACK) dockFaceToHero(true);
    positionBubble();
  }

  function onScroll() {
    if (scrollTick) return;
    scrollTick = requestAnimationFrame(() => {
      scrollTick = 0;
      updateScroll();
    });
  }

  /* ---------- speech bubble ---------- */

  function positionBubble() {
    if (!bubble || !bubble.classList.contains('is-on')) return;
    const r = orb.getBoundingClientRect();
    if (!r.width) return;
    const w = Math.min(330, window.innerWidth - 24);
    bubble.style.width = w + 'px';
    const cx = Math.min(Math.max(r.left + r.width / 2, w / 2 + 12), window.innerWidth - w / 2 - 12);
    bubble.style.left = Math.round(cx) + 'px';
    bubble.style.top = Math.max(10, Math.round(r.top - 12)) + 'px';
  }

  function say(lines, ms) {
    if (!bubble) return;
    bubble.innerHTML = '';
    (Array.isArray(lines) ? lines : [lines]).forEach((line, i) => {
      const p = document.createElement(i === 0 ? 'b' : 'span');
      p.textContent = line;
      bubble.appendChild(p);
    });
    bubble.classList.remove('is-greeting');
    bubble.classList.add('is-on');
    positionBubble();
    requestAnimationFrame(positionBubble);
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => bubble.classList.remove('is-on'), ms || GREETING_MS);
  }

  /* ---------- greeting / expressions ---------- */

  function timeGreeting() {
    const h = new Date().getHours();
    return h >= 5 && h < 12 ? 'صباح الخير' : 'مساء الخير';
  }

  function firstName() {
    return String(name || '').trim().split(/\s+/)[0] || '';
  }

  function greet() {
    if (greetShown || !name) return;
    greetShown = true;
    // On the AI page the chat card owns that space: a bubble there would cover
    // the input. The chat has its own greeting.
    if (chatMounted()) return;
    const first = firstName();
    const line1 = first ? `${timeGreeting()} يا ${first}` : timeGreeting();
    UI?.setCompanionState('happy');
    say([line1, 'ايه الاخبار انهاردة؟'], GREETING_MS);
    bubble?.classList.add('is-greeting');
    clearTimeout(greetTimer);
    greetTimer = setTimeout(() => {
      bubble?.classList.remove('is-on');
      if (UI?.getCompanionState().state === 'happy') UI.setCompanionState('idle');
    }, GREETING_MS + 600);
  }

  function express(state, ms) {
    if (!UI) return;
    UI.setCompanionState(state);
    clearTimeout(expressTimer);
    if (ms) expressTimer = setTimeout(() => {
      if (UI.getCompanionState().state === state) UI.setCompanionState('idle');
    }, ms);
  }

  /* No provider / no answer: "..." plus a funny face, then one plain line. */
  function puzzled(line) {
    const casual = line || 'مش فاهم حاجة دلوقتي، جرب تاني بعد شوية.';
    if (UI) UI.setCompanionState('confused');
    say(['...'], 1500);
    clearTimeout(expressTimer);
    expressTimer = setTimeout(() => {
      if (UI) UI.setCompanionState('sleepy');
      say([casual], 4400);
      expressTimer = setTimeout(() => {
        if (UI?.getCompanionState().state === 'sleepy') UI.setCompanionState('idle');
      }, 4500);
    }, 1600);
  }

  /* ---------- voice: face click only, never a text panel ---------- */

  function speakLine(text) {
    UI?.setCompanionState('happy');
    say([text], 4200);
    const done = V() ? V().speak(text) : Promise.resolve(false);
    Promise.resolve(done).then((ok) => {
      if (ok) return;
      // No Gemini voice: no browser voice, show "..." only.
      say(['...'], 1500);
      if (UI?.getCompanionState().state === 'speaking') UI.setCompanionState('idle');
    });
  }

  function chatMounted() {
    return !!(strip && strip.parentElement);
  }

  function greetingLine() {
    const h = new Date().getHours();
    const part = h >= 5 && h < 12 ? 'صباح الخير' : 'مساء الخير';
    return firstName() ? `${part} يا ${firstName()}` : part;
  }

  function canLive() {
    const L = window.TasklyLive;
    return !!(L && L.supported && L.supported());
  }

  /* Explicit approval card for a write tool called by the voice agent.
     Resolves true (approve) or false (reject). */
  function askApproval(step) {
    return new Promise((resolve) => {
      if (!bubble) { resolve(false); return; }
      if (pendingApproval) pendingApproval(false);
      clearTimeout(bubbleTimer);
      clearTimeout(greetTimer);
      bubble.innerHTML = '';
      bubble.classList.remove('is-greeting');
      bubble.classList.add('is-on');
      const title = document.createElement('b');
      title.textContent = 'موافقة مطلوبة: ' + ((step && (step.explanation || step.toolId)) || 'تغيير في بياناتك');
      const sub = document.createElement('span');
      sub.textContent = 'تحب أنفذها؟';
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;margin-top:8px;justify-content:center;';
      const yes = document.createElement('button');
      yes.type = 'button';
      yes.textContent = 'موافقة';
      const no = document.createElement('button');
      no.type = 'button';
      no.textContent = 'رفض';
      const btnCss = 'padding:6px 14px;border-radius:10px;border:1px solid currentColor;background:transparent;color:inherit;font:inherit;cursor:pointer;';
      yes.style.cssText = btnCss;
      no.style.cssText = btnCss;
      row.append(yes, no);
      bubble.append(title, sub, row);
      positionBubble();
      requestAnimationFrame(positionBubble);
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        if (pendingApproval === finish) pendingApproval = null;
        clearTimeout(bubbleTimer);
        bubble.innerHTML = '';
        bubble.classList.remove('is-on');
        resolve(!!ok);
      };
      pendingApproval = finish;
      yes.addEventListener('click', (e) => { e.stopPropagation(); finish(true); }, { once: true });
      no.addEventListener('click', (e) => { e.stopPropagation(); finish(false); }, { once: true });
    });
  }

  // Real audio-to-audio on the home page. The greeting is spoken once per
  // page load, then the mic opens. Any failure shows "..." and a short
  // line; there is no browser voice at all.
  function startLiveVoice(greet) {
    const L = window.TasklyLive;
    if (!L || !L.supported()) {
      console.info('[Taskly live] Live غير مدعوم في المتصفح ده → بدون صوت.');
      fallbackVoice(greet, 'unsupported');
      return;
    }
    console.info('[Taskly live] بدء الصوت المباشر (Gemini Live).');
    L.start({
      name: firstName(),
      greeting: greetingLine(),
      greet: greet
    }).then((ok) => {
      if (ok) return;
      // Empty lastError means the user stopped it on purpose: no fallback notice.
      const reason = L.lastError?.() || '';
      if (reason) fallbackVoice(greet, reason);
      else if (UI?.getCompanionState().state === 'speaking') UI.setCompanionState('idle');
    })
      .catch((err) => fallbackVoice(greet, err?.message || 'start error'));
  }

  function fallbackVoice(greet, reason) {
    console.info('[Taskly live] الصوت المباشر فشل (' + (reason || 'unknown') + ') → بدون صوت.');
    if (greet) say([greetingLine()], 3200);
    else say(['...'], 1500);
    notice('صوت Gemini مش متاح دلوقتي.', 5200);
    if (UI?.getCompanionState().state === 'speaking') UI.setCompanionState('idle');
  }

  function activate() {
    const now = Date.now();
    if (now - lastActivate < 350) return;   // one click, even when the orb sits inside the dock button
    lastActivate = now;
    const L = window.TasklyLive;
    console.info('[Taskly live] face clicked · live=' + Boolean(L && L.active()) + ' voice=gemini-live');
    if (L && L.active()) { L.stop(); return; }
    if (V() && V().speaking()) { V().stop({ interrupt: true }); return; }
    if (micOn) { stopMic(); return; }
    if (chatMounted()) {
      // The AI page keeps its text chat and the browser mic exactly as before.
      if (V() && V().micSupported()) beginListening('chat');
      else speakLine(firstName() ? `أهلاً يا ${firstName()}. أنا هنا.` : 'أهلاً. أنا هنا.');
      return;
    }
    const greet = !spokenGreet;
    spokenGreet = true;
    if (canLive()) { startLiveVoice(greet); return; }
    fallbackVoice(greet);
  }

  function paintMic(on) {
    micOn = !!on;
    if (micBtn) {
      micBtn.setAttribute('aria-pressed', String(micOn));
      micBtn.setAttribute('aria-label', micOn ? 'إيقاف الاستماع' : 'ابدأ الاستماع');
      micBtn.classList.toggle('is-on', micOn);
    }
    if (liveEl) liveEl.hidden = !micOn;
    if (root) root.dataset.listening = micOn ? '1' : '0';
  }

  function notice(text, ms) {
    if (!noticeEl) return;
    noticeEl.textContent = text || '';
    noticeEl.hidden = !text;
    clearTimeout(noticeTimer);
    if (text) noticeTimer = setTimeout(() => { noticeEl.hidden = true; noticeEl.textContent = ''; }, ms || 5200);
  }

  function micError(code, mode) {
    if (mode === 'roam') {
      speakLine(firstName() ? `مش سامعك يا ${firstName()}. جرّب تاني.` : 'مش سامعك. جرّب تاني.');
      return;
    }
    const map = {
      'not-allowed': 'الميكروفون مقفول. اسمح بالوصول من إعدادات المتصفح.',
      'service-not-allowed': 'الميكروفون مقفول. اسمح بالوصول من إعدادات المتصفح.',
      'audio-capture': 'مفيش ميكروفون متاح على الجهاز.',
      'no-speech': 'مسمعتش حاجة. جرّب تاني.',
      'network': 'التعرف على الكلام محتاج إنترنت.',
      'start_failed': 'تعذر تشغيل الميكروفون.',
      'unsupported': 'المتصفح ده مش بيدعم التعرف على الكلام.'
    };
    notice(map[code] || 'تعذر تشغيل الميكروفون. اتأكد من إذن الميكروفون.', 6500);
  }

  function beginListening(mode) {
    if (!V() || !V().micSupported()) return;
    V().stop({ silent: true });
    notice('');
    if (mode === 'chat' && input) input.value = '';
    const started = V().startListening({
      onStart() { paintMic(true); },
      onPartial(text) { if (mode === 'chat' && input) input.value = text; },
      onFinal(text) {
        paintMic(false);
        if (mode === 'chat') {
          if (input) input.value = text;
          window.TasklyAgent?.submitText?.(text);
        } else {
          // One text place only: open the AI page and send the words there.
          pendingText = text;
          if (location.hash === '#ai') setRoute('ai');
          else location.hash = '#ai';
        }
      },
      onEnd() { paintMic(false); },
      onError(code) { paintMic(false); micError(code, mode); }
    });
    if (!started) micError('start_failed', mode);
  }

  function stopMic() {
    V()?.stopListening();
    paintMic(false);
    if (UI?.getCompanionState().state === 'listening') UI.setCompanionState('idle');
  }

  function paintMute(muted) {
    if (!muteBtn) return;
    muteBtn.setAttribute('aria-pressed', String(!!muted));
    muteBtn.setAttribute('aria-label', muted ? 'تشغيل الصوت' : 'كتم الصوت');
    muteBtn.innerHTML = I.svg(muted ? 'volumeOff' : 'volume', 16);
    muteBtn.classList.toggle('is-off', !!muted);
    if (root) root.dataset.muted = muted ? '1' : '0';
  }

  function syncControls() {
    if (stopBtn) stopBtn.disabled = !(UI?.getCompanionState().state === 'speaking');
  }

  /* ---------- chat host: AI page only ---------- */

  function setRoute(next) {
    route = next || '';
    const host = $('aiAgentHost');
    if (route === 'ai' && window.TasklyLive?.active()) window.TasklyLive.stop();
    if (route === 'ai' && host) {
      if (strip.parentElement !== host) host.appendChild(strip);
      strip.classList.add('is-inline');
      // No greeting bubble over the chat card or its input.
      if (bubble?.classList.contains('is-greeting')) {
        clearTimeout(bubbleTimer);
        bubble.classList.remove('is-on');
      }
    } else {
      strip.remove();
      if (micOn) stopMic();
    }
    if (route === 'ai' && pendingText) {
      const text = pendingText;
      pendingText = '';
      setTimeout(() => window.TasklyAgent?.submitText?.(text), 90);
    }
    syncControls();
  }

  /* ---------- idle -> sleepy ---------- */

  function scheduleSleepy() {
    clearTimeout(sleepyTimer);
    sleepyTimer = setTimeout(() => {
      if (document.hidden || micOn) return;
      if (UI?.getCompanionState().state === 'idle') UI.setCompanionState('sleepy');
    }, IDLE_SLEEPY_MS);
  }

  function wake() {
    if (UI?.getCompanionState().state === 'sleepy') UI.setCompanionState('idle');
    scheduleSleepy();
  }

  /* ---------- show / hide ---------- */

  function doShow() {
    document.body.classList.add('has-dock');
    scheduleSleepy();
    placeFace(false);
  }

  function show() {
    if (!root) { wantShow = true; return; }
    doShow();
  }

  function hide() {
    wantShow = false;
    if (pendingApproval) pendingApproval(false);
    if (!root) return;
    window.TasklyLive?.stop();
    V()?.stop({ silent: true });
    stopMic();
    setRoute('');
    docked = false;
    root.hidden = true;
    orb.remove();
    document.body.classList.remove('has-dock');
    bubble.classList.remove('is-on');
    clearTimeout(bubbleTimer);
    clearTimeout(sleepyTimer);
  }

  /* ---------- wiring ---------- */

  function wire() {
    if (UI) {
      UI.on('companion', ({ state, label }) => {
        if (orb && typeof orb.setState === 'function') orb.setState(state);
        if (root) root.dataset.state = state;
        const statusEl = $('dockStatusText');
        if (statusEl) statusEl.textContent = label;
        syncControls();
      });
      UI.on('level', (level) => {
        if (!orb) return;
        if (typeof orb.setLevel === 'function') orb.setLevel(level);
        else orb.setAttribute('level', String(level));
      });
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);

    document.addEventListener('visibilitychange', () => {
      document.body.classList.toggle('tab-paused', document.hidden);
      if (document.hidden) {
        clearTimeout(sleepyTimer);
        clearTimeout(expressTimer);
        paintMic(false);
      } else {
        scheduleSleepy();
      }
    });

    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((type) => {
      document.addEventListener(type, wake, { passive: true });
    });
  }

  const api = {
    show,
    hide,
    activate,
    setRoute,
    sync(opts) {
      name = String(opts?.name || name || '').trim();
      if (name && !greetShown) setTimeout(greet, 850);
      placeFace(false);
    },
    express,
    say,
    puzzled,
    notice,
    askApproval,
    wake,
    micOn: () => micOn,
    startMic: () => beginListening(chatMounted() ? 'chat' : 'roam'),
    stopMic,
    isDocked: () => docked,
    greetNow() { greetShown = false; greet(); }
  };

  build();
  wire();
  window.TasklyCompanion = api;
})();
