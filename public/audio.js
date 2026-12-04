'use strict';

window.TasklyAudio = (() => {
  let ctx = null;
  let musicState = { playing: false, track: 'rain', volume: 0.45, nodes: [], master: null, timers: [] };

  function ensureCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => { });
    return ctx;
  }

  // Feature 9: Timer completion chime + Browser Notification + Mobile Vibration
  function playChime() {
    const ac = ensureCtx();
    if (!ac) return;
    const now = ac.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6
    notes.forEach((freq, i) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.16);
      gain.gain.setValueAtTime(0.0001, now + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.22, now + i * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.16 + 0.9);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now + i * 0.16);
      osc.stop(now + i * 0.16 + 0.95);
    });
  }

  function triggerAlert({ title, body, soundEnabled = true, notifEnabled = true, vibrateEnabled = true }) {
    if (soundEnabled) playChime();
    if (vibrateEnabled && navigator.vibrate) {
      try { navigator.vibrate([220, 100, 220, 100, 320]); } catch (_) { }
    }
    if (notifEnabled && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title || 'Taskly · انتهى التايمر', {
          body: body || 'خلصت الجلسة! مبروك.',
          tag: 'taskly-timer'
        });
      } catch (_) { }
    }
  }

  async function requestNotificationPermission() {
    if (!('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'granted') return 'granted';
    try {
      return await Notification.requestPermission();
    } catch {
      return 'denied';
    }
  }

  // Feature 10: Generative Calm Ambient Music for Focus Room
  function createNoiseBuffer(ac, type = 'pink') {
    const seconds = 4;
    const len = ac.sampleRate * seconds;
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    if (type === 'brown') {
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (last + 0.02 * white) / 1.02;
        last = data[i];
        data[i] *= 3.2;
      }
    } else {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.08;
        b6 = white * 0.115926;
      }
    }
    return buf;
  }

  function stopMusic() {
    musicState.timers.forEach(id => clearInterval(id));
    musicState.timers = [];
    const oldNodes = musicState.nodes;
    const oldMaster = musicState.master;
    musicState.nodes = [];
    musicState.master = null;
    musicState.playing = false;

    if (ctx && oldMaster) {
      try {
        oldMaster.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.12);
      } catch (_) { }
      setTimeout(() => {
        oldNodes.forEach(n => { try { n.stop && n.stop(); n.disconnect && n.disconnect(); } catch (_) { } });
        try { oldMaster.disconnect(); } catch (_) { }
      }, 350);
    } else {
      oldNodes.forEach(n => { try { n.stop && n.stop(); n.disconnect && n.disconnect(); } catch (_) { } });
    }
  }

  function startMusic(track = musicState.track, volume = musicState.volume) {
    stopMusic();
    const ac = ensureCtx();
    if (!ac) return false;
    musicState.track = track || 'rain';
    musicState.volume = Math.max(0, Math.min(1, Number(volume) ?? 0.45));

    const master = ac.createGain();
    master.gain.setValueAtTime(0.0001, ac.currentTime);
    master.gain.setTargetAtTime(musicState.volume * 0.6, ac.currentTime, 0.4);
    master.connect(ac.destination);
    musicState.master = master;
    musicState.playing = true;

    if (musicState.track === 'rain') {
      const src = ac.createBufferSource();
      src.buffer = createNoiseBuffer(ac, 'pink');
      src.loop = true;
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1100;
      const hp = ac.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 180;
      src.connect(hp);
      hp.connect(lp);
      lp.connect(master);
      src.start();
      musicState.nodes.push(src, lp, hp);
    } else if (musicState.track === 'brown') {
      const src = ac.createBufferSource();
      src.buffer = createNoiseBuffer(ac, 'brown');
      src.loop = true;
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      src.connect(lp);
      lp.connect(master);
      src.start();
      musicState.nodes.push(src, lp);
    } else if (musicState.track === 'pad' || musicState.track === 'night') {
      const chords = [
        [220, 261.63, 329.63],   // Am
        [174.61, 220, 261.63],   // F
        [196, 246.94, 293.66],   // G
        [164.81, 196, 246.94]    // Em
      ];
      let chordIdx = 0;
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = musicState.track === 'night' ? 500 : 780;
      lp.connect(master);
      musicState.nodes.push(lp);

      const oscs = chords[0].map((freq, i) => {
        const osc = ac.createOscillator();
        const g = ac.createGain();
        osc.type = i === 0 ? 'sine' : 'triangle';
        osc.frequency.value = freq;
        g.gain.value = 0.14;
        osc.connect(g);
        g.connect(lp);
        osc.start();
        musicState.nodes.push(osc, g);
        return osc;
      });

      const iv = setInterval(() => {
        if (!musicState.playing || !ctx) return;
        chordIdx = (chordIdx + 1) % chords.length;
        const ch = chords[chordIdx];
        oscs.forEach((osc, i) => {
          osc.frequency.setTargetAtTime(ch[i], ctx.currentTime, 0.8);
        });
      }, 6000);
      musicState.timers.push(iv);

      if (musicState.track === 'night') {
        const rainLayer = ac.createBufferSource();
        rainLayer.buffer = createNoiseBuffer(ac, 'brown');
        rainLayer.loop = true;
        const g = ac.createGain();
        g.gain.value = 0.25;
        rainLayer.connect(g);
        g.connect(lp);
        rainLayer.start();
        musicState.nodes.push(rainLayer, g);
      }
    }
    return true;
  }

  function setVolume(vol) {
    musicState.volume = Math.max(0, Math.min(1, Number(vol) || 0));
    if (ctx && musicState.master && musicState.playing) {
      musicState.master.gain.setTargetAtTime(musicState.volume * 0.6, ctx.currentTime, 0.08);
    }
  }

  function toggleMusic(track, volume) {
    if (musicState.playing) {
      stopMusic();
      return false;
    }
    return startMusic(track, volume);
  }

  function getMusicState() {
    return { playing: musicState.playing, track: musicState.track, volume: musicState.volume };
  }

  return {
    playChime,
    triggerAlert,
    requestNotificationPermission,
    startMusic,
    stopMusic,
    setVolume,
    toggleMusic,
    getMusicState
  };
})();
