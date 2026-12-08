'use strict';

/**
 * phase3b-integrations.test.js — Composio REST client tests.
 *
 * These tests MOCK the provider with an injected fetch. They verify request
 * shape, uid scoping and error handling; they are NOT live Composio tests and do
 * not prove that a real OAuth flow succeeds.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { createIntegrationManager, normalizeStatus } = require('../../src/agent/integrations');
const { UID_A, UID_B } = require('./helpers');

const ENV = {
  COMPOSIO_API_KEY: 'test-composio-key',
  COMPOSIO_AUTH_CONFIG_GOOGLE_CALENDAR: 'auth-gcal',
  COMPOSIO_AUTH_CONFIG_GMAIL: 'auth-gmail'
};

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const body = await handler(url, init);
    return {
      ok: body.__status ? body.__status < 400 : true,
      status: body.__status || 200,
      text: async () => JSON.stringify(body)
    };
  };
  fn.calls = calls;
  return fn;
}

test('without credentials the manager reports not_configured and refuses calls', async () => {
  const manager = createIntegrationManager({ env: {}, fetchImpl: mockFetch(() => ({})) });
  assert.equal(manager.status().composio.configured, false);
  assert.deepEqual(await manager.listConnections(UID_A), []);
  assert.equal((await manager.getStatus(UID_A, 'gmail')).status, 'not_configured');
  await assert.rejects(() => manager.connect(UID_A, 'gmail'), err => err.code === 'AGENT_PROVIDER_FAILURE');
});

test('connect returns the provider redirect URL and never claims connected', async () => {
  const fetchImpl = mockFetch(url => {
    if (url.includes('/connected_accounts')) {
      return { id: 'ca_1', status: 'INITIALIZING', connectionData: { val: { redirectUrl: 'https://accounts.google.com/o/oauth2/auth?x=1' } } };
    }
    return {};
  });
  const manager = createIntegrationManager({ env: ENV, fetchImpl });

  const result = await manager.connect(UID_A, 'google_calendar', { callbackUrl: 'https://app.example/cb' });
  assert.equal(result.status, 'pending_oauth');
  assert.equal(result.connectedAccountId, 'ca_1');
  assert.match(result.redirectUrl, /accounts\.google\.com/);

  const posted = JSON.parse(fetchImpl.calls[0].init.body);
  assert.equal(posted.connection.user_id, UID_A, 'connection is scoped to the authenticated uid');
  assert.equal(posted.auth_config.id, 'auth-gcal');
  assert.equal(fetchImpl.calls[0].init.headers['x-api-key'], 'test-composio-key');
});

test('connect fails cleanly when the auth config id is missing', async () => {
  const manager = createIntegrationManager({ env: { COMPOSIO_API_KEY: 'k' }, fetchImpl: mockFetch(() => ({})) });
  await assert.rejects(() => manager.connect(UID_A, 'gmail'), /COMPOSIO_AUTH_CONFIG_GMAIL/);
});

test('status maps provider states and filters other users', async () => {
  const fetchImpl = mockFetch(() => ({
    items: [
      { id: 'ca_a', user_id: UID_A, toolkit: { slug: 'gmail' }, status: 'ACTIVE' },
      { id: 'ca_b', user_id: UID_B, toolkit: { slug: 'gmail' }, status: 'ACTIVE' }
    ]
  }));
  const manager = createIntegrationManager({ env: ENV, fetchImpl });

  const status = await manager.getStatus(UID_A, 'gmail');
  assert.equal(status.connected, true);
  assert.equal(status.connectedAccountId, 'ca_a');
  assert.equal((fetchImpl.calls[0].url.includes('user_ids=' + UID_A)), true, 'query is uid-scoped');

  const listA = await manager.listConnections(UID_A);
  assert.equal(listA.length, 1);
  assert.equal(listA[0].userId, UID_A);
});

test('disconnect revokes upstream credentials for owned accounts only', async () => {
  const fetchImpl = mockFetch(url => {
    if (url.includes('revoke_on_delete')) return { ok: true };
    return {
      items: [
        { id: 'ca_a', user_id: UID_A, toolkit: { slug: 'googlecalendar' }, status: 'ACTIVE' },
        { id: 'ca_foreign', user_id: UID_B, toolkit: { slug: 'googlecalendar' }, status: 'ACTIVE' }
      ]
    };
  });
  const manager = createIntegrationManager({ env: ENV, fetchImpl });

  const result = await manager.disconnect(UID_A, 'google_calendar');
  assert.equal(result.revoked, 1);
  const deleteCall = fetchImpl.calls.find(c => c.init.method === 'DELETE');
  assert.match(deleteCall.url, /ca_a/);
  assert.match(deleteCall.url, /revoke_on_delete=true/);
  assert.equal(fetchImpl.calls.some(c => c.url.includes('ca_foreign')), false);
});

test('provider errors are mapped without leaking the API key', async () => {
  const fetchImpl = mockFetch(() => ({ __status: 401, message: 'invalid api key test-composio-key' }));
  const manager = createIntegrationManager({ env: ENV, fetchImpl });
  await assert.rejects(
    () => manager.listConnections(UID_A),
    err => {
      assert.equal(err.code, 'AGENT_PROVIDER_FAILURE');
      assert.equal(err.message.includes('sk_'), false);
      return true;
    }
  );
});

test('unsupported providers and invalid tool slugs are rejected', async () => {
  const manager = createIntegrationManager({ env: ENV, fetchImpl: mockFetch(() => ({})) });
  await assert.rejects(() => manager.getStatus(UID_A, 'slack'), err => err.code === 'AGENT_INVALID_REQUEST');
  await assert.rejects(() => manager.executeTool(UID_A, 'lower-case', {}), err => err.code === 'AGENT_INVALID_REQUEST');
});

test('status normalization covers the provider vocabulary', () => {
  assert.equal(normalizeStatus('ACTIVE'), 'connected');
  assert.equal(normalizeStatus('INITIALIZING'), 'pending_oauth');
  assert.equal(normalizeStatus('EXPIRED'), 'expired');
  assert.equal(normalizeStatus('FAILED'), 'failed');
});
