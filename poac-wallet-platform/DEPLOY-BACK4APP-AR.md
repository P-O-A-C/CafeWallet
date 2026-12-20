# نشر POAC WALLET Backend على Back4app Containers

هذه الحزمة مبنية من نسخة POAC-WALLET-PHONE-OTP-V1.4. تم الإبقاء على كود التطبيق كما هو، وإضافة تعليمات النشر وملف `.dockerignore` فقط. يوجد Dockerfile بالفعل داخل مجلد التطبيق.

## إعداد الخدمة

- Repository: `P-O-A-C/CafeWallet`
- Branch: `main`
- Build method: Dockerfile
- Dockerfile path: `poac-wallet-platform/Dockerfile`
- Build context / Root directory: `poac-wallet-platform` إذا كانت المنصة تعرض هذا الاختيار.
- Port: `8080` (التطبيق يقرأ `PORT` من بيئة التشغيل، وDockerfile يضبطه على 8080).

إذا كانت شاشة Back4app تطلب مسار Dockerfile فقط ولا تعرض Root Directory، استخدم مسار Dockerfile أعلاه وتأكد أن Build Context هو `poac-wallet-platform`؛ لا تضع Dockerfile في جذر المستودع بدلًا من ذلك.

## متغيرات البيئة المطلوبة

أضفها من لوحة إعدادات الخدمة كـ Environment Variables / Secrets، ولا تضعها في GitHub أو داخل ملفات الواجهة:

- `NODE_ENV` = `production`
- `SUPABASE_URL` = رابط مشروع Supabase الحالي
- `SUPABASE_ANON_KEY` = المفتاح العام anon/publishable للمشروع
- `SUPABASE_SERVICE_ROLE_KEY` = مفتاح Service Role السري من Supabase (Secret فقط، لا تشاركه ولا تضعه في الواجهة)
- `POAC_EDGE_TOKEN` = قيمة عشوائية طويلة وفريدة، لا تقل عن 32 بايت عشوائية
- `CORS_ORIGINS` = `https://cafewallet.pointofattractioncustomers.workers.dev`

اختياري عند الحاجة:
- `APP_URL` = رابط واجهة POAC Wallet المنشورة.
- إعدادات Google Wallet وApple Wallet لا تُضاف إلا عند تفعيل كل تكامل وتجهيز بياناته الرسمية.

لا تنشئ متغيرًا باسم `POAC_API_ORIGIN` داخل خدمة Backend. هذا المتغير يُضاف لاحقًا كـ Secret في Cloudflare Worker، وقيمته عنوان الخدمة العامة التي تمنحها Back4app بعد نجاح النشر، مع `https://` ومن دون مسار `/health`.

## اختبار النشر

بعد نجاح النشر، افتح:

`https://YOUR-BACKEND-DOMAIN/health`

المتوقع JSON يحتوي `ok: true` و`service: poac-wallet-platform`.

ثم في Cloudflare Worker `cafewallet` أضف Secretين:
- `POAC_API_ORIGIN` = عنوان Backend العام من Back4app.
- `POAC_EDGE_TOKEN` = نفس القيمة التي أدخلتها في Backend حرفيًا.

أعد نشر Worker بعد إضافة الأسرار، ثم اختبر رابط Worker.

## تنبيهات مهمة قبل الإنتاج

1. لا تنشر `SUPABASE_SERVICE_ROLE_KEY` أو `POAC_EDGE_TOKEN` في GitHub أو JavaScript المتصفح.
2. لا تستخدم قاعدة البيانات أو بيانات عملاء حقيقية قبل اختبار سياسات RLS وعزل الشركات.
3. الكود الحالي يحتوي مسار دعوة مالك الشركة بالبريد الإلكتروني (`inviteUserByEmail`) رغم اعتماد تسجيل العملاء بالهاتف OTP. يلزم تعديل هذا المسار ومراجعته قبل اعتبار دعوات الملاك متوافقة بالكامل مع سياسة الهاتف فقط.
4. راجع متطلبات خطة Back4app المجانية وحدودها الحالية قبل الاعتماد عليها في تشغيل فعلي؛ هذه الحزمة لا تضمن توفرًا دائمًا أو عدم طلب تحقق من الحساب.
