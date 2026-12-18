'use strict';

/* ============================================================
   <taskly-face> · the companion face.
   One component, used at every size: hero orb and docked face.
   Expressions: neutral | listening | thinking | speaking |
                happy | confused | sleepy
   API: face.expression = 'happy'
   CSS owns all motion; nothing runs per frame.
   ============================================================ */
(function () {
  if (customElements.get('taskly-face')) return;

  const EXPRESSIONS = ['neutral', 'listening', 'thinking', 'speaking', 'happy', 'confused', 'sleepy'];

  const CSS = `
  taskly-face{position:absolute;inset:0;display:block;pointer-events:none}
  taskly-face .fc{position:absolute;inset:0;display:block}
  taskly-face .fc-eye{
    position:absolute;top:40%;width:9.5%;height:14%;border-radius:50%;
    background:var(--fc-eye,var(--accent3));
    box-shadow:0 0 18px rgb(var(--accent3-rgb) / .95),0 0 40px rgb(var(--accent3-rgb) / .45);
    transition:height .28s ease,top .28s ease,border-radius .28s ease,
      background .28s ease,box-shadow .28s ease,opacity .28s ease;
    animation:fcBlink 6.4s ease-in-out infinite;
    transform-origin:50% 50%
  }
  taskly-face .fc-eye.l{left:34%}
  taskly-face .fc-eye.r{left:56.5%}
  taskly-face .fc-mouth{
    position:absolute;left:50%;bottom:28%;
    width:16%;height:calc(5.5% + (var(--level,0) * 5%));
    border-radius:99px;background:rgb(var(--accent3-rgb) / .8);
    box-shadow:0 0 14px rgb(var(--accent3-rgb) / .8);
    transform:translateX(-50%);
    transition:height .28s ease,width .28s ease,bottom .28s ease,border-radius .28s ease,
      background .28s ease,transform .28s ease
  }

  /* ---- listening: wide eyes, small open mouth ---- */
  taskly-face[data-expression="listening"] .fc-eye{height:18%;background:color-mix(in srgb,var(--accent3) 60%,#fff)}
  taskly-face[data-expression="listening"] .fc-mouth{height:7.5%;width:12%;background:color-mix(in srgb,var(--accent3) 70%,#fff)}

  /* ---- thinking: narrow eyes that look up, flat mouth ---- */
  taskly-face[data-expression="thinking"] .fc-eye{
    height:3.4%;border-radius:3px;background:color-mix(in srgb,var(--accent2) 55%,#fff);opacity:.9;
    box-shadow:0 0 18px rgb(var(--accent2-rgb) / .9);animation:fcDart 2.6s ease-in-out infinite
  }
  taskly-face[data-expression="thinking"] .fc-eye.r{animation-delay:.35s}
  taskly-face[data-expression="thinking"] .fc-mouth{
    height:4%;width:11%;background:rgba(196,181,253,.7);box-shadow:0 0 12px rgb(var(--accent2-rgb) / .7)
  }

  /* ---- speaking: mouth pulses with the answer ---- */
  taskly-face[data-expression="speaking"] .fc-eye{height:13%}
  taskly-face[data-expression="speaking"] .fc-mouth{
    animation:fcTalk .34s ease-in-out infinite alternate;
    height:calc(7% + (var(--level,0) * 6%));width:19%
  }

  /* ---- happy: bright eyes, big smile ---- */
  taskly-face[data-expression="happy"] .fc-eye{
    height:9.5%;top:42%;border-radius:99px 99px 40% 40%;
    background:color-mix(in srgb,var(--accent3) 55%,#fff);box-shadow:0 0 22px rgba(125,249,255,1),0 0 46px rgb(var(--accent3-rgb) / .6)
  }
  taskly-face[data-expression="happy"] .fc-mouth{
    width:23%;height:9.5%;bottom:26%;border-radius:4px 4px 99px 99px;
    background:rgb(var(--accent3-rgb) / .95);box-shadow:0 0 20px rgb(var(--accent3-rgb) / .9)
  }
  taskly-face[data-expression="happy"] .fc{animation:fcHappy 1.2s ease-in-out 2}

  /* ---- confused: uneven eyes, tilted mouth ---- */
  taskly-face[data-expression="confused"] .fc-eye.l{top:36.5%;height:17%}
  taskly-face[data-expression="confused"] .fc-eye.r{top:43%;height:10%;opacity:.85}
  taskly-face[data-expression="confused"] .fc-mouth{
    width:14%;height:6%;border-radius:2px 99px 2px 99px;
    transform:translateX(-50%) rotate(-9deg);
    background:rgba(244,114,182,.85);box-shadow:0 0 14px rgba(244,114,182,.75)
  }

  /* ---- sleepy: half-closed eyes, tiny round mouth ---- */
  taskly-face[data-expression="sleepy"] .fc-eye{
    height:2.8%;border-radius:3px;background:color-mix(in srgb,var(--accent3) 60%,#fff);opacity:.6;
    box-shadow:0 0 10px rgb(var(--accent3-rgb) / .6);animation:fcSleep 5.4s ease-in-out infinite
  }
  taskly-face[data-expression="sleepy"] .fc-mouth{
    width:7%;height:7%;bottom:30%;background:rgb(var(--accent3-rgb) / .45);box-shadow:none;
    animation:fcSleep 5.4s ease-in-out infinite
  }

  @keyframes fcBlink{0%,93%,100%{transform:scaleY(1)}96%{transform:scaleY(.1)}}
  @keyframes fcDart{0%,100%{transform:translateY(0)}50%{transform:translateY(-16%)}}
  @keyframes fcTalk{from{transform:translateX(-50%) scaleY(.5)}to{transform:translateX(-50%) scaleY(1.3)}}
  @keyframes fcSleep{0%,100%{transform:scaleY(.9)}50%{transform:scaleY(1.05)}}
  @keyframes fcHappy{0%,100%{transform:translateY(0)}40%{transform:translateY(-3%)}}

  @media (prefers-reduced-motion:reduce){
    taskly-face *{animation:none!important;transition:none!important}
  }`;

  function injectStyle() {
    if (document.getElementById('taskly-face-style')) return;
    const el = document.createElement('style');
    el.id = 'taskly-face-style';
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  class TasklyFace extends HTMLElement {
    static get observedAttributes() { return ['expression']; }

    connectedCallback() {
      injectStyle();
      if (!this.dataset.built) {
        this.dataset.built = '1';
        this.innerHTML = '<span class="fc"><span class="fc-eye l"></span><span class="fc-eye r"></span><span class="fc-mouth"></span></span>';
      }
      this.apply();
    }

    attributeChangedCallback(name, oldV, newV) {
      if (oldV === newV) return;
      this.apply();
    }

    apply() {
      const wanted = this.getAttribute('expression') || 'neutral';
      const next = EXPRESSIONS.includes(wanted) ? wanted : 'neutral';
      this.dataset.expression = next;
      return next;
    }

    set expression(value) {
      this.setAttribute('expression', EXPRESSIONS.includes(value) ? value : 'neutral');
    }

    get expression() {
      return this.dataset.expression || 'neutral';
    }
  }

  customElements.define('taskly-face', TasklyFace);
  window.TasklyFaceExpressions = EXPRESSIONS;
})();
