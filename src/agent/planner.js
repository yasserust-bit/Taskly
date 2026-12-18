'use strict';

/**
 * planner.js — Turns a natural-language request into a validated, structured plan.
 *
 * Guarantees:
 *   - output is JSON only; markdown fences and prose are rejected, not "cleaned"
 *   - every step references a registered, executable (read-only) tool
 *   - every argument set passes the tool's inputSchema
 *   - at most `maxSteps` steps; unique step ids; dependencies point backwards
 *   - model-produced identity fields (uid/userId/email/...) are rejected
 *   - exactly ONE controlled repair attempt is allowed for invalid model output
 *
 * The planner is provider-agnostic: `llm` is `async ({system, user}) => ({text, provider})`.
 * Production wires ai.callLLM into it; tests pass a stub.
 */

const { AgentError } = require('./errors');
const { hashOf } = require('./util');

const DEFAULT_MAX_STEPS = 6;
const MAX_REQUEST_LENGTH = 2000;
const STEP_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const PLAN_KEYS = new Set(['summary', 'steps']);
const STEP_KEYS = new Set(['stepId', 'toolId', 'arguments', 'explanation', 'expectedResult', 'dependencies']);

function buildCatalog(registry) {
  return registry.list().map(t => ({
    id: t.id,
    description: t.description,
    scope: t.scope,
    arguments: t.inputSchema
  }));
}

function systemPrompt(registry, maxSteps, now = new Date()) {
  // The model has no clock of its own: without an explicit date it invents due
  // dates (it produced 2023 dates when asked for "tomorrow").
  const today = new Date(now).toISOString().slice(0, 10);
  return [
    'أنت مخطط وكيل (planner) داخل منصة Taskly الدراسية.',
    'مهمتك: تحويل طلب الطالب إلى خطة خطوات محددة تستخدم أدوات مسجّلة فقط.',
    `تاريخ اليوم (UTC) هو ${today}. احسب كل تاريخ نسبي (غدًا، بعد أسبوع...) من هذا التاريخ بصيغة YYYY-MM-DD.`,
    '',
    'قواعد صارمة:',
    '1. أعد JSON صالحًا فقط — بدون شرح خارجي وبدون Markdown.',
    '2. الشكل المطلوب:',
    '{"summary":"جملة قصيرة","steps":[{"stepId":"s1","toolId":"tool_id","arguments":{},"explanation":"لماذا هذه الخطوة","expectedResult":"ما تتوقعه","dependencies":[]}]}',
    `3. الحد الأقصى ${maxSteps} خطوات. استخدم أقل عدد يكفي.`,
    '4. arguments يجب أن تطابق مخطط الأداة تمامًا. لا تضف حقولًا غير معروفة.',
    '5. ممنوع تمرير uid أو userId أو email أو أي هوية — السيرفر يحدد المستخدم.',
    '6. dependencies تحتوي فقط على stepId سابقة. الخطوة بلا اعتماديات تكون [].',
    ...(registry.writeExecutionEnabled
      ? ['7. يمكنك تخطيط خطوات كتابة حين يطلبها المستخدم صراحةً؛ كل خطوة كتابة تتطلب موافقة بشرية قبل التنفيذ.']
      : ['7. كل الخطوات قراءة فقط. لا تخطط لأي تعديل أو حذف.']),
    '8. إذا لم تكفِ الأدوات المتاحة، أعد {"summary":"...","steps":[]} مع توضيح السبب في summary.',
    '',
    'الأدوات المتاحة:',
    JSON.stringify(buildCatalog(registry), null, 2)
  ].join('\n');
}

function scrubProviderMessage(text) {
  return String(text == null ? '' : text)
    .replace(/((?:[?&]|\b)key=)[^&\s"']+/gi, '$1***')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
    .slice(0, 200);
}

function parsePlanJson(text) {
  const raw = String(text || '').trim();
  if (!raw) throw new AgentError('AGENT_PLAN_INVALID', 'المزود أرجع استجابة فارغة.');
  if (!raw.startsWith('{') || !raw.endsWith('}')) {
    throw new AgentError('AGENT_PLAN_INVALID', 'استجابة المزود ليست كائن JSON خالصًا.');
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    throw new AgentError('AGENT_PLAN_INVALID', 'تعذر تحليل JSON الخاص بالخطة.');
  }
  return parsed;
}

/**
 * Validates a raw plan object. Throws AgentError with a repair-friendly message.
 * @returns {{summary: string, steps: Array<object>}}
 */
function validatePlan(rawPlan, registry, maxSteps) {
  if (!rawPlan || typeof rawPlan !== 'object' || Array.isArray(rawPlan)) {
    throw new AgentError('AGENT_PLAN_INVALID', 'الخطة يجب أن تكون كائن JSON.');
  }
  for (const key of Object.keys(rawPlan)) {
    if (!PLAN_KEYS.has(key)) throw new AgentError('AGENT_PLAN_INVALID', `حقل غير معروف في الخطة: "${key}".`);
  }

  const summary = typeof rawPlan.summary === 'string' ? rawPlan.summary.trim().slice(0, 500) : '';
  if (!summary) throw new AgentError('AGENT_PLAN_INVALID', 'الخطة تحتاج summary نصيًا.');

  if (!Array.isArray(rawPlan.steps)) throw new AgentError('AGENT_PLAN_INVALID', 'الخطة تحتاج مصفوفة steps.');
  if (rawPlan.steps.length === 0) {
    throw new AgentError('AGENT_PLAN_INVALID', 'لا توجد أدوات كافية لتنفيذ الطلب.', { details: { reason: 'empty_plan', summary } });
  }
  if (rawPlan.steps.length > maxSteps) {
    throw new AgentError('AGENT_STEP_LIMIT', `عدد الخطوات ${rawPlan.steps.length} يتجاوز الحد المسموح (${maxSteps}).`);
  }

  const seen = new Set();
  const steps = rawPlan.steps.map((raw, index) => {
    const where = `steps[${index}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AgentError('AGENT_PLAN_INVALID', `${where} يجب أن يكون كائنًا.`);
    for (const key of Object.keys(raw)) {
      if (!STEP_KEYS.has(key)) throw new AgentError('AGENT_PLAN_INVALID', `${where} يحتوي حقلًا غير معروف: "${key}".`);
    }

    const stepId = String(raw.stepId || '').trim();
    if (!STEP_ID_RE.test(stepId)) throw new AgentError('AGENT_PLAN_INVALID', `${where}.stepId غير صالح.`);
    if (seen.has(stepId)) throw new AgentError('AGENT_PLAN_INVALID', `stepId مكرر: "${stepId}".`);
    seen.add(stepId);

    const toolId = String(raw.toolId || '').trim();
    if (!registry.has(toolId)) {
      throw new AgentError('AGENT_UNKNOWN_TOOL', `${where}.toolId "${toolId}" غير مسجّل. الأدوات المتاحة: ${registry.ids().join(', ')}.`, { details: { toolId } });
    }

    const args = raw.arguments === undefined ? {} : raw.arguments;
    // validateCall enforces: no identity fields, schema match, read-only gate.
    registry.validateCall({ toolId, args, allowWrite: registry.writeExecutionEnabled });

    const explanation = typeof raw.explanation === 'string' ? raw.explanation.trim().slice(0, 500) : '';
    if (!explanation) throw new AgentError('AGENT_PLAN_INVALID', `${where}.explanation مطلوب.`);

    const expectedResult = typeof raw.expectedResult === 'string' ? raw.expectedResult.trim().slice(0, 400) : '';
    if (!expectedResult) throw new AgentError('AGENT_PLAN_INVALID', `${where}.expectedResult مطلوب.`);

    const depsRaw = raw.dependencies === undefined ? [] : raw.dependencies;
    if (!Array.isArray(depsRaw)) throw new AgentError('AGENT_PLAN_INVALID', `${where}.dependencies يجب أن تكون مصفوفة.`);
    const dependencies = depsRaw.map(d => String(d || '').trim());
    for (const dep of dependencies) {
      if (dep === stepId) throw new AgentError('AGENT_DEPENDENCY_INVALID', `${where} يعتمد على نفسه.`);
      if (!seen.has(dep)) throw new AgentError('AGENT_DEPENDENCY_INVALID', `${where} يعتمد على خطوة غير سابقة أو غير موجودة: "${dep}".`);
    }
    if (new Set(dependencies).size !== dependencies.length) {
      throw new AgentError('AGENT_DEPENDENCY_INVALID', `${where} يحتوي اعتماديات مكررة.`);
    }

    return {
      stepId,
      toolId,
      arguments: args,
      explanation,
      expectedResult,
      dependencies
    };
  });

  return { summary, steps };
}

/** Execution-relevant identity of a plan: what an approval is bound to. */
function planFingerprint(steps) {
  return hashOf(steps.map(s => ({ stepId: s.stepId, toolId: s.toolId, arguments: s.arguments, dependencies: s.dependencies })));
}

function createPlanner({ registry, llm, maxSteps = DEFAULT_MAX_STEPS, clock = Date }) {
  if (!registry) throw new AgentError('AGENT_INTERNAL', 'planner requires a registry');
  if (typeof llm !== 'function') throw new AgentError('AGENT_INTERNAL', 'planner requires an llm function');

  const limit = Math.max(1, Math.min(12, Number(maxSteps) || DEFAULT_MAX_STEPS));

  async function callProvider(messages) {
    let res;
    try {
      res = await llm(messages);
    } catch (err) {
      throw new AgentError('AGENT_PROVIDER_FAILURE', 'تعذر الاتصال بمزود الذكاء الاصطناعي.', {
        cause: err,
        // Provider errors are logged server-side after scrubbing: keys sometimes
        // appear inside URLs in upstream error bodies.
        details: {
          message: scrubProviderMessage(err && err.message),
          provider: (err && err.provider) || null,
          failures: Array.isArray(err && err.failures)
            ? err.failures.map(f => ({ provider: f.provider, status: f.status, message: scrubProviderMessage(f.message) }))
            : undefined
        }
      });
    }
    if (!res || typeof res.text !== 'string') {
      throw new AgentError('AGENT_PROVIDER_FAILURE', 'المزود أرجع استجابة غير صالحة.');
    }
    return res;
  }

  return {
    maxSteps: limit,

    /**
     * @param {{uid: string, request: string, signal?: AbortSignal}} input
     * @returns {Promise<{summary, steps, planHash, provider, usage, repaired, raw}>}
     */
    async plan({ uid, request, signal }) {
      if (!uid) throw new AgentError('AGENT_INVALID_REQUEST', 'غياب هوية المستخدم الموثوقة.');
      const text = String(request || '').trim();
      if (!text) throw new AgentError('AGENT_INVALID_REQUEST', 'اكتب طلبك أولًا.');
      if (text.length > MAX_REQUEST_LENGTH) throw new AgentError('AGENT_INVALID_REQUEST', `الطلب أطول من الحد (${MAX_REQUEST_LENGTH} حرف).`);
      if (signal?.aborted) throw new AgentError('AGENT_CANCELLED', 'تم إلغاء التخطيط.');

      const system = systemPrompt(registry, limit, new Date(clock.now()));
      const first = await callProvider({ system, user: text });

      try {
        const plan = validatePlan(parsePlanJson(first.text), registry, limit);
        return { ...plan, planHash: planFingerprint(plan.steps), provider: first.provider || 'unknown', usage: first.usage || null, repaired: false, raw: first.text };
      } catch (firstError) {
        // One — and only one — repair attempt. The model sees the exact validation
        // failure and must return a fully corrected plan.
        const repairUser = [
          'خطتك السابقة رُفضت. هذا سبب الرفض:',
          `${firstError.code}: ${firstError.message}`,
          '',
          'أعد كتابة الخطة كاملة بصيغة JSON صالحة فقط، بنفس القواعد، وبدون أي نص إضافي.',
          '',
          'الخطة السابقة:',
          String(first.text).slice(0, 4000)
        ].join('\n');

        const second = await callProvider({ system, user: repairUser });
        try {
          const plan = validatePlan(parsePlanJson(second.text), registry, limit);
          return { ...plan, planHash: planFingerprint(plan.steps), provider: second.provider || 'unknown', usage: second.usage || null, repaired: true, raw: second.text };
        } catch (secondError) {
          throw new AgentError(secondError.code || 'AGENT_PLAN_INVALID', secondError.message, {
            details: {
              attempt: 2,
              firstError: { code: firstError.code, message: firstError.message },
              secondError: { code: secondError.code, message: secondError.message }
            }
          });
        }
      }
    }
  };
}

module.exports = { createPlanner, validatePlan, planFingerprint, systemPrompt, DEFAULT_MAX_STEPS };
