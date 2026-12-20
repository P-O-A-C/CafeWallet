POAC WALLET — الملفات المعدلة فقط (تصحيح CORS وربط تسجيل العميل)

الملفات المضمنة:
- POAC-WALLET.html
- POAC-WALLET-UI-INDEX-V1.2.html
- POAC-WALLET-DINA'SCORNER.html
- poac-wallet-platform/public/index.html
- poac-wallet-platform/public/app.mjs
- poac-wallet-platform/public/enroll.html
- poac-wallet-platform/public/enroll.mjs
- poac-wallet-platform/src/lib/config.js
- poac-wallet-platform/src/server.js
- poac-wallet-platform/src/routes/api.js

ما تم إصلاحه/تثبيته في هذه النسخة:
1) CORS يقارن Origins بعد تطبيعها، ويسمح صراحةً بأصل GitHub Pages الخاص بالمشروع https://p-o-a-c.github.io مع الاستمرار في احترام قائمة CORS_ORIGINS.
2) توفير إعداد Supabase العام من /api/public-config وكذلك /public-config، وتحديث الواجهة لتجرب المسار /api أولاً ثم المسار القديم.
3) إضافة Cache-Control: no-store لإعدادات الواجهة، وتحديث رقم نسخة ملفات JavaScript لتجنب تحميل نسخة قديمة من الكاش.
4) الإبقاء على تدفق QR التسجيل العام والبحث اليدوي/الكاميرا وسجل المعاملات وبيانات العميل الموجودة في ملفات التدفق.

طريقة التركيب:
- استبدل الملفات بنفس المسارات داخل مستودع GitHub. لا ترفع المجلدات إلى مسارات جديدة.
- أعد نشر Back4app بعد رفع التعديلات؛ Root directory يجب أن يظل poac-wallet-platform/ وطريقة البناء Dockerfile.
- في Back4app، اترك SUPABASE_URL وSUPABASE_ANON_KEY كما هما. تأكد أن CORS_ORIGINS قيمته بالضبط https://p-o-a-c.github.io (من دون مسافة أو مسار)، ثم أعد النشر.
- SUPABASE_SERVICE_ROLE_KEY يجب أن يبقى في متغيرات Back4app فقط، ولا تضعه في GitHub أو HTML أو JavaScript.

التحقق المنفذ محلياً:
- نجح node --check على server.js وconfig.js وapi.js وapp.mjs وenroll.mjs.
- لم يتم الاتصال بقاعدة Supabase الحية أو اختبار الكاميرا من بيئة البناء؛ يلزم اختبار بعد النشر على HTTPS.
