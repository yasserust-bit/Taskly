'use strict';

/* ============================================================
   TasklyViews.home · the dashboard of Section 2
   Composed from small functions. Uses the real state (S) from
   app.js. Placeholder data is used only when TasklyMock is on.
   ============================================================ */
(function () {
  const V = (window.TasklyViews = window.TasklyViews || {});

  const safe = (fn, fallback) => { try { return fn(); } catch (_) { return fallback; } };
  const pctOf = (a, b) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);

  function mockOn() {
    return !!(window.TasklyMock && window.TasklyMock.active());
  }

  /* ---------- top bar ---------- */
  function topbar() {
    const name = safe(() => S.user.name || S.user.username, '');
    const level = safe(() => S.user.level || 1, 1);
    const initial = (name || 'ط').trim().charAt(0).toUpperCase();
    const photo = safe(() => S.user.photoURL, '');
    return `<div class="dash-top">
      <div class="dash-search">
        ${icon('search')}
        <input id="dashSearch" type="search" placeholder="ابحث في Taskly..." aria-label="ابحث في Taskly" autocomplete="off">
      </div>
      <div class="dash-tools">
        <button class="icon-btn dash-bell" type="button" data-notify aria-label="الإشعارات">
          ${icon('bell')}<span class="dot"></span>
        </button>
        <div class="dash-user">
          <div class="avatar">${photo ? `<img src="${esc(photo)}" alt="" style="width:100%;height:100%;object-fit:cover">` : esc(initial)}</div>
          <div><b>${esc(name)}</b><small>المستوى ${level}</small></div>
        </div>
      </div>
    </div>`;
  }

  /* ---------- welcome banner + upcoming session ---------- */
  function banner() {
    const name = safe(() => S.user.name || S.user.username, '');
    const greet = safe(() => greeting(), 'أهلاً');
    const target = safe(() => S.settings.dailyHours * 60, 60);
    const mins = safe(() => minutesOn(today()), 0);
    const pct = pctOf(mins, target);
    const sid = sessionInfo();
    return `<section class="banner">
      <div class="banner-copy">
        <span class="eyebrow"><i></i>لوحة اليوم</span>
        <h2>${esc(greet)}${name ? `، ${esc(name)}` : ''}</h2>
        <p>${esc(safe(() => quote(), 'خطوة صغيرة كل يوم أحسن من اندفاعة كبيرة مرة.'))}</p>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="bar-note"><span>${safe(() => fmtMin(mins), '0د')} من ${safe(() => hours(target), '1')} ساعة</span><span>${pct}%</span></div>
      </div>
      <div class="session-card">
        <span class="lab">${icon('clock')}جلسة المذاكرة القادمة</span>
        <div class="when">${esc(sid.when)}</div>
        <div class="what">${icon(sid.icon)}${esc(sid.title)}</div>
        <button class="btn sm primary" type="button" data-act="${sid.act}"${sid.id ? ` data-id="${sid.id}"` : ''}>${esc(sid.cta)}</button>
      </div>
    </section>`;
  }

  function sessionInfo() {
    if (mockOn()) {
      return { when: 'بعد ساعتين', title: 'مراجعة درس الميكانيكا', icon: 'book', cta: 'عرض التفاصيل', act: 'newTask' };
    }
    const t = today();
    const ex = safe(() => nextExam(), null);
    if (ex && safe(() => diffDays(ex.date, t), 99) <= 2) {
      return { when: safe(() => relDay(ex.date), 'قريب'), title: ex.title, icon: 'target', cta: 'افتح الامتحانات', act: 'openRoute', id: '#exams' };
    }
    const next = safe(() => prioritized()[0], null);
    if (next) {
      return {
        when: safe(() => relDay(next.due), 'قريب'),
        title: next.title,
        icon: 'book',
        cta: 'ابدأ المهمة',
        act: 'startTask',
        id: next.id
      };
    }
    return { when: 'مفيش جلسة قادمة', title: 'ضيف مهمة جديدة وابدأ', icon: 'plus', cta: 'مهمة جديدة', act: 'newTask' };
  }

  /* ---------- stat cards ---------- */
  function statCard(iconName, tone, label, value, note) {
    return `<div class="stat-card">
      <div class="stat-ico ${tone}">${icon(iconName)}</div>
      <div class="stat-body">
        <span class="lab">${label}</span>
        <div class="val num">${value}</div>
        ${note ? `<span class="stat-delta">${note}</span>` : ''}
      </div>
    </div>`;
  }

  function statCards() {
    if (mockOn()) {
      const m = window.TasklyMock.data().stats;
      return `<div class="stat-grid">
        ${statCard('tasks', 'blue', 'المهام المتبقية', `${m.tasksLeft}<small>من ${m.tasksTotal}</small>`, '')}
        ${statCard('coin', '', 'رصيد العملات', m.coins, `<span>+${m.coinsToday} اليوم</span>`)}
        ${statCard('chart', 'cyan', 'نسبة الإنجاز', `${m.progress}%`, '')}
        ${statCard('trophy', 'green', 'إنجازاتك', m.achievements, '')}
      </div>`;
    }
    const t = today();
    const open = safe(() => openTasks(), []);
    const total = safe(() => S.tasks.length, 0);
    const doneToday = safe(() => S.tasks.filter(x => x.done && x.doneAt === t).length, 0);
    const mins = safe(() => minutesOn(t), 0);
    const target = safe(() => S.settings.dailyHours * 60, 60);
    const pct = pctOf(mins, target);
    const coins = safe(() => S.user.coins, 0);
    const level = safe(() => S.user.level || 1, 1);
    const streakDays = safe(() => streak(), 0);
    const achievements = safe(() => S.user.completedTasks || S.tasks.filter(x => x.done).length, 0);
    return `<div class="stat-grid">
      ${statCard('tasks', 'blue', 'المهام المتبقية', `${open.length}<small>من ${total}</small>`, doneToday ? `<span>${doneToday} خلصت النهارده</span>` : '')}
      ${statCard('coin', '', 'رصيد العملات', coins, `<span>المستوى ${level}</span>`)}
      ${statCard('chart', 'cyan', 'نسبة الإنجاز', `${pct}%`, `<span>${safe(() => fmtMin(mins), '0د')} مذاكرة</span>`)}
      ${statCard('trophy', 'green', 'إنجازاتك', achievements, `<span>${streakDays} يوم التزام</span>`)}
    </div>`;
  }

  /* ---------- daily tasks ---------- */
  function dailyTasks() {
    const rows = mockOn()
      ? window.TasklyMock.data().tasks.map(m => `<div class="task-row">
          <div class="body"><div class="t">${esc(m.title)}</div>
          <div class="meta"><span class="task-badge">${esc(m.meta)}</span><span>${esc(m.when)}</span></div></div>
          <span class="task-badge">${esc(m.badge)}</span>
        </div>`).join('')
      : (safe(() => prioritized().slice(0, 4), []).map(t => `<div class="task-row ${t.done ? 'done' : ''}">
          <input class="check" type="checkbox" ${t.done ? 'checked' : ''} data-act="toggleTask" data-id="${t.id}" aria-label="إنجاز: ${esc(t.title)}">
          <div class="body"><div class="t">${esc(t.title)}</div>
          <div class="meta">
            <span class="task-badge">${t.importance === 3 ? 'عالية' : t.importance === 2 ? 'متوسطة' : 'عادية'}</span>
            <span>${safe(() => relDay(t.due), '')}</span>
            ${safe(() => subj(t.subjectId), null) ? `<span>· ${esc(safe(() => subj(t.subjectId).name, ''))}</span>` : ''}
          </div></div>
          <span class="time">${safe(() => fmtMin(t.est), '')}</span>
        </div>`).join(''));

    return `<div class="card">
      <div class="panel-head">
        <h2>مهام اليوم</h2>
        <a class="link" href="#tasks">عرض الكل ${icon('chevL')}</a>
      </div>
      ${rows || `<div class="empty"><b>كل حاجة خلصت</b>ضيف مهمة جديدة أو جرّب المساعد.</div>`}
    </div>`;
  }

  /* ---------- study chart ---------- */
  function studyChart() {
    if (mockOn()) {
      const m = window.TasklyMock.data();
      const max = Math.max(...m.chart);
      return `<div class="card">
        <div class="panel-head"><h2>تقدمك الدراسي</h2><span class="tiny">آخر 7 أيام</span></div>
        <div class="chart">${['السبت', 'الأحد', 'الاتنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'].map((d, i) => `
          <div class="col"><div class="b fill ${i === 6 ? 'today' : ''}" style="height:${Math.round((m.chart[i] / max) * 100)}%"></div><span class="d">${esc(d)}</span></div>`).join('')}</div>
      </div>`;
    }
    const week = safe(() => lastDays(7), []);
    const values = week.map(d => safe(() => minutesOn(d), 0));
    const max = Math.max(30, ...values);
    return `<div class="card">
      <div class="panel-head"><h2>تقدمك الدراسي</h2><span class="tiny">آخر 7 أيام</span></div>
      <div class="chart">${week.map((d, i) => {
        const m = values[i];
        return `<div class="col"><span class="v num">${m ? safe(() => hours(m), '') : ''}</span>
          <div class="b ${m ? 'fill' : ''} ${d === today() ? 'today' : ''}" style="height:${Math.max(4, (m / max) * 100)}%"></div>
          <span class="d">${safe(() => fmtDate(d, { weekday: 'narrow' }), '')}</span></div>`;
      }).join('')}</div>
    </div>`;
  }

  /* ---------- subject progress ---------- */
  function subjectCards() {
    if (mockOn()) {
      const list = window.TasklyMock.data().subjects;
      const tones = ['bolt', 'target', 'book', 'timer'];
      return `<div class="card">
        <div class="panel-head"><h2>تقدم المواد</h2><a class="link" href="#subjects">عرض الكل ${icon('chevL')}</a></div>
        ${list.map((s, i) => `<div class="subj-row">
          <div class="ico">${icon(tones[i % tones.length])}</div>
          <div class="body"><div class="top"><b>${esc(s.name)}</b><span>${s.progress}%</span></div>
          <div class="bar"><i style="width:${s.progress}%"></i></div></div>
        </div>`).join('')}
      </div>`;
    }
    const subjects = safe(() => S.subjects, []);
    const tones = ['bolt', 'target', 'book', 'timer'];
    if (!subjects.length) {
      return `<div class="card"><div class="panel-head"><h2>تقدم المواد</h2></div>
        <div class="empty"><b>مفيش مواد لسه</b>ضيف مادة عشان تتابع تقدمك.</div></div>`;
    }
    return `<div class="card">
      <div class="panel-head"><h2>تقدم المواد</h2><a class="link" href="#subjects">عرض الكل ${icon('chevL')}</a></div>
      ${subjects.slice(0, 4).map((s, i) => {
        const all = safe(() => S.tasks.filter(x => x.subjectId === s.id), []);
        const done = all.filter(x => x.done).length;
        const p = pctOf(done, all.length);
        return `<div class="subj-row">
          <div class="ico">${icon(tones[i % tones.length])}</div>
          <div class="body"><div class="top"><b>${esc(s.name)}</b><span>${p}%</span></div>
          <div class="bar"><i style="width:${p}%"></i></div></div>
        </div>`;
      }).join('')}
    </div>`;
  }

  /* ---------- recent activity ---------- */
  function recentActivity() {
    if (mockOn()) {
      return `<div class="card">
        <div class="panel-head"><h2>آخر النشاط</h2></div>
        ${window.TasklyMock.data().activity.map(a => `<div class="activity">
          <span class="dot ${a.tone}"></span>
          <div class="body"><div class="t">${esc(a.text)}</div><div class="when">${esc(a.when)}</div></div>
        </div>`).join('')}
      </div>`;
    }
    const ledger = safe(() => S.ledger || [], []).slice(0, 4).map(l => ({
      text: `${l.reason || 'حركة كوينز'} — ${l.type === 'debit' ? '-' : '+'}${l.amount}`,
      when: l.createdAt ? new Date(l.createdAt).toLocaleString(LOC) : '',
      tone: l.type === 'debit' ? 'cyan' : 'green'
    }));
    const finished = safe(() => S.tasks.filter(x => x.done).slice(-3).map(x => ({
      text: `خلّصت: ${x.title}`, when: x.doneAt ? safe(() => relDay(x.doneAt), '') : '', tone: ''
    })), []);
    const items = [...ledger, ...finished].slice(0, 5);
    return `<div class="card">
      <div class="panel-head"><h2>آخر النشاط</h2></div>
      ${items.length ? items.map(a => `<div class="activity">
        <span class="dot ${a.tone}"></span>
        <div class="body"><div class="t">${esc(a.text)}</div>${a.when ? `<div class="when">${esc(a.when)}</div>` : ''}</div>
      </div>`).join('') : `<div class="empty"><b>مفيش نشاط لسه</b>خلّص مهمة أو ابدأ جلسة مذاكرة.</div>`}
    </div>`;
  }

  V.home = function home() {
    return `<div class="view dash">
      ${topbar()}
      ${banner()}
      ${statCards()}
      <div class="dash-grid">
        <div class="dash-col">${dailyTasks()}${studyChart()}</div>
        <div class="dash-col">${subjectCards()}${recentActivity()}</div>
      </div>
      ${mockOn() ? `<div class="demo-banner" style="margin-top:18px"><span>أنت في وضع البيانات التجريبية للتصميم فقط. شيل <b>?mock=1</b> من الرابط لعرض بياناتك الحقيقية.</span></div>` : ''}
    </div>`;
  };

  /* ---------- wiring (once) ---------- */
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target && e.target.id === 'dashSearch') {
      const q = e.target.value.trim();
      ui.taskQ = q;
      const wasTasks = route() === 'tasks';
      location.hash = '#tasks';
      if (wasTasks) onRouteEnter();
    }
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-notify]')) {
      toast('مفيش إشعارات جديدة دلوقتي.');
      return;
    }
    const routeLink = e.target.closest('[data-act="openRoute"]');
    if (routeLink) {
      const target = routeLink.dataset.id;
      if (target) location.hash = target;
    }
  });
})();
