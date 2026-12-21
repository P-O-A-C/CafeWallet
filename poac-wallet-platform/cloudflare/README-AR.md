# POAC Wallet — Cloudflare Edition

المصدر الأساسي لهذا المشروع هو **Cloudflare Workers + D1**. يحتوي المستودع على Worker التطبيق الفعلي، وإعدادات Wrangler، وترحيل قاعدة البيانات، وتعليمات التشغيل والنشر.

## البنية

- `worker.js`: التطبيق المنشور حاليًا، ويحتوي على واجهات POAC Wallet وواجهات API.
- `wrangler.toml`: يربط Worker بقاعدة D1 الحالية باسم `poac-wallet-dev`.
- `migrations/0001_initial_schema.sql`: مخطط الجداول والفهارس، بصيغة آمنة لاعتماد قاعدة موجودة دون حذف بياناتها.
- `docs/`: شرح البنية وخطوات النشر باللغة العربية.

## الوظائف الموجودة في Worker

- تسجيل دخول مسؤول POAC ومدير الشركة والموظف.
- إنشاء الشركات وإرسال دعوات مدير الشركة.
- دعوات الموظفين وتفعيل الحسابات.
- تسجيل العملاء ذاتيًا من رابط أو QR خاص بالشركة.
- QR فريد لكل بطاقة عميل.
- شاشة الموظف لمسح بطاقة العميل بالكاميرا أو إدخال الرابط يدويًا.
- تسجيل الزيارات وإضافة النقاط واستبدال المكافآت.
- عزل بيانات كل شركة عن الشركات الأخرى.
- عرض حالة تجهيز Google Wallet وApple Wallet.

## الإعداد المحلي

يتطلب Node.js وnpm وحساب Cloudflare مصرحًا له بالوصول إلى Worker وقاعدة D1 المحددين في `wrangler.toml`.

```bash
npm install
npx wrangler login
npx wrangler dev
```

## تطبيق مخطط D1

الترحيل يستخدم `CREATE TABLE IF NOT EXISTS` و`CREATE INDEX IF NOT EXISTS` و`INSERT OR IGNORE`. لذلك فهو مصمم لاعتماد قاعدة البيانات الموجودة دون حذف سجلاتها أو إعادة إنشاء جداولها فوق البيانات الحالية.

```bash
npx wrangler d1 migrations apply poac-wallet-dev --remote
```

بعد ذلك انشر Worker:

```bash
npx wrangler deploy
```

## الأسرار

لا تضع كلمات مرور أو Tokens أو مفاتيح خاصة في GitHub. تُضبط الأسرار من Cloudflare:

```bash
npx wrangler secret put POAC_BOOTSTRAP_TOKEN
```

`POAC_BOOTSTRAP_TOKEN` مستخدم لمسار إعداد أول مسؤول POAC فقط. لا تعِد استخدامه ككلمة مرور يومية. احتفظ بأي أسرار موجودة في Worker عند تحديث الإعدادات.

تجهيز Google Wallet لاحقًا يحتاج الأسرار التالية بعد اكتمال اعتماد حساب Google Wallet:

- `GOOGLE_ISSUER_ID`
- `GOOGLE_SA_EMAIL`
- `GOOGLE_SA_PRIVATE_KEY`
- `GOOGLE_CLASS_ID`

لا يحتوي المستودع على أي قيمة سرية فعلية.

## البيئة المستهدفة

الإعداد الحالي يستهدف بيئة التطوير المنشورة:

- Worker: `poac-wallet-dev`
- D1: `poac-wallet-dev`
- قاعدة D1 ID: `5fc8846b-2888-4a0f-a666-9814aa2aed5c`
- رابط التطبيق: <https://poac-wallet-dev.pointofattractioncustomers.workers.dev>

لا تغيّر اسم Worker أو معرّف D1 إلا عند إنشاء بيئة مستقلة جديدة.
