'use strict';

const { AgentError } = require('./errors');

function createIntegrationManager() {
  const connections = new Map(); // uid -> Map(provider -> status)
  function userConns(uid) { if (!connections.has(uid)) connections.set(uid, new Map()); return connections.get(uid); }
  const composioConfigured = Boolean((process.env.COMPOSIO_API_KEY || '').trim());

  return {
    status() {
      return {
        composio: { configured: composioConfigured, baseUrl: process.env.COMPOSIO_BASE_URL || null },
        providers: ['google_calendar', 'gmail']
      };
    },
    async listConnections(uid) {
      const m = userConns(uid);
      return Array.from(m.entries()).map(([provider, v]) => ({ provider, ...v }));
    },
    async connect(uid, provider) {
      if (!composioConfigured) throw new AgentError('AGENT_PROVIDER_FAILURE', 'Composio غير مُعدّ. أضف COMPOSIO_API_KEY.');
      const m = userConns(uid);
      m.set(provider, { connected: false, status: 'pending_oauth', message: 'OAuth interaction required; complete in provider dashboard.' });
      return { provider, status: 'pending_oauth' };
    },
    async getStatus(uid, provider) {
      const m = userConns(uid);
      const v = m.get(provider);
      if (!v) return { provider, connected: false, status: 'disconnected' };
      return { provider, ...v };
    },
    async disconnect(uid, provider) {
      const m = userConns(uid);
      m.delete(provider);
      return { provider, disconnected: true };
    }
  };
}

module.exports = { createIntegrationManager };