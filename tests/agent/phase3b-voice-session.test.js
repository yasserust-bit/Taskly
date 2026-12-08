'use strict';

/**
 * phase3b-voice-session.test.js — Voice session lifecycle only.
 *
 * NOTE: this suite does NOT test audio capture, streaming, transcription or the
 * Gemini Live connection. The end-to-end audio pipeline is not implemented; see
 * the Phase 3B.1 report. These tests cover what exists: uid-scoped sessions,
 * expiry and close semantics.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { createVoiceSessionManager } = require('../../src/agent/voice');
const { fixedClock, UID_A, UID_B } = require('./helpers');

test('a voice session is created with an expiry and is uid-scoped', () => {
  const clock = fixedClock();
  const voice = createVoiceSessionManager({ clock });

  const session = voice.create({ uid: UID_A, provider: 'gemini', mode: 'audio' });
  assert.equal(session.userId, UID_A);
  assert.ok(session.expiresAtMs > session.createdAtMs);

  assert.equal(voice.get(session.sessionId, UID_A).sessionId, session.sessionId);
  assert.throws(() => voice.get(session.sessionId, UID_B), err => err.code === 'AGENT_NOT_FOUND');
});

test('an expired session is refused and marked expired', () => {
  const clock = fixedClock();
  const voice = createVoiceSessionManager({ clock });
  const session = voice.create({ uid: UID_A });

  clock.advance(11 * 60 * 1000);
  assert.throws(() => voice.get(session.sessionId, UID_A), err => err.code === 'AGENT_APPROVAL_EXPIRED');
  assert.equal(voice.listForUser(UID_A).find(s => s.sessionId === session.sessionId).status, 'expired');
});

test('closing a session is idempotent and only affects the owner', () => {
  const clock = fixedClock();
  const voice = createVoiceSessionManager({ clock });
  const session = voice.create({ uid: UID_A });

  assert.deepEqual(voice.close(session.sessionId, UID_B), { closed: true });
  assert.equal(voice.listForUser(UID_A).length, 1, 'a foreign close must not end the session');

  assert.deepEqual(voice.close(session.sessionId, UID_A), { closed: true });
  assert.equal(voice.listForUser(UID_A).length, 0);
  assert.deepEqual(voice.close(session.sessionId, UID_A), { closed: true });
});

test('sessions are isolated per user', () => {
  const clock = fixedClock();
  const voice = createVoiceSessionManager({ clock });
  voice.create({ uid: UID_A });
  voice.create({ uid: UID_B });
  voice.create({ uid: UID_B });

  assert.equal(voice.listForUser(UID_A).length, 1);
  assert.equal(voice.listForUser(UID_B).length, 2);
});
