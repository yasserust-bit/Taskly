'use strict';

/* ============================================================
   Taskly agent · talks through the docked companion.
   No modal, no launcher: the inline strip in #dock is the chat.
   Same API calls, same approvals, same screen refresh.
   ============================================================ */
(function () {
  const UI = window.TasklyUI;
  const C = window.TasklyCompanion;
  let busy = false;

  const $ = (id) => document.getElementById(id);
  const setState = (state) => { try { UI?.setCompanionState(state); } catch (_) {} };
  const currentState = () => UI?.getCompanionState().state || 'idle';

  async function token() {
    try { return window.TasklyAuth ? await window.TasklyAuth.getIdToken() : null; } catch (_) { return null; }
  }

  async function authedFetch(path, opts = {}) {
    const t = await token();
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (t) headers.Authorization = 'Bearer ' + t;
    return fetch(path, { ...opts, headers });
  }

  function scrollMessages() {
    const box = $('ag-msgs');
    if (box) box.scrollTop = box.scrollHeight;
  }

  function addMsg(text, who) {
    const box = $('ag-msgs');
    if (!box) return null;
    const node = document.createElement('div');
    node.className = 'dock-msg ' + (who || 'agent');
    node.textContent = text || '';
    box.appendChild(node);
    scrollMessages();
    return node;
  }

  /*
   * Show the real answer as text and read it with Gemini Live only.
   * The face follows the audio (ui/live.js). If Gemini is not available
   * or fails, nothing is spoken: the chat keeps the text and the face
   * shows "...".
   */
  async function speak(text) {
    addMsg(text, 'agent');
    const voice = window.TasklyVoice;
    const ok = voice && !voice.muted() ? await voice.speak(text) : false;
    if (!ok) {
      setState('idle');
      C?.say?.(['...'], 1500);
    }
  }

  const CASUAL_FAIL = 'مش فاهم حاجة دلوقتي، جرب تاني بعد شوية.';

  /*
   * No provider, no credits, no network: never print a technical message.
   * The real error goes to the console only; the face shows "..." then a
   * short casual line, and the chat gets the same line.
   */
  // Plain Arabic reason for the small line under the chat card. The full
  // technical text stays in the console and on the server.
  function reasonText(data) {
    const d = data || {};
    const code = String(d.code || '');
    const msg = String(d.error || d.message || '');
    const provider = String(d.details?.provider || d.provider || '');
    const failures = Array.isArray(d.details?.failures) ? d.details.failures : [];
    const primary = failures[0] || null;
    const primaryHay = [msg, provider, d.details?.message || '', primary ? primary.status + ' ' + (primary.message || '') : ''].join(' ');
    const hay = [primaryHay, ...failures.map((f) => f.status + ' ' + (f.message || ''))].join(' ');
    if (code === 'NETWORK') return 'مش لاقي رد من السيرفر.';
    if (/no credits|credit balance|billing|quota|exceeded/i.test(primaryHay)) return 'رصيد مزود الذكاء الاصطناعي خلص.';
    if (/not found|404|model|موديل/i.test(primaryHay)) return 'موديل الذكاء الاصطناعي مش موجود.';
    if (/high demand|overload|unavailable|503|502|504/i.test(primaryHay)) return 'مزود الذكاء الاصطناعي مشغول دلوقتي.';
    if (/gemini/i.test(primaryHay)) return 'مفتاح Gemini مش شغال.';
    if (/openai/i.test(primaryHay)) return 'مفتاح OpenAI مش شغال.';
    if (/claude|anthropic/i.test(primaryHay)) return 'مفتاح Claude مش شغال.';
    if (/no credits|credit balance|billing|quota/i.test(hay)) return 'رصيد مزود الذكاء الاصطناعي خلص.';
    if (/key|مفتاح|API|PROVIDER/i.test(hay + code)) return 'مفتاح مزود الذكاء الاصطناعي مش شغال.';
    return 'مش لاقي رد من السيرفر.';
  }

  function fail(data) {
    try {
      console.error('[Taskly agent]', (data && data.code) || '', (data && (data.error || data.message)) || data, (data && data.details) || '');
    } catch (_) { /* console always exists */ }
    try { window.TasklyAgentStatus?.setError(reasonText(data)); } catch (_) { /* no UI */ }
    window.TasklyVoice?.stop({ silent: true });
    C?.stopMic?.();
    addMsg(CASUAL_FAIL, 'agent');
    C?.puzzled?.(CASUAL_FAIL);
  }

  /* Inline approval. Resolves true (approve) or false (reject). */
  function askApproval(step) {
    return new Promise((resolve) => {
      const box = $('ag-msgs');
      if (!box) { resolve(false); return; }

      const card = document.createElement('div');
      card.className = 'dock-approval';

      const head = document.createElement('div');
      head.className = 'dock-approval-t';
      const tool = document.createElement('b');
      tool.textContent = step.toolId || 'خطوة كتابية';
      const why = document.createElement('span');
      why.textContent = step.explanation || 'هذه الخطوة تغيّر بياناتك.';
      head.append(tool, why);

      const actions = document.createElement('div');
      actions.className = 'dock-approval-b';
      const yes = document.createElement('button');
      yes.type = 'button';
      yes.textContent = 'موافقة';
      yes.dataset.act = 'approve';
      const no = document.createElement('button');
      no.type = 'button';
      no.textContent = 'رفض';
      no.className = 'ghost';
      no.dataset.act = 'reject';
      actions.append(yes, no);

      card.append(head, actions);
      box.appendChild(card);
      scrollMessages();

      const done = (ok) => {
        yes.disabled = true;
        no.disabled = true;
        actions.remove();
        const tag = document.createElement('span');
        tag.className = 'dock-approval-tag ' + (ok ? 'ok' : 'no');
        tag.textContent = ok ? 'تمت الموافقة' : 'تم الرفض';
        card.appendChild(tag);
        scrollMessages();
        setState('thinking');
        resolve(ok);
      };

      yes.addEventListener('click', () => done(true));
      no.addEventListener('click', () => done(false));
    });
  }

  function humanLine(step, output) {
    const o = output || {};
    const name = (o.task && (o.task.title || o.task.name)) || o.title || o.name || '';
    if (name) return 'اتعملت المهمة: ' + name;
    return 'تم تنفيذ ' + ((step && step.toolId) || 'الخطوة');
  }

  async function refreshScreens() {
    try {
      if (typeof window.syncSessionFromServer === 'function') await window.syncSessionFromServer();
      if (typeof window.render === 'function') window.render();
    } catch (_) { /* a failed refresh must not hide a real write result */ }
  }

  async function handleRun(run) {
    const steps = Array.isArray(run.steps) ? run.steps : [];

    if (run.status === 'awaiting_approval') {
      if (run.plan && run.plan.summary) addMsg(run.plan.summary, 'agent');
      // Speak a short line; the full approval card stays on screen.
      speak('الخطة جاهزة. محتاج موافقتك قبل التنفيذ.');
      let wrote = false;
      const pending = steps.filter((s) => s.status === 'pending_approval');
      if (!pending.length) {
        setState('idle');
        return;
      }
      for (const step of pending) {
        const ok = await askApproval(step);
        if (!ok) {
          await authedFetch('/api/agent/approvals/' + step.stepId + '/reject', {
            method: 'POST',
            body: JSON.stringify({ runId: run.runId, stepId: step.stepId })
          });
          await speak('تم الرفض.');
          continue;
        }

        const ap = await authedFetch('/api/agent/approvals', {
          method: 'POST',
          body: JSON.stringify({ runId: run.runId, stepId: step.stepId })
        });
        const apr = await ap.json().catch(() => ({}));
        if (!ap.ok) { fail(apr); continue; }

        setState('thinking');
        const res = await authedFetch('/api/agent/approvals/' + apr.approvalId + '/approve', {
          method: 'POST',
          body: JSON.stringify({ runId: run.runId, stepId: step.stepId, token: apr.token })
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) { fail(out); continue; }

        wrote = true;
        setState('happy');
        await speak(humanLine(step, out.output));
        setState('happy');
        await refreshScreens();
      }
      if (wrote) {
        setTimeout(() => { if (currentState() === 'happy') setState('idle'); }, 2600);
      } else {
        setState('idle');
      }
      return;
    }

    if (run.status === 'rejected' || run.error) {
      fail(run.error || { error: 'تعذر تنفيذ الطلب.' });
      return;
    }

    const okSteps = steps.filter((s) => s.status === 'succeeded');
    const badSteps = steps.filter((s) => s.error);
    const lines = [];
    if (run.plan && run.plan.summary) lines.push(run.plan.summary);
    okSteps.forEach((s) => lines.push('تم: ' + (s.toolId || s.stepId)));
    badSteps.forEach((s) => lines.push('تعذر: ' + (s.toolId || s.stepId) + (s.error.code ? ' (' + s.error.code + ')' : '')));
    if (!lines.length) lines.push('الحالة: ' + (run.status || 'completed'));

    await speak(lines.join('\n'));
    if (badSteps.length) {
      setState('confused');
      setTimeout(() => { if (currentState() === 'confused') setState('idle'); }, 3200);
    }
  }

  async function send() {
    const input = $('ag-input');
    if (!input || busy) return;
    const text = input.value.trim();
    if (!text) return;

    // Never talk over him: stop the mic and any running answer first.
    C?.stopMic?.();
    window.TasklyVoice?.stop({ silent: true });

    busy = true;
    input.value = '';
    addMsg(text, 'user');
    setState('thinking');

    try {
      const res = await authedFetch('/api/agent/runs', {
        method: 'POST',
        body: JSON.stringify({ request: text })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { fail(data); return; }
      try { window.TasklyAgentStatus?.clear(); } catch (_) { /* no UI */ }
      await handleRun(data.run || data);
    } catch (_) {
      fail({ error: 'تعذر الاتصال بالسيرفر. جرّب تاني.', code: 'NETWORK' });
    } finally {
      busy = false;
      const st = currentState();
      if (st === 'thinking' || st === 'speaking' || st === 'listening') setState('idle');
      C?.wake();
    }
  }

  function wire() {
    // The chat form lives inside the AI page host and is detached at load,
    // so the listener sits on the document and matches by id.
    document.addEventListener('submit', (e) => {
      const form = e.target;
      if (!form || form.id !== 'ag-form') return;
      e.preventDefault();
      send();
    });
  }

  /* Used by the mic: a final recognition result is sent like typed text. */
  function submitText(text) {
    const value = String(text || '').trim();
    if (!value) return;
    const input = $('ag-input');
    if (input) input.value = value;
    send();
  }

  /* Kept for code that still calls the old panel API. */
  window.TasklyAgentPanel = {
    open: () => C?.activate(),
    close: () => C?.stopMic(),
    toggle: () => C?.activate(),
    isOpen: () => false
  };

  window.TasklyAgent = { send, submitText };

  wire();
})();
