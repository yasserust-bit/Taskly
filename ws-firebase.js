'use strict';

/**
 * ws-firebase.js — Authenticated WebSocket server for Focus Rooms & WebRTC signaling
 *
 * Authenticates every upgrade request using Firebase ID tokens (`?token=<idToken>`).
 * Supports up to 5 participants per room, teacher/listener roles, WebRTC mesh signaling,
 * real-time room session timer, online quizzes, and rate-limited interaction scoring.
 */

const crypto = require('node:crypto');
const fs_store = require('./firestore');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// Hard limits so a single socket cannot exhaust memory or the event loop.
const MAX_WS_MESSAGE_BYTES = 32 * 1024; // largest accepted client frame
const MAX_WS_BUFFER_BYTES = 64 * 1024; // unparsed socket buffer cap
const WS_MSG_WINDOW_MS = 10 * 1000; // per-socket message budget window
const WS_MSG_MAX_PER_WINDOW = 80; // frames a socket may send per window

const NODE_ENV = process.env.NODE_ENV || 'development';
const ALLOWED_WS_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(o => o.trim())
    .map(o => {
      try { return o ? new URL(o).origin : ''; } catch (_) { return ''; }
    })
    .filter(Boolean)
);

// Browsers always send Origin on a WebSocket handshake. A missing Origin is allowed
// for non-browser clients (smoke tests); anything else must be same-host or allow-listed.
function isAllowedWsOrigin(origin, hostHeader) {
  if (!origin) return true;
  let parsed;
  try { parsed = new URL(origin); } catch (_) { return false; }
  if (hostHeader && parsed.host === hostHeader) return true;
  if (ALLOWED_WS_ORIGINS.has(parsed.origin)) return true;
  if (NODE_ENV !== 'production' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) return true;
  return false;
}

function closeSocket(ws, code, reason) {
  ws.closed = true;
  try {
    const payload = Buffer.alloc(2 + Buffer.byteLength(reason));
    payload.writeUInt16BE(code, 0);
    payload.write(reason, 2);
    const frame = Buffer.alloc(2);
    frame[0] = 0x88;
    frame[1] = payload.length;
    ws.socket.write(Buffer.concat([frame, payload]));
  } catch (_) {}
  try { ws.socket.destroy(); } catch (_) {}
}

function consumeMessageBudget(ws) {
  const now = Date.now();
  if (!ws.msgWindowStart || now - ws.msgWindowStart > WS_MSG_WINDOW_MS) {
    ws.msgWindowStart = now;
    ws.msgCount = 0;
  }
  ws.msgCount += 1;
  return ws.msgCount <= WS_MSG_MAX_PER_WINDOW;
}

// roomId -> Map<userId, { ws, user, role, muted, speaking, handRaised, lastMsgAt, lastSpeakTick }>
const activeRooms = new Map();
// roomId -> { running, totalSec, remainingSec, endsAt, iv }
const roomTimers = new Map();
// userId -> Set<ws>
const userSockets = new Map();

function encodeFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendWs(ws, obj) {
  if (!ws || ws.destroyed || ws.closed) return;
  try {
    ws.socket.write(encodeFrame(JSON.stringify(obj)));
  } catch (_) {}
}

function broadcastRoom(roomId, obj, exceptUserId = null) {
  const members = activeRooms.get(roomId);
  if (!members) return;
  for (const [uidKey, m] of members.entries()) {
    if (exceptUserId && uidKey === exceptUserId) continue;
    sendWs(m.ws, obj);
  }
}

function getTimerState(roomId) {
  const t = roomTimers.get(roomId);
  if (!t) return { running: false, remainingSec: 25 * 60, totalSec: 25 * 60 };
  const remainingSec = t.running ? Math.max(0, Math.ceil((t.endsAt - Date.now()) / 1000)) : t.remainingSec;
  return { running: t.running, remainingSec, totalSec: t.totalSec };
}

async function getRoomSnapshot(roomId) {
  const room = await fs_store.getRoomByIdOrCode(roomId);
  if (!room) return null;
  const membersMap = activeRooms.get(room.id) || new Map();
  const participants = Array.from(membersMap.values()).map(m => ({
    userId: m.user.uid,
    name: m.user.displayName || m.user.username,
    username: m.user.username,
    photoURL: m.user.photoURL || '',
    role: m.role,
    muted: m.muted,
    speaking: m.speaking,
    handRaised: m.handRaised
  }));
  const [leaderboard, activeQuiz] = await Promise.all([
    fs_store.getRoomLeaderboard(room.id),
    fs_store.getActiveRoomQuiz(room.id)
  ]);

  return {
    room: {
      id: room.id,
      code: room.code,
      title: room.title,
      subjectName: room.subjectName || '',
      hostId: room.hostId,
      maxParticipants: room.maxParticipants || 5,
      status: room.status
    },
    participants,
    leaderboard,
    activeQuiz,
    timer: getTimerState(room.id)
  };
}

function leaveCurrentRoom(ws) {
  const roomId = ws.roomId;
  if (!roomId) return;
  const members = activeRooms.get(roomId);
  if (members) {
    members.delete(ws.user.uid);
    getRoomSnapshot(roomId).then(snap => {
      if (snap) broadcastRoom(roomId, { type: 'room-state', ...snap });
    }).catch(() => {});
    broadcastRoom(roomId, { type: 'peer-left', userId: ws.user.uid });
    if (members.size === 0) {
      activeRooms.delete(roomId);
      const t = roomTimers.get(roomId);
      if (t?.iv) clearInterval(t.iv);
      roomTimers.delete(roomId);
    }
  }
  ws.roomId = null;
}

async function handleClientMessage(ws, msg) {
  const userId = ws.user.uid;

  switch (msg.type) {
    case 'join-room': {
      const room = await fs_store.getRoomByIdOrCode(msg.roomId || msg.code);
      if (!room || room.status !== 'open') {
        sendWs(ws, { type: 'room-error', error: 'الروم غير موجودة أو انتهت.' });
        return;
      }
      if (ws.roomId && ws.roomId !== room.id) leaveCurrentRoom(ws);

      let members = activeRooms.get(room.id);
      if (!members) {
        members = new Map();
        activeRooms.set(room.id, members);
      }
      if (!members.has(userId) && members.size >= (room.maxParticipants || 5)) {
        sendWs(ws, { type: 'room-error', error: `الروم ممتلئة (الحد الأقصى ${room.maxParticipants || 5} أشخاص).` });
        return;
      }

      const role = room.hostId === userId ? 'teacher' : 'listener';
      await fs_store.upsertRoomParticipant(room.id, userId, role);

      members.set(userId, {
        ws,
        user: ws.user,
        role,
        muted: role !== 'teacher',
        speaking: false,
        handRaised: false,
        lastMsgAt: 0,
        lastSpeakTick: 0
      });
      ws.roomId = room.id;

      const snap = await getRoomSnapshot(room.id);
      sendWs(ws, { type: 'room-joined', ...snap });
      broadcastRoom(room.id, { type: 'room-state', ...snap }, userId);
      broadcastRoom(room.id, { type: 'peer-joined', userId, name: ws.user.displayName || ws.user.username, role }, userId);
      break;
    }

    case 'leave-room': {
      leaveCurrentRoom(ws);
      sendWs(ws, { type: 'room-left' });
      break;
    }

    case 'voice-state': {
      if (!ws.roomId) return;
      const m = activeRooms.get(ws.roomId)?.get(userId);
      if (!m) return;
      if (typeof msg.muted === 'boolean') m.muted = msg.muted;
      if (typeof msg.speaking === 'boolean') m.speaking = msg.speaking && !m.muted;
      if (typeof msg.handRaised === 'boolean') m.handRaised = msg.handRaised;
      broadcastRoom(ws.roomId, {
        type: 'voice-state-update',
        userId,
        muted: m.muted,
        speaking: m.speaking,
        handRaised: m.handRaised
      });
      break;
    }

    case 'teacher-action': {
      if (!ws.roomId) return;
      const members = activeRooms.get(ws.roomId);
      const me = members?.get(userId);
      if (!me || me.role !== 'teacher') return;
      const target = members.get(msg.targetUserId);
      if (!target) return;
      if (msg.action === 'mute') {
        target.muted = true;
        target.speaking = false;
        sendWs(target.ws, { type: 'force-mute', muted: true });
      } else if (msg.action === 'unmute') {
        target.muted = false;
        target.handRaised = false;
        sendWs(target.ws, { type: 'force-mute', muted: false });
      } else if (msg.action === 'kick') {
        sendWs(target.ws, { type: 'room-kicked', reason: 'المدرّس أخرجك من الروم' });
        leaveCurrentRoom(target.ws);
      }
      const snap = await getRoomSnapshot(ws.roomId);
      if (snap) broadcastRoom(ws.roomId, { type: 'room-state', ...snap });
      break;
    }

    case 'speaking-tick': {
      if (!ws.roomId) return;
      const m = activeRooms.get(ws.roomId)?.get(userId);
      if (!m || m.muted) return;
      const now = Date.now();
      // Anti-farming throttle: at least 4.5s between 5s speak ticks
      if (now - m.lastSpeakTick < 4500) return;
      m.lastSpeakTick = now;
      await fs_store.incrementRoomActivity(ws.roomId, userId, { speakDelta: 5 });
      const leaderboard = await fs_store.getRoomLeaderboard(ws.roomId);
      broadcastRoom(ws.roomId, { type: 'leaderboard-update', leaderboard });
      break;
    }

    case 'room-chat': {
      if (!ws.roomId) return;
      const text = String(msg.text || '').trim().slice(0, 400);
      if (!text) return;
      const m = activeRooms.get(ws.roomId)?.get(userId);
      const now = Date.now();
      const isQuestion = !!msg.isQuestion || text.includes('?') || text.includes('؟');
      // Meaningful participation check (length >= 6 + 6s cooldown against farming)
      if (m && text.length >= 6 && now - m.lastMsgAt >= 6000) {
        m.lastMsgAt = now;
        await fs_store.incrementRoomActivity(ws.roomId, userId, isQuestion ? { qDelta: 1 } : { msgDelta: 1 });
      }
      broadcastRoom(ws.roomId, {
        type: 'room-chat',
        id: fs_store.uid(),
        userId,
        name: ws.user.displayName || ws.user.username,
        role: m?.role || 'listener',
        isQuestion,
        text,
        ts: now
      });
      const leaderboard = await fs_store.getRoomLeaderboard(ws.roomId);
      broadcastRoom(ws.roomId, { type: 'leaderboard-update', leaderboard });
      break;
    }

    case 'room-timer': {
      if (!ws.roomId) return;
      const me = activeRooms.get(ws.roomId)?.get(userId);
      if (!me || me.role !== 'teacher') return;
      const prev = roomTimers.get(ws.roomId);
      if (prev?.iv) clearInterval(prev.iv);

      if (msg.action === 'start') {
        const mins = Math.min(180, Math.max(5, Number(msg.minutes) || 25));
        const totalSec = prev && prev.remainingSec > 0 && !msg.reset ? prev.totalSec : mins * 60;
        const remainingSec = prev && prev.remainingSec > 0 && !msg.reset ? prev.remainingSec : mins * 60;
        const endsAt = Date.now() + remainingSec * 1000;
        const tObj = { running: true, totalSec, remainingSec, endsAt, iv: null };
        tObj.iv = setInterval(() => {
          const cur = getTimerState(ws.roomId);
          if (cur.remainingSec <= 0) {
            clearInterval(tObj.iv);
            tObj.running = false;
            tObj.remainingSec = 0;
            broadcastRoom(ws.roomId, { type: 'room-timer-update', ...getTimerState(ws.roomId), finished: true });
          }
        }, 1000);
        roomTimers.set(ws.roomId, tObj);
      } else if (msg.action === 'pause' && prev) {
        prev.remainingSec = Math.max(0, Math.ceil((prev.endsAt - Date.now()) / 1000));
        prev.running = false;
      } else if (msg.action === 'reset') {
        const mins = Math.min(180, Math.max(5, Number(msg.minutes) || 25));
        roomTimers.set(ws.roomId, { running: false, totalSec: mins * 60, remainingSec: mins * 60, endsAt: 0, iv: null });
      }
      broadcastRoom(ws.roomId, { type: 'room-timer-update', ...getTimerState(ws.roomId) });
      break;
    }

    case 'quiz-start': {
      if (!ws.roomId) return;
      const me = activeRooms.get(ws.roomId)?.get(userId);
      if (!me || me.role !== 'teacher') return;
      const questions = Array.isArray(msg.questions) ? msg.questions.slice(0, 10) : [];
      if (!questions.length) return;
      const quiz = await fs_store.createRoomQuiz(ws.roomId, userId, { title: msg.title, questions });
      const safeQs = quiz.questions.map((q, index) => ({ index, q: q.q, options: q.options }));
      broadcastRoom(ws.roomId, { type: 'quiz-started', quiz: { id: quiz.id, title: quiz.title, questions: safeQs } });
      break;
    }

    case 'quiz-answer': {
      if (!ws.roomId) return;
      try {
        const res = await fs_store.submitRoomQuizAnswer(ws.roomId, msg.quizId, userId, Number(msg.qIndex), Number(msg.choice));
        sendWs(ws, {
          type: 'quiz-answer-ack',
          quizId: msg.quizId,
          qIndex: Number(msg.qIndex),
          isCorrect: res.isCorrect,
          correctChoice: res.correctChoice,
          points: res.points
        });
        const leaderboard = await fs_store.getRoomLeaderboard(ws.roomId);
        broadcastRoom(ws.roomId, { type: 'leaderboard-update', leaderboard });
      } catch (err) {
        sendWs(ws, { type: 'room-error', error: err.message });
      }
      break;
    }

    case 'quiz-end': {
      if (!ws.roomId) return;
      const me = activeRooms.get(ws.roomId)?.get(userId);
      if (!me || me.role !== 'teacher') return;
      await fs_store.closeRoomQuizzes(ws.roomId);
      const leaderboard = await fs_store.getRoomLeaderboard(ws.roomId);
      broadcastRoom(ws.roomId, { type: 'quiz-ended', leaderboard });
      break;
    }

    case 'room-end': {
      if (!ws.roomId) return;
      const room = await fs_store.getRoomByIdOrCode(ws.roomId);
      if (!room || room.hostId !== userId) return;
      const bonuses = await fs_store.endRoomAndAwardBonuses(room.id);
      const leaderboard = await fs_store.getRoomLeaderboard(room.id);
      broadcastRoom(room.id, { type: 'room-ended', bonuses, leaderboard });
      const members = activeRooms.get(room.id);
      if (members) {
        for (const m of members.values()) m.ws.roomId = null;
        activeRooms.delete(room.id);
      }
      const t = roomTimers.get(room.id);
      if (t?.iv) clearInterval(t.iv);
      roomTimers.delete(room.id);
      break;
    }

    case 'rtc-offer':
    case 'rtc-answer':
    case 'rtc-ice': {
      const targetId = msg.toUserId || msg.targetUserId;
      if (!ws.roomId || !targetId) return;
      const target = activeRooms.get(ws.roomId)?.get(targetId);
      if (!target) return;
      sendWs(target.ws, { ...msg, fromUserId: userId });
      break;
    }
  }
}

function attachWebSocketServer(server) {
  server.on('upgrade', async (req, socket) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    if (!isAllowedWsOrigin(req.headers.origin, req.headers.host)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const token = url.searchParams.get('token') || '';
    if (!token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    let user;
    try {
      const decoded = await fs_store.verifyIdToken(token);
      user = await fs_store.getOrCreateUser(decoded.uid, {
        email: decoded.email,
        displayName: decoded.name,
        photoURL: decoded.picture
      });
    } catch (err) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n'
    ].join('\r\n'));

    const ws = { socket, user, roomId: null, closed: false, destroyed: false, msgCount: 0, msgWindowStart: 0 };
    if (!userSockets.has(user.uid)) userSockets.set(user.uid, new Set());
    userSockets.get(user.uid).add(ws);

    let buffer = Buffer.alloc(0);

    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > MAX_WS_BUFFER_BYTES) {
        closeSocket(ws, 1009, 'message too large');
        return;
      }
      while (buffer.length >= 2) {
        const b1 = buffer[0];
        const b2 = buffer[1];
        const opcode = b1 & 0x0f;
        const masked = (b2 & 0x80) !== 0;
        let len = b2 & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buffer.length < 4) return;
          len = buffer.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buffer.length < 10) return;
          len = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        if (len > MAX_WS_MESSAGE_BYTES) {
          closeSocket(ws, 1009, 'message too large');
          return;
        }
        const maskLen = masked ? 4 : 0;
        if (buffer.length < offset + maskLen + len) return;

        let payload = buffer.subarray(offset + maskLen, offset + maskLen + len);
        if (masked) {
          const mask = buffer.subarray(offset, offset + 4);
          const unmasked = Buffer.alloc(len);
          for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ mask[i % 4];
          payload = unmasked;
        }
        buffer = buffer.subarray(offset + maskLen + len);

        if (opcode === 0x8) {
          ws.closed = true;
          try { socket.end(); } catch (_) {}
          return;
        }
        if (opcode === 0x9) {
          const pong = Buffer.alloc(2 + payload.length);
          pong[0] = 0x8a;
          pong[1] = payload.length;
          payload.copy(pong, 2);
          try { socket.write(pong); } catch (_) {}
          continue;
        }
        if (opcode === 0x1) {
          if (!consumeMessageBudget(ws)) {
            closeSocket(ws, 1008, 'rate limit exceeded');
            return;
          }
          try {
            const msg = JSON.parse(payload.toString('utf8'));
            handleClientMessage(ws, msg).catch(err => console.error('[ws msg]', err.message));
          } catch (_) {}
        }
      }
    });

    const cleanup = () => {
      if (ws.destroyed) return;
      ws.destroyed = true;
      ws.closed = true;
      leaveCurrentRoom(ws);
      const set = userSockets.get(user.uid);
      if (set) {
        set.delete(ws);
        if (set.size === 0) userSockets.delete(user.uid);
      }
    };

    socket.on('close', cleanup);
    socket.on('error', cleanup);
    sendWs(ws, { type: 'connected', userId: user.uid });
  });
}

function getOnlineUserIds() {
  return new Set(userSockets.keys());
}

function getActiveRoomMemberCount(roomId) {
  return activeRooms.get(roomId)?.size || 0;
}

module.exports = {
  attachWebSocketServer,
  getOnlineUserIds,
  getActiveRoomMemberCount
};
