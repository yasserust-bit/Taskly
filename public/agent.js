(function () {
  const API = (path) => fetch(path, { headers: authHeaders() });
  function authHeaders() {
    const h = { 'Content-Type': 'application/json' };
    return h;
  }
  async function token() { try { return window.TasklyAuth ? await window.TasklyAuth.getIdToken() : null; } catch (_) { return null; } }
  async function authedFetch(path, opts = {}) {
    const t = await token();
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (t) headers.Authorization = 'Bearer ' + t;
    return fetch(path, { ...opts, headers });
  }

  // Floating button
  const btn = document.createElement('button');
  btn.textContent = '🤖 Agent';
  btn.style.cssText = 'position:fixed;bottom:20px;left:20px;z-index:60;padding:10px 14px;border-radius:99px;background:#0b0b0b;color:#fff;border:0;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,.2)';
  document.body.appendChild(btn);

  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;bottom:70px;left:20px;width:min(420px,92vw);max-height:70vh;background:#fff;border:1px solid #e4e4e1;border-radius:18px;box-shadow:0 30px 80px -20px rgba(0,0,0,.4);display:none;flex-direction:column;z-index:61;overflow:hidden';
  panel.innerHTML = `
    <div style="padding:12px 16px;border-bottom:1px solid #e4e4e1;font-weight:600;display:flex;justify-content:space-between;align-items:center">
      <span>Taskly Agent</span>
      <button id="ag-close" style="background:none;border:0;font-size:18px;cursor:pointer">×</button>
    </div>
    <div id="ag-msgs" style="flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px;min-height:200px"></div>
    <div style="padding:10px;border-top:1px solid #e4e4e1;display:flex;gap:8px">
      <input id="ag-input" placeholder="اكتب طلبك..." style="flex:1;padding:8px 12px;border:1px solid #e4e4e1;border-radius:10px" />
      <button id="ag-send" style="padding:8px 12px;border-radius:10px;background:#0b0b0b;color:#fff;border:0">إرسال</button>
    </div>
  `;
  document.body.appendChild(panel);

  const msgs = panel.querySelector('#ag-msgs');
  function addMsg(text, who) {
    const d = document.createElement('div');
    d.style.cssText = 'padding:8px 12px;border-radius:12px;font-size:13.5px;max-width:85%;white-space:pre-wrap;' + (who === 'user' ? 'align-self:flex-end;background:#0b0b0b;color:#fff' : 'align-self:flex-start;background:#efefee');
    d.textContent = text;
    msgs.appendChild(d);
    msgs.scrollTop = msgs.scrollHeight;
  }

  btn.addEventListener('click', () => { panel.style.display = panel.style.display === 'none' ? 'flex' : 'none'; });
  panel.querySelector('#ag-close').addEventListener('click', () => { panel.style.display = 'none'; });

  async function send() {
    const input = panel.querySelector('#ag-input');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    addMsg(text, 'user');
    try {
      const res = await authedFetch('/api/agent/runs', { method: 'POST', body: JSON.stringify({ request: text }) });
      const data = await res.json();
      if (!res.ok) { addMsg(data.error || 'خطأ', 'agent'); return; }
      const run = data.run;
      if (run.status === 'awaiting_approval') {
        addMsg('الخطة تتطلب موافقة: ' + (run.plan?.summary || ''), 'agent');
        for (const s of (run.steps || [])) {
          if (s.status === 'pending_approval') {
            addMsg('خطوة: ' + s.toolId + ' — ' + s.explanation, 'agent');
            const ap = await authedFetch('/api/agent/approvals', { method: 'POST', body: JSON.stringify({ runId: run.runId, stepId: s.stepId }) });
            const apr = await ap.json();
            if (ap.ok) {
              if (confirm('الموافقة على: ' + s.toolId + '?')) {
                const r2 = await authedFetch('/api/agent/approvals/' + apr.approvalId + '/approve', { method: 'POST', body: JSON.stringify({ runId: run.runId, stepId: s.stepId, token: apr.token }) });
                const r2d = await r2.json();
                addMsg(r2.ok ? 'تم التنفيذ: ' + JSON.stringify(r2d.output || {}) : (r2d.error || 'فشل'), 'agent');
              } else {
                await authedFetch('/api/agent/approvals/' + apr.approvalId + '/reject', { method: 'POST', body: JSON.stringify({ runId: run.runId, stepId: s.stepId }) });
                addMsg('تم الرفض.', 'agent');
              }
            }
          }
        }
      } else {
        addMsg('الحالة: ' + run.status + '\\n' + (run.plan?.summary || ''), 'agent');
        for (const s of (run.steps || [])) {
          addMsg(s.stepId + ': ' + s.status + (s.outputSummary ? ' — ' + s.outputSummary.slice(0, 200) : ''), 'agent');
        }
      }
    } catch (e) { addMsg('خطأ في الاتصال', 'agent'); }
  }
  panel.querySelector('#ag-send').addEventListener('click', send);
  panel.querySelector('#ag-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
})();
