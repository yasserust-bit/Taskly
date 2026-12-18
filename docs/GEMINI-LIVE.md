# تشغيل صوت Gemini Live في Taskly

هذا الملف يشرح الجملة التي ظهرت لك:

> «يتطلب Gemini Live API إعداد GEMINI_API_KEY وتفعيل Live Interactions / Ephemeral Auth Tokens.»

معناها ببساطة: الصوت المباشر (كلام في، كلام خارج) يحتاج مفتاح Google، والسيرفر يجب أن يصنع للبrowser رمزًا قصير العمر بدل أن يرسل المفتاح نفسه.

## 1. المفتاح: أين يوضع

1. افتح <https://aistudio.google.com/apikey> واضغط **Create API key**.
2. انسخ المفتاح.
3. ضعه في ملف `.env` في جذر المشروع، في سطر واحد:

```
GEMINI_API_KEY=المفتاح-هنا
```

4. اختياري: اختر الموديل بسطر تانٍ:

```
GEMINI_LIVE_MODEL=gemini-3.8-live
```

5. أعد تشغيل السيرفر: `npm start`.

المفتاح يبقى على السيرفر فقط. لا يوضع في `public/` ولا في المتصفح.

## 2. الموديل

- الموديل الموصى به: `gemini-3.8-live` (مستقر، والصوت الأصلي).
- بديل للمراجعة: `gemini-3.8-live-extended-thinking` (أبطأ، تفكير أعمق).

## 3. كيف يصنع السيرفر رمزًا قصير العمر

المسار في المشروع: `POST /api/ai/voice/token` بجسم `{ "provider": "gemini" }`.

السيرفر ينادي Google:

```
POST https://generativelanguage.googleapis.com/v1beta/auth_tokens
x-goog-api-key: GEMINI_API_KEY
Content-Type: application/json

{
  "uses": 1,
  "expireTime": "الآن + 30 دقيقة",
  "newSessionExpireTime": "الآن + دقيقة"
}
```

ثم يرجع للمتصفح الحقل `token.name` فقط، مع `model` و`expiresAt` و`newSessionExpiresAt`.

اختياري: بعض إصدارات الـ API تقبل `liveConnectConstraints` لتثبيت الموديل داخل الرمز. إن رجعت رسالة `Unknown name "liveConnectConstraints"` فاحذفها وحدد الموديل عند الاتصال.

المتصفح يتصل بعدها بـ:

```
wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=TOKEN
```

- `uses: 1` معناها الرمز يفتح جلسة واحدة.
- `newSessionExpireTime`: دقيقة واحدة لبدء الجلسة.
- `expireTime`: 30 دقيقة لاستخدام الرمز.

## 4. مدة الجلسة وإعادة الاتصال

- الاتصال الواحد يعيش حوالي **10 دقائق**.
- قبل النهاية بـ **60 ثانية** يرسل Google رسالة `goAway`.
- جلسة الصوت فقط تنتهي عند **15 دقيقة** إن لم تفعّل ضغط السياق (context window compression).
- عند `goAway`، أعد الاتصال بنفس الرمز، وأرسل آخر `sessionResumption` handle.
- رمز الاستئناف صالح **ساعتين** بعد آخر جلسة.

## 5. الأصوات الجاهزة

30 صوتًا. تحددها في `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName`.

Zephyr, Kore, Orus, Autonoe, Umbriel, Erinome, Laomedeia, Schedar, Achird, Sadachbia,
Puck, Fenrir, Aoede, Enceladus, Algieba, Algenib, Achernar, Gacrux, Zubenelgenubi, Sadaltager,
Charon, Leda, Callirrhoe, Iapetus, Despina, Rasalgethi, Alnilam, Pulcherrima, Sulafat, Vindemiatrix.

الافتراضي: **Puck**. للعربية جرّب **Aoede** أو **Kore** أو **Charon**.

## 6. المجاني والمدفوع

- **مجانًا:** الخطة المجانية في Gemini API تشمل موديلات Live بدون رسوم، مع حدود استخدام أقل. ملاحظة مهمة: Google قد تستخدم محتوى الخطة المجانية لتحسين منتجاتها.
- **بمقابل:** عند تفعيل الفواتير، سعر الصوت تقريبًا 0.005 دولار لكل دقيقة إدخال، و0.018 دولار لكل دقيقة إخراج (أسعار الموديل `gemini-3.8-live`).
- رموز الوصول القصيرة (ephemeral tokens) ما زالت في مرحلة **Preview**.

لا تحتاج بطاقة بنكية للتجربة على الخطة المجانية.

## 7. حالة Taskly الآن

- السيرفر يرجع رمز Gemini من `/api/ai/voice/token` بعد إضافة المفتاح.
- واجهة الصوت الحالية في المتصفح تستخدم Web Speech (كلام المتصفح)، وليست جلسة Live كاملة.
- لتشغيل الصوت الحقيقي يجب إضافة عميل WebSocket في المتصفح يفتح الرابط في القسم 3 ويبث الصوت 16kHz ويرجع 24kHz.

## 8. أخطاء شائعة

| الرسالة | السبب | الحل |
| --- | --- | --- |
| `API key not valid` | المفتاح خطأ أو فيه مسافة | انسخه من جديد في `.env` |
| `404 model not found` | اسم الموديل خطأ | استخدم `gemini-3.8-live` |
| `429` | تجاوزت حدود الخطة المجانية | انتظر أو فعّل الفواتير |
| `403` | المفتاح من مشروع لا يسمح بـ Live API | أنشئ مفتاحًا من مشروع جديد في AI Studio |
