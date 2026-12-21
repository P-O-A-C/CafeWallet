ملفات التعديل فقط — POAC Wallet

طريقة الاستخدام:
1. فك ضغط هذا الملف.
2. انسخ محتوياته فوق المجلد الرئيسي لمستودع CafeWallet في GitHub، مع الحفاظ على نفس المسارات.
3. وافق على استبدال الملفات الموجودة عند ظهور رسالة الاستبدال.
4. الملفات الجديدة ستُضاف تلقائيًا داخل مجلد cloudflare.

الملفات الموجودة التي سيتم استبدالها:
- README.md
- poac-wallet-platform/cloudflare/worker.js
- poac-wallet-platform/cloudflare/wrangler.toml

الملفات الجديدة التي ستُضاف:
- poac-wallet-platform/cloudflare/package.json
- poac-wallet-platform/cloudflare/README-AR.md
- poac-wallet-platform/cloudflare/migrations/0001_initial_schema.sql

مهم:
- هذا الأرشيف يحتوي فقط على الملفات المعدلة أو الجديدة، وليس نسخة كاملة من المشروع.
- لا ترفع ملفات أسرار أو بيانات اعتماد إلى GitHub.
- التطبيق المنشور حاليًا يستهدف Worker باسم poac-wallet-dev وقاعدة D1 باسم poac-wallet-dev.
- ملف SQL يستخدم IF NOT EXISTS / OR IGNORE، ومقصود به اعتماد هيكل D1 الموجود دون حذف بيانات العملاء أو الشركات.
- لا تطبّق ترحيل D1 على قاعدة الإنتاج إلا بعد التأكد من اختيار الحساب وقاعدة البيانات الصحيحين.
- مجلدات Node/Express وملفات Supabase/Back4app القديمة الموجودة في المستودع لم تعد جزءًا من مسار تشغيل Worker الجديد؛ لا تشغّل تعليمات النشر القديمة منها.
