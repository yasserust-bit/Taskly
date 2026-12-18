'use strict';

/* ============================================================
   TasklyUI · tiny state bridge for the shell
   No framework, no re-render. Components subscribe and update
   their own DOM when something changes.
   ============================================================ */
(function () {
  const STATES = ['idle', 'listening', 'thinking', 'speaking', 'happy', 'confused', 'sleepy', 'interrupted'];

  const listeners = new Map();

  const companion = {
    state: 'idle',
    label: 'في الانتظار',
    since: 0
  };

  function on(event, handler) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(handler);
    return () => listeners.get(event)?.delete(handler);
  }

  function emit(event, payload) {
    const set = listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      try { fn(payload); } catch (err) { console.error('[TasklyUI]', err); }
    }
  }

  const LABELS = {
    idle: 'في الانتظار',
    listening: 'بيسمعك دلوقتي',
    thinking: 'جارٍ التفكير',
    speaking: 'بيتكلم',
    happy: 'فرحان',
    confused: 'مش فاهم',
    sleepy: 'نايم شوية',
    interrupted: 'اتقاطع'
  };

  function setCompanionState(next) {
    if (!STATES.includes(next) || next === companion.state) return companion.state;
    companion.state = next;
    companion.label = LABELS[next];
    companion.since = Date.now();
    emit('companion', { ...companion });
    return next;
  }

  function getCompanionState() {
    return { ...companion };
  }

  function setCompanionLevel(level) {
    emit('level', Math.max(0, Math.min(1, Number(level) || 0)));
  }

  window.TasklyUI = {
    STATES,
    on,
    emit,
    setCompanionState,
    getCompanionState,
    setCompanionLevel,
    labels: LABELS
  };
})();
