'use strict';

/**
 * integrations.js — Composio REST (v3.1) client for user-scoped integrations.
 *
 * Every call is scoped to the authenticated uid (`connection.user_id`), so one
 * account can never read or revoke another account's connection. The API key is
 * read from the server environment only and never returned to the caller.
 *
 * Endpoints used (Composio REST v3.1, header `x-api-key`):
 *   GET    /connected_accounts?user_ids=&toolkit_slugs=
 *   POST   /connected_accounts
 *   GET    /connected_accounts/{id}
 *   DELETE /connected_accounts/{id}?revoke_on_delete=true
 *   POST   /tools/execute/{tool_slug}
 *
 * Without COMPOSIO_API_KEY the manager reports `configured: false` and refuses
 * every operation with AGENT_PROVIDER_FAILURE; nothing is ever marked connected
 * without a provider response.
 */

const { AgentError } = require('./errors');

const DEFAULT_BASE_URL = 'https://backend.composio.dev/api/v3.1';

const TOOLKIT_SLUGS = Object.freeze({
  google_calendar: process.env.COMPOSIO_TOOLKIT_GOOGLE_CALENDAR || 'googlecalendar',
  gmail: process.env.COMPOSIO_TOOLKIT_GMAIL || 'gmail'
});

const AUTH_CONFIG_ENV = {
  google_calendar: 'COMPOSIO_AUTH_CONFIG_GOOGLE_CALENDAR',
  gmail: 'COMPOSIO_AUTH_CONFIG_GMAIL'
};

function normalizeStatus(status) {
  switch (String(status || '').toUpperCase()) {
    case 'ACTIVE':
      return 'connected';
    case 'INITIALIZING':
    case 'INITIATED':
    case 'PENDING':
      return 'pending_oauth';
    case 'EXPIRED':
      return 'expired';
    case 'FAILED':
    case 'ERROR':
      return 'failed';
    case 'INACTIVE':
      return 'disconnected';
    default:
      return String(status || 'unknown').toLowerCase();
  }
}

function createIntegrationManager({ fetchImpl, env = process.env, clock = Date } = {}) {
  const apiKey = String(env.COMPOSIO_API_KEY || '').trim();
  const baseUrl = String(env.COMPOSIO_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);

  function configured() { return Boolean(apiKey) && Boolean(doFetch); }

  async function request(method, path, { query, body } = {}) {
    if (!configured()) {
      throw new AgentError('AGENT_PROVIDER_FAILURE', 'Composio غير مُعدّ على السيرفر (يتطلب COMPOSIO_API_KEY).');
    }
    let url = `${baseUrl}${path}`;
    if (query) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null || value === '') continue;
        if (Array.isArray(value)) value.forEach(v => params.append(key, String(v)));
        else params.append(key, String(value));
      }
      const qs = params.toString();
      if (qs) url += `?${qs}`;
    }

    let res;
    try {
      res = await doFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (err) {
      throw new AgentError('AGENT_PROVIDER_FAILURE', 'تعذر الوصول إلى Composio.', { cause: err });
    }

    const text = await res.text().catch(() => '');
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) { /* non-JSON body */ }

    if (!res.ok) {
      // Provider messages are surfaced without the API key or full payload.
      const reason = (json && (json.message || json.error)) || `HTTP ${res.status}`;
      throw new AgentError('AGENT_PROVIDER_FAILURE', `Composio رفض الطلب: ${String(reason).slice(0, 200)}`, {
        details: { status: res.status }
      });
    }
    return json;
  }

  function toolkitFor(provider) {
    const slug = TOOLKIT_SLUGS[provider];
    if (!slug) throw new AgentError('AGENT_INVALID_REQUEST', `مزوّد التكامل غير مدعوم: ${provider}`);
    return slug;
  }

  function mapAccount(account) {
    if (!account || typeof account !== 'object') return null;
    const toolkit = account.toolkit && (account.toolkit.slug || account.toolkit.name);
    return {
      connectedAccountId: account.id || account.nanoid || null,
      userId: account.userId || account.user_id || (account.connection && account.connection.user_id) || null,
      toolkit: toolkit || account.toolkit_slug || null,
      status: normalizeStatus(account.status),
      rawStatus: account.status || null,
      createdAt: account.createdAt || account.created_at || null
    };
  }

  return {
    configured,
    status() {
      return {
        composio: { configured: configured(), baseUrl },
        providers: Object.keys(TOOLKIT_SLUGS).map(provider => ({
          provider,
          toolkit: TOOLKIT_SLUGS[provider],
          authConfigEnv: AUTH_CONFIG_ENV[provider],
          authConfigConfigured: Boolean(String(env[AUTH_CONFIG_ENV[provider]] || '').trim())
        }))
      };
    },

    /** Connected accounts for exactly this uid. */
    async listConnections(uid) {
      if (!configured()) return [];
      const data = await request('GET', '/connected_accounts', { query: { user_ids: [uid], limit: 50 } });
      const items = Array.isArray(data?.items) ? data.items : (Array.isArray(data) ? data : []);
      return items
        .map(mapAccount)
        .filter(Boolean)
        .filter(a => !a.userId || a.userId === uid);
    },

    async getStatus(uid, provider) {
      toolkitFor(provider);
      if (!configured()) return { provider, connected: false, status: 'not_configured' };
      const connections = (await this.listConnections(uid)).filter(c => c.toolkit === TOOLKIT_SLUGS[provider]);
      const active = connections.find(c => c.status === 'connected');
      if (active) return { provider, connected: true, ...active };
      const pending = connections.find(c => c.status === 'pending_oauth');
      if (pending) return { provider, connected: false, ...pending };
      return { provider, connected: false, status: connections[0]?.status || 'disconnected' };
    },

    /**
     * Begin OAuth: returns the provider redirect URL (never marks connected).
     *
     * `POST /connected_accounts` was retired for Composio-managed OAuth (OAuth1,
     * OAuth2, DCR_OAUTH) — it returns 400 from the 2026-07-03 cutover. The current
     * supported initiation endpoint is `POST /connected_accounts/link`, whose 201
     * response carries `redirect_url`, `connected_account_id`, `link_token` and
     * `expires_at`. See docs.composio.dev connected-accounts reference.
     */
    async connect(uid, provider, { callbackUrl } = {}) {
      toolkitFor(provider);
      const authConfigId = String(env[AUTH_CONFIG_ENV[provider]] || '').trim();
      if (!authConfigId) {
        throw new AgentError('AGENT_PROVIDER_FAILURE',
          `يلزم ${AUTH_CONFIG_ENV[provider]} (معرّف إعداد المصادقة من لوحة Composio) لبدء الاتصال.`);
      }
      const payload = {
        auth_config_id: authConfigId,
        user_id: uid,
        ...(callbackUrl ? { callback_url: callbackUrl } : {})
      };
      const data = await request('POST', '/connected_accounts/link', { body: payload });
      // Older/alternate shapes are still read defensively, but the documented
      // v3.1 link response is the primary source.
      const redirectUrl = data?.redirect_url || data?.connectionData?.val?.redirectUrl || null;
      const connectedAccountId = data?.connected_account_id || data?.id || data?.nanoid || null;
      return {
        provider,
        status: 'pending_oauth',
        connectedAccountId,
        linkToken: data?.link_token || null,
        expiresAt: data?.expires_at || null,
        redirectUrl,
        createdAtMs: clock.now()
      };
    },

    /** Verify ownership before revoking, then revoke upstream credentials. */
    async disconnect(uid, provider) {
      toolkitFor(provider);
      const connections = (await this.listConnections(uid)).filter(c => c.toolkit === TOOLKIT_SLUGS[provider]);
      if (!connections.length) return { provider, disconnected: true, revoked: 0 };
      let revoked = 0;
      for (const conn of connections) {
        if (!conn.connectedAccountId) continue;
        if (conn.userId && conn.userId !== uid) continue; // ownership guard
        await request('DELETE', `/connected_accounts/${encodeURIComponent(conn.connectedAccountId)}`, {
          query: { revoke_on_delete: 'true' }
        });
        revoked++;
      }
      return { provider, disconnected: true, revoked };
    },

    /** Execute one Composio tool for this uid. Callers must approval-gate writes. */
    async executeTool(uid, toolSlug, args = {}, { connectedAccountId } = {}) {
      if (!/^[A-Z][A-Z0-9_]{2,80}$/.test(String(toolSlug))) {
        throw new AgentError('AGENT_INVALID_REQUEST', 'اسم أداة Composio غير صالح.');
      }
      // v3.1 tool execution resolves a toolkit version explicitly; "latest"
      // avoids pinning to a definition that silently changes shape.
      const data = await request('POST', `/tools/execute/${encodeURIComponent(toolSlug)}`, {
        body: {
          user_id: uid,
          connected_account_id: connectedAccountId || undefined,
          version: 'latest',
          arguments: args && typeof args === 'object' ? args : {}
        }
      });
      return { toolSlug, data };
    }
  };
}

module.exports = { createIntegrationManager, TOOLKIT_SLUGS, normalizeStatus };
