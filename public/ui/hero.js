'use strict';

/* ============================================================
   Section 1 · AI companion hero
   Mounts above #app inside #root and owns the scroll hand-off.
   The docked face (ui/companion.js) is the only chat surface.
   ============================================================ */
(function () {
  const I = window.TasklyIcons;
  const UI = window.TasklyUI;
  let hero = null;
  let wave = null;
  let chip = null;
  let observer = null;
  let info = { name: '', level: 1, photoURL: '', greeting: 'أهلاً' };

  const EXTRA_CSS = `
  .hero-sentinel{position:absolute;inset-inline:0;bottom:0;height:1px;pointer-events:none}
  .hero-talk{display:inline-flex;align-items:center;gap:8px;margin-top:14px;padding:9px 16px;border-radius:99px;
    border:1px solid rgb(var(--accent2-rgb) / .5);background:rgb(var(--accent-rgb) / .22);color:#fff;font-size:12.5px;font-weight:600;
    transition:background .2s,border-color .2s,transform .2s}
  .hero-talk:hover{background:rgb(var(--accent-rgb) / .35);border-color:rgb(var(--accent3-rgb) / .6);transform:translateY(-1px)}
  .hero-talk svg{width:15px;height:15px}
  .hero-note{display:flex;align-items:center;gap:7px;margin-top:10px;font-size:11.5px;color:var(--muted)}
  .hero-note svg{width:12px;height:12px;color:#F472B6}
  `;

  function injectCss() {
    if (document.getElementById('taskly-hero-css')) return;
    const s = document.createElement('style');
    s.id = 'taskly-hero-css';
    s.textContent = EXTRA_CSS;
    document.head.appendChild(s);
  }

  function avatarHtml() {
    if (info.photoURL) return `<img src="${escAttr(info.photoURL)}" alt="">`;
    return escAttr((info.name || 'ط').trim().charAt(0).toUpperCase());
  }

  function escAttr(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function build() {
    injectCss();
    const el = document.createElement('header');
    el.className = 'hero';
    el.id = 'hero';
    el.innerHTML = `
      <div class="hero-top hero-inner">
        <div class="hero-brand">
          <span class="logo">${I.svg('check', 19)}</span>
          <span>Taskly</span>
        </div>
        <div class="hero-actions">
          <button class="hero-bell" type="button" data-notify aria-label="الإشعارات">
            ${I.svg('bell', 18)}<span class="badge">1</span>
          </button>
          <div class="hero-avatar"><span class="in">${avatarHtml()}</span></div>
        </div>
      </div>

      <div class="hero-stage hero-inner">
        <div class="hero-greet">
          <h1>
            <span class="wave-ico">${I.svg('sparkle', 22)}</span>
            <span id="heroGreeting">مساء الخير</span>
          </h1>
          <p>أنا رفيقك في الدروس والتنظيم. اسألني، وأنا أرتّب لك يومك.</p>
          <span class="hero-note">${I.svg('heart', 12)}<span id="heroNote">جاهز أساعدك في مذاكرتك وتنظيم حياتك</span></span>
          <button class="hero-talk" type="button" id="heroTalk">${I.svg('sparkle', 15)}<span>اتكلم مع Taskly</span></button>
        </div>

        <div class="hero-center">
          <div class="orb-wrap" id="heroOrbSlot"></div>
          <div class="hero-wave">
            <taskly-waveform state="idle"></taskly-waveform>
            <span class="state-chip" data-state="idle"><span class="led"></span><span id="stateText">في الانتظار</span></span>
          </div>
        </div>
      </div>

      <button class="hero-scroll" type="button" id="heroScroll" aria-label="انتقل إلى لوحة التحكم">
        <span class="chev">${I.svg('chevD', 17)}</span>
        <span>اسحب لأسفل</span>
      </button>
      <span class="hero-sentinel" aria-hidden="true"></span>
    `;
    return el;
  }

  function update() {
    if (!hero) return;
    const g = document.getElementById('heroGreeting');
    if (g) g.textContent = info.name ? `${info.greeting}، ${info.name}` : info.greeting;
    const av = hero.querySelector('.hero-avatar .in');
    if (av) { av.innerHTML = avatarHtml(); }
    const note = document.getElementById('heroNote');
    if (note) note.textContent = info.level ? `المستوى ${info.level} · جاهز أساعدك في مذاكرتك وتنظيم حياتك` : 'جاهز أساعدك في مذاكرتك وتنظيم حياتك';
  }

  function setCompanion(state) {
    if (!UI) return;
    UI.setCompanionState(state);
  }

  function syncCompanionUI() {
    if (!UI) return;
    const { state, label } = UI.getCompanionState();
    if (wave) wave.setState(state);
    if (chip) {
      chip.dataset.state = state;
      const txt = chip.querySelector('#stateText');
      if (txt) txt.textContent = label;
    }
  }

  function wire() {
    wave = hero.querySelector('taskly-waveform');
    chip = hero.querySelector('.state-chip');

    hero.querySelector('#heroScroll')?.addEventListener('click', () => {
      document.getElementById('app')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    hero.querySelector('#heroTalk')?.addEventListener('click', () => {
      window.TasklyCompanion?.activate();
    });

    UI?.on('companion', syncCompanionUI);

    // Recede only when the hero is really scrolled past. The old observer sat on
    // a 1px sentinel at the hero's bottom edge: at scroll 0 that edge is exactly
    // at 100vh, so it reported "not intersecting" and dimmed the hero on load.
    window.addEventListener('scroll', onScrollRecede, { passive: true });
    window.addEventListener('resize', onScrollRecede);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) updateRecede(); });
    updateRecede();
  }

  let recedeTick = 0;

  function updateRecede() {
    if (!hero) return;
    const top = window.scrollY || window.pageYOffset || 0;
    const h = hero.offsetHeight || window.innerHeight;
    document.body.classList.toggle('hero-scrolled', top > h * 0.45);
  }

  function onScrollRecede() {
    if (recedeTick) return;
    recedeTick = requestAnimationFrame(() => { recedeTick = 0; updateRecede(); });
  }

  function mount() {
    const root = document.getElementById('root');
    if (!root) return;
    if (document.getElementById('hero')) { hero = document.getElementById('hero'); return; }
    hero = build();
    root.insertBefore(hero, root.firstChild);
    document.body.classList.add('has-hero');
    wire();
  }

  function unmount() {
    observer?.disconnect();
    observer = null;
    hero?.remove();
    hero = null;
    document.body.classList.remove('has-hero', 'hero-scrolled');
  }

  const TasklyHero = {
    /* Called by app.js render() with the live user data. */
    sync(next) {
      if (!next) { unmount(); return; }
      info = Object.assign(info, next);
      mount();
      if (!hero) return;
      update();
      syncCompanionUI();
      updateRecede();
    },
    unmount,
    setCompanion,
    isMounted: () => !!hero
  };

  window.TasklyHero = TasklyHero;
})();
