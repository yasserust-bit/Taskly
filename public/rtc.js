'use strict';

window.TasklyRTC = (() => {
  let ws = null;
  let roomId = null;
  let localStream = null;
  let audioCtx = null;
  let analyser = null;
  let speakIv = null;
  let speakTickIv = null;
  let muted = true;
  let lastSpeaking = false;
  const peers = new Map(); // remoteUserId -> { pc, audioEl }
  const listeners = new Set();

  let ICE_CFG = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ]
  };

  function emit(ev) {
    listeners.forEach(fn => { try { fn(ev); } catch (_) {} });
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  async function refreshIceConfig(token) {
    if (!token) return;
    try {
      const res = await fetch('/api/rtc/config', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const cfg = await res.json();
        if (Array.isArray(cfg.iceServers) && cfg.iceServers.length) {
          ICE_CFG = { iceServers: cfg.iceServers };
        }
      }
    } catch (_) {}
  }

  async function connect() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    const token = window.TasklyAuth ? await window.TasklyAuth.getIdToken() : null;
    if (!token) return;
    await refreshIceConfig(token);

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(token)}`);
    ws.onopen = () => emit({ type: 'ws-open' });
    ws.onclose = () => {
      emit({ type: 'ws-close' });
      cleanupAllPeers();
    };
    ws.onmessage = async e => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }

      if (msg.type === 'peer-joined') {
        await createOfferTo(msg.userId);
      } else if (msg.type === 'peer-left') {
        closePeer(msg.userId);
      } else if (msg.type === 'rtc-offer') {
        await handleOffer(msg.fromUserId, msg.offer);
      } else if (msg.type === 'rtc-answer') {
        const p = peers.get(msg.fromUserId);
        if (p && p.pc) await p.pc.setRemoteDescription(new RTCSessionDescription(msg.answer));
      } else if (msg.type === 'rtc-ice') {
        const p = peers.get(msg.fromUserId);
        if (p && p.pc && msg.candidate) {
          try { await p.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch (_) {}
        }
      } else if (msg.type === 'force-mute') {
        setMuted(!!msg.muted, false);
      } else if (msg.type === 'room-kicked' || msg.type === 'room-ended' || msg.type === 'room-left') {
        cleanupMedia();
        roomId = null;
      }

      emit(msg);
    };
  }

  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  async function ensureMic(startMuted = true) {
    muted = startMuted;
    if (!localStream && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        localStream.getAudioTracks().forEach(t => (t.enabled = !muted));
        startSpeakingMonitor();
      } catch (_) {
        localStream = null;
      }
    } else if (localStream) {
      localStream.getAudioTracks().forEach(t => (t.enabled = !muted));
    }
    return !!localStream;
  }

  function startSpeakingMonitor() {
    if (!localStream || speakIv) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
      const src = audioCtx.createMediaStreamSource(localStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      speakIv = setInterval(() => {
        if (!roomId || muted || !analyser) {
          if (lastSpeaking) {
            lastSpeaking = false;
            send({ type: 'voice-state', muted, speaking: false });
          }
          return;
        }
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / data.length;
        const speaking = avg > 14;
        if (speaking !== lastSpeaking) {
          lastSpeaking = speaking;
          send({ type: 'voice-state', muted, speaking });
        }
      }, 250);

      speakTickIv = setInterval(() => {
        if (roomId && !muted && lastSpeaking) {
          send({ type: 'speaking-tick' });
        }
      }, 5000);
    } catch (_) {}
  }

  function createPeer(remoteUserId) {
    closePeer(remoteUserId);
    const pc = new RTCPeerConnection(ICE_CFG);
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.style.display = 'none';
    document.body.appendChild(audioEl);

    if (localStream) {
      localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    } else {
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }

    pc.onicecandidate = ev => {
      if (ev.candidate) {
        send({ type: 'rtc-ice', toUserId: remoteUserId, candidate: ev.candidate });
      }
    };
    pc.ontrack = ev => {
      if (ev.streams && ev.streams[0]) {
        audioEl.srcObject = ev.streams[0];
        audioEl.play().catch(() => {});
      }
    };

    peers.set(remoteUserId, { pc, audioEl });
    return pc;
  }

  async function createOfferTo(remoteUserId) {
    const pc = createPeer(remoteUserId);
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      send({ type: 'rtc-offer', toUserId: remoteUserId, offer });
    } catch (_) {}
  }

  async function handleOffer(fromUserId, offer) {
    const pc = createPeer(fromUserId);
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      send({ type: 'rtc-answer', toUserId: fromUserId, answer });
    } catch (_) {}
  }

  function closePeer(remoteUserId) {
    const p = peers.get(remoteUserId);
    if (!p) return;
    try { p.pc.close(); } catch (_) {}
    try { p.audioEl.remove(); } catch (_) {}
    peers.delete(remoteUserId);
  }

  function cleanupAllPeers() {
    for (const id of Array.from(peers.keys())) closePeer(id);
  }

  function cleanupMedia() {
    cleanupAllPeers();
    clearInterval(speakIv); speakIv = null;
    clearInterval(speakTickIv); speakTickIv = null;
    if (localStream) {
      localStream.getTracks().forEach(t => t.stop());
      localStream = null;
    }
    if (audioCtx) {
      try { audioCtx.close(); } catch (_) {}
      audioCtx = null;
      analyser = null;
    }
    lastSpeaking = false;
  }

  async function joinRoom({ id, code, asTeacher }) {
    await connect();
    roomId = id || code;
    await ensureMic(!asTeacher);
    const attemptJoin = () => send({ type: 'join-room', roomId: id, code });
    if (ws && ws.readyState === WebSocket.OPEN) attemptJoin();
    else if (ws) ws.addEventListener('open', attemptJoin, { once: true });
  }

  function leaveRoom() {
    send({ type: 'leave-room' });
    cleanupMedia();
    roomId = null;
  }

  async function setMuted(val, notify = true) {
    muted = !!val;
    if (!muted && !localStream) {
      await ensureMic(false);
      for (const uidKey of peers.keys()) {
        await createOfferTo(uidKey);
      }
    }
    if (localStream) {
      localStream.getAudioTracks().forEach(t => (t.enabled = !muted));
    }
    if (notify) send({ type: 'voice-state', muted, speaking: false });
    return muted;
  }

  function disconnect() {
    cleanupMedia();
    roomId = null;
    if (ws) { try { ws.close(); } catch (_) {} ws = null; }
  }

  return {
    connect,
    disconnect,
    subscribe,
    send,
    joinRoom,
    leaveRoom,
    setMuted,
    isMuted: () => muted,
    getRoomId: () => roomId
  };
})();
