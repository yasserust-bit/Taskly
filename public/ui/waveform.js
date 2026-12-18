'use strict';

/* ============================================================
   <taskly-waveform> · the dynamic audio waveform of the hero.
   Bars are CSS only; the state sets the amplitude envelope.
   No microphone capture, no per-frame JavaScript.
   ============================================================ */
(function () {
  if (customElements.get('taskly-waveform')) return;

  const BARS = 48;

  const CSS = `
  taskly-waveform{display:block;--amp:.22;transition:--amp .4s}
  .wave{display:flex;align-items:center;justify-content:center;gap:3px;height:56px;width:min(440px,72vw)}
  .wave i{flex:1;max-width:4px;border-radius:99px;height:calc(6px + (var(--h) * 34px));
    background:linear-gradient(180deg,var(--accent2),var(--accent3));opacity:.9;
    transform:scaleY(var(--amp));transform-origin:center;
    transition:transform .28s cubic-bezier(.22,.8,.24,1),opacity .3s,background .3s;
    animation:wavePulse 1.8s ease-in-out infinite;animation-delay:calc(var(--i) * -42ms)}
  taskly-waveform[state="listening"]{--amp:.62}
  taskly-waveform[state="thinking"]{--amp:.38}
  taskly-waveform[state="speaking"]{--amp:.95}
  taskly-waveform[state="interrupted"]{--amp:.16}
  taskly-waveform[state="interrupted"] .wave i{background:linear-gradient(180deg,#F59E0B,var(--accent2));opacity:.65}
  taskly-waveform[state="thinking"] .wave i{background:linear-gradient(180deg,var(--accent2),var(--accent3))}
  @keyframes wavePulse{0%,100%{opacity:.55}50%{opacity:1}}
  @media (max-width:820px){.wave{height:44px;gap:2px;width:min(320px,80vw)}}
  @media (prefers-reduced-motion:reduce){.wave i{animation:none;transform:scaleY(.3)}}
  `;

  function injectStyle() {
    if (document.getElementById('taskly-wave-style')) return;
    const el = document.createElement('style');
    el.id = 'taskly-wave-style';
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  class TasklyWaveform extends HTMLElement {
    static get observedAttributes() { return ['state', 'level']; }

    connectedCallback() {
      injectStyle();
      if (!this.dataset.built) this.build();
      this.dataset.current = this.getAttribute('state') || 'idle';
    }

    attributeChangedCallback(name, oldV, newV) {
      if (oldV === newV) return;
      if (name === 'state') this.dataset.current = newV || 'idle';
      if (name === 'level') {
        const n = Number(newV);
        const amp = Number.isFinite(n) ? 0.2 + Math.max(0, Math.min(1, n)) * 0.8 : null;
        if (amp !== null) this.style.setProperty('--amp', amp.toFixed(2));
      }
    }

    build() {
      this.dataset.built = '1';
      const bars = [];
      for (let i = 0; i < BARS; i++) {
        const center = 1 - Math.abs(i - (BARS - 1) / 2) / ((BARS - 1) / 2);
        const h = (0.24 + center * 0.62 + Math.abs(Math.sin(i * 1.7)) * 0.24).toFixed(2);
        bars.push(`<i style="--i:${i};--h:${h}"></i>`);
      }
      this.innerHTML = `<div class="wave" role="img" aria-label="شكل الموجة الصوتية">${bars.join('')}</div>`;
    }

    setState(state) {
      this.setAttribute('state', state);
    }
  }

  customElements.define('taskly-waveform', TasklyWaveform);
})();
