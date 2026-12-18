'use strict';

/**
 * ai.js — Extensible server-side AI Provider Abstraction for Taskly
 *
 * Supported LLM Providers (configured via env vars, NEVER exposed to client):
 *   - Google Gemini      (GEMINI_API_KEY)
 *   - OpenAI             (OPENAI_API_KEY)
 *   - Anthropic Claude   (ANTHROPIC_API_KEY)
 *
 * Capabilities:
 *   - Study Assistant Chat (with consent-based history)
 *   - Study Task Planner
 *   - Research & PDF Agent (explicitly distinguishes source vs general knowledge)
 *   - YouTube Learning Agent (LLM query formulation + YouTube Data API v3)
 *   - Smart Timetable Optimization Engine (constraint scheduler + LLM explanation)
 *   - Quiz Generation for Focus Rooms
 */

const https = require('node:https');

const ytCache = new Map();
const YT_CACHE_TTL_MS = 15 * 60 * 1000;

function getAiConfig() {
  return {
    geminiKey: (process.env.GEMINI_API_KEY || '').trim(),
    openaiKey: (process.env.OPENAI_API_KEY || '').trim(),
    anthropicKey: (process.env.ANTHROPIC_API_KEY || '').trim(),
    youtubeKey: (process.env.YOUTUBE_API_KEY || '').trim()
  };
}

function getAvailableProviders() {
  const cfg = getAiConfig();
  const list = [];
  if (cfg.geminiKey) list.push('gemini');
  if (cfg.openaiKey) list.push('openai');
  if (cfg.anthropicKey) list.push('claude');
  return list;
}

// Removes API keys that providers sometimes echo inside URLs in error text.
function scrubSecrets(text) {
  return String(text == null ? '' : text).replace(/([?&]key=)[^&\s"']+/gi, '$1***');
}

function httpJson(url, options = {}, body = null) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, options, res => {
      let data = '';
      res.on('data', chunk => (data += chunk));
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (res.statusCode >= 400) {
            const detail = json?.error?.message || json?.message || json?.error || '';
            const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
            const err = new Error(text ? `HTTP ${res.statusCode}: ${text}` : `HTTP ${res.statusCode}`);
            err.status = res.statusCode;
            err.body = scrubSecrets(String(data)).slice(0, 400);
            return reject(err);
          }
          resolve(json);
        } catch {
          if (res.statusCode >= 400) {
            const err = new Error(`HTTP ${res.statusCode}`);
            err.status = res.statusCode;
            err.body = scrubSecrets(String(data)).slice(0, 400);
            return reject(err);
          }
          resolve({ raw: data });
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('AI request timeout')));
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

async function callGemini(key, systemPrompt, messages, jsonMode, modelOverride) {
  // The API key travels in a header, never in the query string, so it cannot leak
  // through proxy/access logs, URLs in error messages, or referrer data.
  // gemini-2.5-flash was retired from the Gemini Developer API (routing away since
  // 2026-12-01). gemini-3.5-flash-lite is the current stable, low-latency model;
  // set GEMINI_MODEL to override (e.g. gemini-3.8-flash when it is not overloaded).
  const model = (modelOverride || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const contents = messages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.content || '') }]
  }));
  const payload = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: {
      temperature: 0.4,
      ...(jsonMode ? { responseMimeType: 'application/json' } : {})
    }
  };
  const res = await httpJson(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }
  }, payload);
  // Token counts are passed through when (and only when) the provider reports
  // them, so usage accounting never invents numbers.
  const meta = res?.usageMetadata;
  const usage = meta && Number.isFinite(meta.promptTokenCount)
    ? {
      source: 'provider_reported',
      model,
      inputTokens: Number(meta.promptTokenCount) || 0,
      outputTokens: Number(meta.candidatesTokenCount) || 0
    }
    : null;
  return { provider: 'gemini', text: res?.candidates?.[0]?.content?.parts?.[0]?.text || '', usage };
}

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Gemini answers "503 high demand" for short spikes. One retry on the same
 * model, then the fallback models, keeps a single spike from failing every
 * message in the app.
 */
async function callGeminiResilient(key, systemPrompt, messages, jsonMode) {
  const primary = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const fallbacks = String(process.env.GEMINI_MODEL_FALLBACK || 'gemini-3.8-flash')
    .split(',').map((s) => s.trim()).filter(Boolean);
  const models = [...new Set([primary, ...fallbacks])];
  let lastErr = null;
  for (const model of models) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        return await callGemini(key, systemPrompt, messages, jsonMode, model);
      } catch (err) {
        lastErr = err;
        if (!RETRY_STATUS.has(Number(err && err.status))) throw err;
        if (attempt === 2) break;
        console.warn(`[ai] Gemini مشغول (HTTP ${err.status}) على ${model} — محاولة تانية بعد لحظة.`);
        await sleep(900);
      }
    }
    if (models.length > 1) console.warn(`[ai] Gemini: تحويل من ${model} للموديل اللي بعده.`);
  }
  throw lastErr;
}

async function callOpenAI(key, systemPrompt, messages, jsonMode) {
  const payload = {
    model: 'gpt-4o-mini',
    temperature: 0.4,
    messages: [
      { role: 'system', content: systemPrompt },
      ...messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') }))
    ],
    ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
  };
  const res = await httpJson('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }
  }, payload);
  const used = res?.usage;
  const usage = used && Number.isFinite(used.prompt_tokens)
    ? { source: 'provider_reported', model: payload.model, inputTokens: Number(used.prompt_tokens) || 0, outputTokens: Number(used.completion_tokens) || 0 }
    : null;
  return { provider: 'openai', text: res?.choices?.[0]?.message?.content || '', usage };
}

async function callClaude(key, systemPrompt, messages) {
  const payload = {
    model: 'claude-3-5-sonnet-latest',
    max_tokens: 2048,
    system: systemPrompt,
    messages: messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') }))
  };
  const res = await httpJson('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01'
    }
  }, payload);
  const text = Array.isArray(res?.content) ? res.content.map(c => c.text || '').join('\n') : '';
  const used = res?.usage;
  const usage = used && Number.isFinite(used.input_tokens)
    ? { source: 'provider_reported', model: payload.model, inputTokens: Number(used.input_tokens) || 0, outputTokens: Number(used.output_tokens) || 0 }
    : null;
  return { provider: 'claude', text, usage };
}

/**
 * Unified LLM caller supporting Gemini, OpenAI, and Anthropic Claude.
 */
async function callLLM(systemPrompt, userPromptOrMessages, jsonMode = false, preferredProvider = 'auto') {
  const cfg = getAiConfig();
  const messages = Array.isArray(userPromptOrMessages)
    ? userPromptOrMessages
    : [{ role: 'user', content: String(userPromptOrMessages || '') }];

  const order = [];
  if (preferredProvider && preferredProvider !== 'auto') order.push(preferredProvider);
  ['gemini', 'openai', 'claude'].forEach(p => { if (!order.includes(p)) order.push(p); });

  const NOTE = { gemini: 'Gemini', openai: 'OpenAI', claude: 'Claude' };
  const available = order.filter(p => (p === 'gemini' && cfg.geminiKey) || (p === 'openai' && cfg.openaiKey) || (p === 'claude' && cfg.anthropicKey));

  if (!available.length) {
    const err = new Error('مفيش مفتاح ذكاء اصطناعي متاح (GEMINI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY).');
    err.code = 'AI_NO_PROVIDER';
    console.error('[ai] ' + err.message);
    throw err;
  }

  let lastError = null;
  const failures = [];
  // Deterministic: the fixed order above, first key that is set and answers wins.
  for (const p of available) {
    try {
      let out = null;
      if (p === 'gemini') out = await callGeminiResilient(cfg.geminiKey, systemPrompt, messages, jsonMode);
      else if (p === 'openai') out = await callOpenAI(cfg.openaiKey, systemPrompt, messages, jsonMode);
      else if (p === 'claude') out = await callClaude(cfg.anthropicKey, systemPrompt, messages);
      if (out && String(out.text || '').trim()) {
        if (failures.length) console.info('[ai] مزود الذكاء الاصطناعي المستخدم: ' + NOTE[p] + ' (بعد فشل ' + failures.map(f => f.provider).join(', ') + ')');
        return out;
      }
      const err = new Error('رد فارغ من المزود');
      err.status = 200;
      throw err;
    } catch (err) {
      lastError = err;
      const statusNum = err && err.status ? Number(err.status) : null;
      const status = statusNum ? 'HTTP ' + statusNum : '(بدون حالة HTTP)';
      const message = scrubSecrets(err && err.message).slice(0, 300);
      failures.push({ provider: p, status: statusNum, message });
      console.warn('[ai] فشل مزود ' + NOTE[p] + ': ' + status + ' — ' + message);
      if (err && err.body) console.warn('[ai] رد ' + NOTE[p] + ': ' + err.body);
      if (statusNum === 404) console.error('[ai] ' + NOTE[p] + ': الموديل غير موجود أو مش متاح للمفتاح ده. راجع اسم الموديل في .env');
    }
  }
  if (lastError) {
    // The primary provider (the first one tried) owns the reason the person
    // sees; the rest travel along for the console and the server log.
    const primary = failures[0];
    const err = new Error(primary ? primary.message : lastError.message);
    err.status = primary ? primary.status : null;
    err.provider = primary ? primary.provider : '';
    err.failures = failures;
    console.error('[ai] كل مزودي الذكاء الاصطناعي فشلوا: ' + failures.map(f => f.provider + ' HTTP ' + f.status).join(' | '));
    throw err;
  }
  return null;
}

function safeParseJson(text) {
  const clean = String(text || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = clean.indexOf('{');
  const lastBrace = clean.lastIndexOf('}');
  const slice = firstBrace !== -1 && lastBrace > firstBrace ? clean.slice(firstBrace, lastBrace + 1) : clean;
  return JSON.parse(slice);
}

/* ── A. AI Study Assistant Chat ──────────────── */

async function chat(userMessage, history = [], preferredProvider = 'auto', userContext = '') {
  const sys = `أنت المساعد الدراسي الذكي داخل منصة Taskly.
دورك:
- الإجابة عن أسئلة الطالب وشرح المفاهيم الصعبة خطوة بخطوة بأسلوب تعليمي واضح.
- المساعدة في تنظيم المذاكرة واقتراح خطط عملية.
- الرد باللغة التي يكتب بها الطالب (العربية السلسة مع الإبقاء على المصطلحات العلمية الإنجليزية).
${userContext ? `\nمعلومات مسموح بالاستفادة منها عن الطالب:\n${userContext}` : ''}`;

  const msgs = [
    ...history.slice(-12).map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content })),
    { role: 'user', content: userMessage }
  ];

  try {
    const res = await callLLM(sys, msgs, false, preferredProvider);
    if (res && res.text) {
      return { mode: res.provider, provider: res.provider, text: res.text };
    }
  } catch (err) {
    return {
      mode: 'error',
      provider: 'builtin',
      text: `تعذر الاتصال بمزود الذكاء الاصطناعي (${err.message}). تأكد من إعداد مفتاح API في ملف .env.`
    };
  }

  return {
    mode: 'builtin',
    provider: 'builtin',
    text: 'الوضع المدمج: أضف أحد مفاتيح GEMINI_API_KEY أو OPENAI_API_KEY أو ANTHROPIC_API_KEY في إعدادات السيرفر (.env) لتفعيل المحادثة الكاملة مع المساعد الذكي.'
  };
}

/* ── Task Planner ────────────────────────────── */

async function generateTasks(goalText, subjects = [], preferredProvider = 'auto') {
  const subjNames = subjects.map(s => s.name).join('، ') || 'مذاكرة عامة';
  const sys = `أنت مساعد دراسي ذكي في تطبيق Taskly. قسّم طلب الطالب لمهام عملية واضحة ومحددة الوقت.
أعد JSON صالح فقط بهذا الشكل:
{
  "summary": "جملة قصيرة مشجعة",
  "tasks": [
    { "title": "اسم المهمة", "subjectName": "اسم أقرب مادة من القائمة إن وجدت", "dueOffsetDays": 1, "importance": 2, "est": 45, "notes": "تفاصيل قصيرة" }
  ]
}
importance: 1 (عادية) أو 2 (مهمة) أو 3 (عاجلة). est: بالدقائق من 15 إلى 180. dueOffsetDays: من 0 إلى 14.`;

  try {
    const ai = await callLLM(sys, `المواد المتاحة للطالب: ${subjNames}\nطلب الطالب: ${goalText}`, true, preferredProvider);
    if (ai && ai.text) {
      const parsed = safeParseJson(ai.text);
      if (Array.isArray(parsed.tasks) && parsed.tasks.length) {
        return { mode: ai.provider, summary: parsed.summary || 'خطة مهام جاهزة للتنفيذ', tasks: parsed.tasks.slice(0, 10) };
      }
    }
  } catch (_) {}

  return localTaskBuilder(goalText, subjects);
}

function localTaskBuilder(goalText, subjects) {
  const clean = String(goalText || '').trim();
  const matchedSubj = subjects.find(s => clean.toLowerCase().includes(s.name.toLowerCase()));
  const subjName = matchedSubj ? matchedSubj.name : (subjects[0]?.name || '');
  const chunks = clean.split(/[\n،,;]+|\s+ثم\s+/).map(s => s.trim()).filter(s => s.length >= 4);

  const tasks = chunks.length >= 2
    ? chunks.slice(0, 8).map((c, idx) => ({
        title: c.length > 90 ? c.slice(0, 87) + '...' : c,
        subjectName: (subjects.find(s => c.toLowerCase().includes(s.name.toLowerCase())) || {}).name || subjName,
        dueOffsetDays: Math.min(idx, 7),
        importance: idx === 0 ? 3 : 2,
        est: 45,
        notes: 'تم إنشاؤها من خطة المهام'
      }))
    : [
        { title: `فهم الأساسيات وقراءة ملخص: ${clean || 'الموضوع المطلوب'}`, subjectName: subjName, dueOffsetDays: 0, importance: 3, est: 45, notes: 'ابدأ بالمفاهيم الأساسية' },
        { title: `مشاهدة فيديو شرح وتطبيق أمثلة: ${clean || 'الموضوع المطلوب'}`, subjectName: subjName, dueOffsetDays: 1, importance: 2, est: 60, notes: 'استخدم يوتيوب التعليمي مع التايمر' },
        { title: `حل مسائل وتمارين شاملة على: ${clean || 'الموضوع المطلوب'}`, subjectName: subjName, dueOffsetDays: 2, importance: 3, est: 60, notes: 'حل بدون الرجوع للملخص' },
        { title: `مراجعة سريعة وكويز ذاتي: ${clean || 'الموضوع المطلوب'}`, subjectName: subjName, dueOffsetDays: 3, importance: 2, est: 30, notes: 'ركز على نقاط الضعف' }
      ];

  return {
    mode: 'builtin',
    summary: 'تم تقسيم هدفك لمهام عملية (الوضع المدمج — أضف GEMINI_API_KEY أو OPENAI_API_KEY أو ANTHROPIC_API_KEY للذكاء السحابي)',
    tasks
  };
}

/* ── B. Research & PDF Agent ─────────────────── */

async function summarizeAndExplain(text, question = '', mode = 'summary', preferredProvider = 'auto') {
  const snippet = String(text || '').trim().slice(0, 32000);
  if (!snippet) {
    return { mode: 'error', answer: 'الملف أو النص فاضي، تعذر استخراج محتوى.' };
  }

  const sys = `أنت باحث ومدرس جامعي داخل Taskly.
قواعد الإجابة الصارمة:
1. ميّز بوضوح بين المعلومات المستخرجة مباشرة من النص المرفق وبين أي معرفة عامة إضافية.
2. ضع وسم "[من المستند]" للمعلومات الموجودة في النص، ووسم "[معرفة عامة للتوضيح]" لأي شرح تكميلي من خارج المستند.
3. إذا لم يُذكر جواب السؤال في المستند، صرّح بذلك بوضوح قبل تقديم المساعدة العامة.`;

  let userPrompt;
  if (question) {
    userPrompt = `المستند:\n---\n${snippet}\n---\nسؤال الطالب:\n${question}`;
  } else if (mode === 'explain') {
    userPrompt = `اشرح الأجزاء الصعبة في هذا المستند خطوة بخطوة مع أمثلة مبسطة:\n---\n${snippet}`;
  } else if (mode === 'questions') {
    userPrompt = `استخرج 6 أسئلة مراجعة متنوعة من هذا المستند مع الإجابات النموذجية لكل سؤال:\n---\n${snippet}`;
  } else {
    userPrompt = `لخّص هذا المستند بشكل منظم:\n1. الفكرة العامة\n2. أهم المفاهيم والقوانين المذكورة في المستند\n3. شرح مبسط للنقاط الصعبة\n4. 4 أسئلة مراجعة بإجاباتها\n---\n${snippet}`;
  }

  try {
    const ai = await callLLM(sys, userPrompt, false, preferredProvider);
    if (ai && ai.text) return { mode: ai.provider, answer: ai.text };
  } catch (_) {}

  return localSummarize(snippet, question, mode);
}

function localSummarize(text, question, mode) {
  const sentences = text.replace(/\r/g, '').split(/(?<=[.!?؟\n])\s+/).map(s => s.trim()).filter(s => s.length > 20);
  if (question) {
    const qWords = question.toLowerCase().split(/\s+/).filter(w => w.length > 2);
    const best = sentences
      .map(s => ({ s, hits: qWords.reduce((a, w) => a + (s.toLowerCase().includes(w) ? 1 : 0), 0) }))
      .sort((a, b) => b.hits - a.hits)
      .filter(x => x.hits > 0)
      .slice(0, 5)
      .map(x => `• [من المستند] ${x.s}`);
    return {
      mode: 'builtin',
      answer: best.length
        ? best.join('\n\n')
        : `لم يظهر تطابق مباشر في المستند ضمن الوضع المدمج. أبرز جمل المستند:\n\n${sentences.slice(0, 4).map(s => `• [من المستند] ${s}`).join('\n')}`
    };
  }
  const titleLine = mode === 'explain' ? '📘 شرح مقتطفات المستند (الوضع المدمج):' : mode === 'questions' ? '❓ أسئلة مقترحة من المستند (الوضع المدمج):' : '📝 ملخص المستند (الوضع المدمج):';
  const picks = sentences.slice(0, 6).map(s => `• [من المستند] ${s}`);
  return {
    mode: 'builtin',
    answer: `${titleLine}\n\n${picks.join('\n')}\n\n💡 لتلخيص أعمق وتفريق تلقائي بالذكاء الاصطناعي، فعّل أحد مفاتيح AI في .env.`
  };
}

/* ── Focus Room Quiz Generator ───────────────── */

async function generateQuizQuestions(topic, count = 4, preferredProvider = 'auto') {
  const sys = `أنشئ أسئلة اختيار من متعدد تعليمية بصيغة JSON فقط:
{ "questions": [ { "q": "نص السؤال", "options": ["أ", "ب", "ج", "د"], "correct": 0 } ] }`;
  try {
    const ai = await callLLM(sys, `اكتب ${count} أسئلة اختيار من متعدد (4 اختيارات) عن: ${topic}`, true, preferredProvider);
    if (ai && ai.text) {
      const parsed = safeParseJson(ai.text);
      if (Array.isArray(parsed.questions) && parsed.questions.length) {
        return { mode: ai.provider, questions: parsed.questions.slice(0, 10) };
      }
    }
  } catch (_) {}

  return {
    mode: 'builtin',
    questions: [
      { q: `ما الفكرة الأساسية في موضوع "${topic}"؟`, options: ['الفهم التطبيقي وحل المسائل', 'الحفظ دون فهم', 'إهمال التطبيق', 'تخطي الأمثلة'], correct: 0 },
      { q: `أفضل خطوة بعد فهم "${topic}"؟`, options: ['حل تدريبات متدرجة الصعوبة', 'ترك المادة لفترة طويلة', 'تجاهل القوانين', 'عدم التدوين'], correct: 0 }
    ]
  };
}

/* ── C. YouTube Learning Agent (Official API v3 only) ── */

async function searchVideos(query, subjectName = '') {
  const rawQuery = String(query || '').trim();
  if (!rawQuery) return { mode: 'none', videos: [], formulatedQuery: '' };

  const { youtubeKey } = getAiConfig();
  if (!youtubeKey) {
    return {
      mode: 'unconfigured',
      videos: [],
      formulatedQuery: rawQuery,
      message: 'مطلوب إعداد YOUTUBE_API_KEY (YouTube Data API v3) في متغيرات البيئة للبحث عن فيديوهات تعليمية حقيقية بدون نتائج وهمية. يمكنك لصق رابط YouTube مباشرة لتشغيله الآن.'
    };
  }

  let searchQuery = subjectName ? `${subjectName} ${rawQuery} شرح` : rawQuery;
  try {
    const refined = await callLLM(
      'You formulate concise, effective educational YouTube search queries. Output ONLY the search query string (max 8 words), no quotes or commentary.',
      `Student topic: ${rawQuery}${subjectName ? `\nSubject: ${subjectName}` : ''}`,
      false
    );
    if (refined && refined.text && refined.text.trim().length >= 3) {
      searchQuery = refined.text.trim().slice(0, 80);
    }
  } catch (_) {}

  const cacheKey = searchQuery.toLowerCase();
  const cached = ytCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < YT_CACHE_TTL_MS) {
    return { mode: 'youtube-api-cached', formulatedQuery: searchQuery, videos: cached.videos };
  }

  try {
    const apiUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&safeSearch=strict&maxResults=6&q=${encodeURIComponent(searchQuery)}&key=${encodeURIComponent(youtubeKey)}`;
    const data = await httpJson(apiUrl);
    const videos = (data.items || []).map(it => ({
      videoId: it.id?.videoId,
      title: it.snippet?.title || '',
      channel: it.snippet?.channelTitle || '',
      thumb: it.snippet?.thumbnails?.medium?.url || it.snippet?.thumbnails?.default?.url || '',
      publishedAt: it.snippet?.publishedAt || '',
      url: it.id?.videoId ? `https://www.youtube.com/watch?v=${it.id.videoId}` : ''
    })).filter(v => v.videoId);

    ytCache.set(cacheKey, { ts: Date.now(), videos });
    return { mode: 'youtube-api', formulatedQuery: searchQuery, videos };
  } catch (err) {
    return {
      mode: 'error',
      formulatedQuery: searchQuery,
      videos: [],
      message: `تعذر استرجاع النتائج من YouTube Data API v3: ${scrubSecrets(err.message)}`
    };
  }
}

/* ── D. Smart Timetable Optimization Engine ───── */

/**
 * Deterministic constraint-based timetable optimizer (priority + exam urgency + heavy subject weight + commitment avoidance)
 * paired with an LLM explanation of why blocks were scheduled this way.
 */
async function generateSchedule({
  subjects = [],
  exams = [],
  tasks = [],
  dailyHours = 3,
  daysCount = 7,
  preferredStartHour = 16,
  existingCommitments = [],
  preferences = {}
}) {
  const safeHours = Math.min(12, Math.max(1, Number(dailyHours) || 3));
  const totalDays = Math.min(14, Math.max(1, Number(daysCount) || 7));
  const startHr = Math.min(21, Math.max(6, Number(preferredStartHour) || 16));
  const blockMinutes = Math.min(90, Math.max(30, Number(preferences.blockMinutes) || 60));

  const todayDate = new Date();
  todayDate.setHours(0, 0, 0, 0);

  const candidates = subjects.map(s => {
    const subjExams = exams.filter(e => e.subjectId === s.id);
    let minDaysToExam = 30;
    for (const ex of subjExams) {
      const diff = Math.round((new Date(ex.date) - todayDate) / 86400000);
      if (diff >= 0 && diff < minDaysToExam) minDaysToExam = diff;
    }
    const openCount = tasks.filter(t => t.subjectId === s.id && !t.done).length;
    const urgencyWeight = minDaysToExam <= 3 ? 5 : minDaysToExam <= 7 ? 3.2 : minDaysToExam <= 14 ? 2 : 1;
    const heavyBonus = s.isHeavy ? 1.4 : 1;
    const weeklyNeed = Math.max(1, Number(s.weekly) || 3);
    const priorityScore = Number(((urgencyWeight * heavyBonus * weeklyNeed) + openCount * 1.5).toFixed(2));
    return {
      subjectId: s.id,
      subjectName: s.name,
      isHeavy: !!s.isHeavy,
      minDaysToExam,
      openCount,
      priorityScore
    };
  });

  if (!candidates.length) {
    candidates.push({ subjectId: '', subjectName: 'مذاكرة عامة', isHeavy: false, minDaysToExam: 14, openCount: 0, priorityScore: 1 });
  }
  candidates.sort((a, b) => b.priorityScore - a.priorityScore);

  const slotsPerDay = Math.max(1, Math.floor((safeHours * 60) / blockMinutes));
  const commitmentSet = new Set(
    (Array.isArray(existingCommitments) ? existingCommitments : [])
      .map(c => `${c.date || ''}_${c.time || ''}`)
  );

  const schedule = [];
  const subjectAssignedCount = new Map(candidates.map(c => [c.subjectName, 0]));

  for (let d = 0; d < totalDays; d++) {
    const dt = new Date(todayDate);
    dt.setDate(dt.getDate() + d);
    const dateStr = dt.toISOString().slice(0, 10);

    let cursorMin = startHr * 60;
    let placed = 0;
    let lastSubject = '';
    let guard = 0;

    while (placed < slotsPerDay && guard < 24) {
      guard++;
      const hh = String(Math.floor(cursorMin / 60) % 24).padStart(2, '0');
      const mm = String(cursorMin % 60).padStart(2, '0');
      const timeKey = `${dateStr}_${hh}:${mm}`;

      if (commitmentSet.has(timeKey)) {
        cursorMin += blockMinutes + 15;
        continue;
      }

      let best = candidates[0];
      let bestScore = -1;
      for (const c of candidates) {
        const count = subjectAssignedCount.get(c.subjectName) || 0;
        const varietyPenalty = (candidates.length > 1 && c.subjectName === lastSubject) ? 0.55 : 1;
        const val = (c.priorityScore / (count + 1)) * varietyPenalty;
        if (val > bestScore) { bestScore = val; best = c; }
      }

      const endMin = cursorMin + blockMinutes;
      const endHh = String(Math.floor(endMin / 60) % 24).padStart(2, '0');
      const endMm = String(endMin % 60).padStart(2, '0');

      schedule.push({
        date: dateStr,
        time: `${hh}:${mm}`,
        endTime: `${endHh}:${endMm}`,
        minutes: blockMinutes,
        subjectId: best.subjectId,
        subjectName: best.subjectName,
        reason: best.minDaysToExam <= 7
          ? `أولوية قصوى (امتحان خلال ${best.minDaysToExam} يوم)`
          : best.isHeavy
            ? 'مادة ثقيلة تحتاج تكرار موزع'
            : 'توازن أسبوعي منتظم'
      });

      subjectAssignedCount.set(best.subjectName, (subjectAssignedCount.get(best.subjectName) || 0) + 1);
      lastSubject = best.subjectName;
      placed++;
      cursorMin = endMin + 15;
    }
  }

  let explanation = 'تم بناء الجدول بواسطة محرك التحسين (Constraint Scheduler) بناءً على قرب الامتحانات، المواد الثقيلة، المهام المفتوحة، وتفادي التعارضات مع أوقاتك المشغولة مع فواصل راحة 15 دقيقة.';
  let provider = 'optimizer-engine';

  try {
    const summaryInput = `المواد وأوزانها: ${JSON.stringify(candidates)}\nعدد الحصص المجدولة: ${schedule.length} خلال ${totalDays} أيام (${safeHours} ساعات يوميًا).`;
    const llm = await callLLM(
      'أنت مستشار تعليمي في Taskly. اشرح للطالب في 3-4 جمل بالعربية سبب ترتيب الجدول الدراسي المُحسّن ونصيحة للالتزام به.',
      summaryInput,
      false
    );
    if (llm && llm.text) {
      explanation = llm.text.trim();
      provider = `optimizer+${llm.provider}`;
    }
  } catch (_) {}

  return { provider, explanation, priorities: candidates, schedule };
}

/** One startup line: which providers are set and in which order they are tried. */
function logProviderChoice() {
  const list = getAvailableProviders();
  if (!list.length) {
    console.warn('[ai] مفيش مفاتيح مزودين في .env: الأجوبة هتكون من الوضع المدمج.');
    return list;
  }
  console.log('[ai] ترتيب مزودي الذكاء الاصطناعي: ' + list.join(' → ') + ' (الأول الشغال هو اللي يرد)');
  const keys = ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'].filter(k => String(process.env[k] || '').trim());
  console.log('[ai] مفاتيح موجودة: ' + keys.join(', '));
  return list;
}

module.exports = {
  logProviderChoice,
  getAiConfig,
  getAvailableProviders,
  httpJson,
  callLLM,
  chat,
  generateTasks,
  summarizeAndExplain,
  generateQuizQuestions,
  searchVideos,
  generateSchedule
};
