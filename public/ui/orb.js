'use strict';

/* ============================================================
   <taskly-orb> · the companion shell: halo, rings, sphere and
   the shared <taskly-face> inside it.
   One component for the hero orb and the docked face
   (size="dock"). States map to real expressions.
   States: idle | listening | thinking | speaking | happy |
           confused | sleepy | interrupted
   API:    el.setState('thinking')   el.setLevel(0..1)
   Note:   CSS owns the animation; nothing runs per frame.
   ============================================================ */
(function () {
  if (customElements.get('taskly-orb')) return;

  const STATE_EXPRESSION = {
    idle: 'neutral',
    listening: 'listening',
    thinking: 'thinking',
    speaking: 'speaking',
    happy: 'happy',
    confused: 'confused',
    sleepy: 'sleepy',
    interrupted: 'confused'
  };

  const CSS = `
  taskly-orb{display:block;line-height:0;--level:0;--orb-size:clamp(186px,24vw,272px)}
  .orb{position:relative;width:var(--orb-size);aspect-ratio:1;display:grid;place-items:center;
    transition:transform .7s cubic-bezier(.22,.8,.24,1)}
  .orb .halo{position:absolute;inset:-16%;border-radius:50%;
    background:radial-gradient(circle at 50% 50%,rgb(var(--accent-rgb) / .6),rgb(var(--accent3-rgb) / .22) 46%,transparent 72%);
    filter:blur(18px);animation:orbHalo 6.5s ease-in-out infinite}
  .orb .ring{position:absolute;top:50%;left:50%;border-radius:50%;border:1px solid rgb(var(--accent2-rgb) / .34);
    pointer-events:none;transform:translate(-50%,-50%)}
  .orb .r1{width:100%;height:100%;border-style:dashed;border-color:rgb(var(--accent2-rgb) / .40);animation:orbSpinA 18s linear infinite}
  .orb .r2{width:82%;height:82%;border-color:rgb(var(--accent3-rgb) / .34);animation:orbSpinA 26s linear infinite reverse}
  .orb .r3{width:114%;height:114%;border-color:rgb(var(--accent3-rgb) / .30);animation:orbSpinA 34s linear infinite}
  .orb .sphere{position:relative;width:74%;aspect-ratio:1;border-radius:50%;
    background:radial-gradient(circle at 34% 26%,color-mix(in srgb,var(--accent2) 70%,#fff) 0%,color-mix(in srgb,var(--accent) 62%,#000) 34%,color-mix(in srgb,var(--accent) 30%,#000) 62%,var(--card) 100%);
    box-shadow:
      inset -16px -20px 54px rgb(var(--bg-rgb) / .92),
      inset 14px 16px 44px rgb(var(--accent2-rgb) / .55),
      0 30px 80px -26px rgb(var(--accent-rgb) / 1);
    transition:transform .45s cubic-bezier(.22,.8,.24,1),box-shadow .45s;
    overflow:hidden}
  .orb .gloss{position:absolute;top:9%;inset-inline-end:13%;width:32%;height:24%;border-radius:50%;
    background:linear-gradient(140deg,rgba(255,255,255,.55),rgba(255,255,255,0) 70%);filter:blur(5px);transform:rotate(-18deg)}
  .orb .spark{position:absolute;width:5px;height:5px;border-radius:50%;background:color-mix(in srgb,var(--accent3) 45%,#fff);
    box-shadow:0 0 12px var(--accent3);opacity:.7;animation:orbSpark 4.2s ease-in-out infinite}
  .orb .spark.s1{top:4%;inset-inline-start:22%;animation-delay:.2s}
  .orb .spark.s2{bottom:12%;inset-inline-start:8%;animation-delay:1.4s;background:color-mix(in srgb,var(--accent2) 30%,#fff);box-shadow:0 0 12px var(--accent2)}
  .orb .spark.s3{top:18%;inset-inline-end:4%;animation-delay:2.6s}

  @keyframes orbHalo{0%,100%{opacity:.72;transform:scale(1)}50%{opacity:1;transform:scale(1.06)}}
  @keyframes orbSpinA{from{transform:translate(-50%,-50%) rotate(0)}to{transform:translate(-50%,-50%) rotate(360deg)}}
  @keyframes orbSpark{0%,100%{opacity:.15;transform:translateY(0)}50%{opacity:.9;transform:translateY(-7px)}}

  /* ---- listening ---- */
  taskly-orb[state="listening"] .halo{animation-duration:1.6s}
  taskly-orb[state="listening"] .r1{animation-duration:6s;border-color:rgb(var(--accent3-rgb) / .55)}
  taskly-orb[state="listening"] .sphere{transform:scale(1.04)}

  /* ---- thinking ---- */
  taskly-orb[state="thinking"] .r1{animation-duration:2.6s}
  taskly-orb[state="thinking"] .r2{animation-duration:3.4s}
  taskly-orb[state="thinking"] .halo{animation-duration:2.4s}
  taskly-orb[state="thinking"] .sphere{transform:scale(.985) rotate(-2deg)}

  /* ---- speaking ---- */
  taskly-orb[state="speaking"] .sphere{
    transform:scale(calc(1 + (var(--level) * .06)));
    box-shadow:inset -16px -20px 54px rgb(var(--bg-rgb) / .9),inset 14px 16px 44px rgb(var(--accent3-rgb) / .5),0 34px 90px -24px rgb(var(--accent3-rgb) / .85);
  }
  taskly-orb[state="speaking"] .halo{background:radial-gradient(circle,rgb(var(--accent3-rgb) / .55),rgb(var(--accent-rgb) / .28) 50%,transparent 72%)}

  /* ---- happy ---- */
  taskly-orb[state="happy"] .halo{background:radial-gradient(circle,rgba(34,197,94,.42),rgb(var(--accent3-rgb) / .26) 48%,transparent 72%);animation-duration:3.2s}
  taskly-orb[state="happy"] .r1{border-color:rgb(var(--accent3-rgb) / .5);animation-duration:9s}
  taskly-orb[state="happy"] .sphere{transform:scale(1.03)}

  /* ---- confused ---- */
  taskly-orb[state="confused"] .ring{border-color:rgba(244,114,182,.45)}
  taskly-orb[state="confused"] .sphere{transform:scale(.98) rotate(1.5deg)}
  taskly-orb[state="confused"] .halo{background:radial-gradient(circle,rgba(244,114,182,.3),rgb(var(--accent-rgb) / .2) 50%,transparent 72%)}

  /* ---- sleepy ---- */
  taskly-orb[state="sleepy"] .halo{animation-duration:9s;opacity:.6}
  taskly-orb[state="sleepy"] .r1{animation-duration:48s}
  taskly-orb[state="sleepy"] .r2{animation-duration:60s}
  taskly-orb[state="sleepy"] .sphere{transform:scale(.975);filter:saturate(.8) brightness(.9)}
  taskly-orb[state="sleepy"] .spark{animation-duration:9s}

  /* ---- interrupted ---- */
  taskly-orb[state="interrupted"] .sphere{transform:scale(.97);filter:saturate(.55)}
  taskly-orb[state="interrupted"] .ring{border-color:rgba(245,158,11,.55)}

  /* ---- docked size: same component, small ---- */
  taskly-orb[size="dock"]{--orb-size:104px}
  taskly-orb[size="dock"] .halo{inset:-26%;filter:blur(11px)}
  taskly-orb[size="dock"] .sphere{width:82%}
  taskly-orb[size="dock"] .r2,
  taskly-orb[size="dock"] .r3,
  taskly-orb[size="dock"] .spark{display:none}
  taskly-orb[size="dock"] .r1{border-color:rgb(var(--accent2-rgb) / .5);animation-duration:14s}
  taskly-orb[size="dock"] .sphere{
    box-shadow:inset -7px -9px 20px rgb(var(--bg-rgb) / .92),inset 6px 7px 18px rgb(var(--accent2-rgb) / .55),0 12px 32px -10px rgb(var(--accent-rgb) / 1)
  }
  taskly-orb[size="dock"] .gloss{filter:blur(2px)}

  @media (max-width:820px){
    taskly-orb{--orb-size:clamp(150px,52vw,210px)}
    taskly-orb[size="dock"]{--orb-size:64px}
  }
  @media (prefers-reduced-motion:reduce){
    .orb *,.orb{animation:none!important;transition:none!important}
    .orb .halo{opacity:.9}
  }`;

  function injectStyle() {
    if (document.getElementById('taskly-orb-style')) return;
    const el = document.createElement('style');
    el.id = 'taskly-orb-style';
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  class TasklyOrb extends HTMLElement {
    static get observedAttributes() { return ['state', 'level']; }

    connectedCallback() {
      injectStyle();
      if (!this.dataset.built) this.build();
      this.applyState(this.getAttribute('state') || 'idle');
    }

    attributeChangedCallback(name, oldV, newV) {
      if (oldV === newV) return;
      if (name === 'state') this.applyState(newV || 'idle');
      if (name === 'level') this.style.setProperty('--level', this.clampLevel(newV));
    }

    clampLevel(v) {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
    }

    build() {
      this.dataset.built = '1';
      this.innerHTML = `<div class="orb">
        <span class="halo"></span>
        <span class="ring r1"></span>
        <span class="ring r2"></span>
        <span class="ring r3"></span>
        <span class="spark s1"></span>
        <span class="spark s2"></span>
        <span class="spark s3"></span>
        <span class="sphere">
          <taskly-face expression="neutral"></taskly-face>
          <span class="gloss"></span>
        </span>
      </div>`;
      this.style.setProperty('--level', this.clampLevel(this.getAttribute('level')));
      this.faceEl = this.querySelector('taskly-face');
    }

    applyState(state) {
      const next = Object.prototype.hasOwnProperty.call(STATE_EXPRESSION, state) ? state : 'idle';
      this.setAttribute('aria-label', `حالة المساعد: ${next}`);
      this.setAttribute('role', 'img');
      this.dataset.current = next;
      const root = this.querySelector('.orb');
      if (root) root.dataset.state = next;
      if (!this.faceEl) this.faceEl = this.querySelector('taskly-face');
      if (this.faceEl) this.faceEl.expression = STATE_EXPRESSION[next];
      this.dispatchEvent(new CustomEvent('orbstate', { detail: next, bubbles: true }));
    }

    setState(state) {
      this.setAttribute('state', state);
    }

    setLevel(level) {
      this.style.setProperty('--level', this.clampLevel(level));
    }
  }

  customElements.define('taskly-orb', TasklyOrb);
})();
