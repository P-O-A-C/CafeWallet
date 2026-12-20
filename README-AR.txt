POAC WALLET — ملفات التشغيل الوظيفي فقط

المسارات المطلوب استبدالها في مستودع P-O-A-C/CafeWallet:
1) POAC-WALLET.html (ملف جديد/استبدال إن كان موجوداً)
2) POAC-WALLET-UI-INDEX-V1.2.html
3) POAC-WALLET-DINA'SCORNER.html
4) poac-wallet-platform/public/index.html
5) poac-wallet-platform/public/app.mjs
6) poac-wallet-platform/public/enroll.html
7) poac-wallet-platform/public/enroll.mjs
8) poac-wallet-platform/src/routes/api.js

ملاحظات النشر:
- هذا يستبدل صفحة Dina’s Corner التجريبية التي كانت تعرض QR شكلياً ومحاكاة محلية، ويوجهها إلى تطبيق التشغيل الفعلي.
- افتح POAC-WALLET.html لتسجيل دخول الموظف/الإدارة. صفحة الموظف الحقيقية تظهر بعد الدخول واختيار الشركة والبرنامج والفرع.
- QR تسجيل العميل يتولد من لوحة الموظف، ويفتح enroll.html على Back4app. بطاقة العميل وQR العضوية يصدران بعد حفظ التسجيل.
- لا يتضمن ZIP ملف SQL لأن المستخدم أكد أنه نفذ ترحيل قاعدة البيانات بالفعل.
- يجب أن تكون قيمة SUPABASE_SERVICE_ROLE_KEY مضبوطة في Environment Variables على Back4app فقط حتى يعمل التسجيل العام عبر /api/public/enroll. لا تضع هذا المفتاح في GitHub أو في ملفات المتصفح ولا تشاركه في المحادثة.
- CORS_ORIGINS على Back4app يجب أن يتضمن https://p-o-a-c.github.io.
- أزرار Google Wallet وApple Wallet تتفعل فقط بعد استكمال إعدادات المزود/الشهادات في الخادم؛ لا تعتبرها فعالة بمجرد ظهورها.

هذه الملفات لم تُرفع إلى GitHub أو Back4app من جانبي.
