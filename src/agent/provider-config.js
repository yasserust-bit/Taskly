'use strict';

function getProviderStatus() {
  return {
    gemini: { configured: Boolean((process.env.GEMINI_API_KEY || '').trim()), model: process.env.GEMINI_LIVE_MODEL || 'gemini-2.0-flash-live-001' },
    openai: { configured: Boolean((process.env.OPENAI_API_KEY || '').trim()) },
    anthropic: { configured: Boolean((process.env.ANTHROPIC_API_KEY || '').trim()) },
    azureSpeech: { configured: Boolean((process.env.AZURE_SPEECH_KEY || '').trim() && (process.env.AZURE_SPEECH_REGION || '').trim()), locale: process.env.AZURE_STT_LOCALE || 'ar-EG', voice: process.env.AZURE_TTS_VOICE || 'ar-EG-ShakirNeural' },
    composio: { configured: Boolean((process.env.COMPOSIO_API_KEY || '').trim()) },
    voice: { provider: process.env.VOICE_PROVIDER || 'gemini', maxSessionMinutes: Number(process.env.VOICE_MAX_SESSION_MINUTES) || 10, maxConcurrentSessions: Number(process.env.VOICE_MAX_CONCURRENT_SESSIONS) || 2 }
  };
}

function validateProviderConfig() {
  const status = getProviderStatus();
  const missing = [];
  if (!status.gemini.configured) missing.push('GEMINI_API_KEY');
  if (!status.composio.configured) missing.push('COMPOSIO_API_KEY (optional)');
  return { status, missing };
}

module.exports = { getProviderStatus, validateProviderConfig };