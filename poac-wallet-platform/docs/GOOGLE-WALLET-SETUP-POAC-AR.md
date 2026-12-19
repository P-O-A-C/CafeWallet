# إعداد Google Wallet — POAC Wallet

## ما تم تجهيزه في المشروع

المشروع يحتوي بالفعل على موصل Google Wallet لبطاقات Loyalty:

- إنشاء Loyalty Class مستقل لكل شركة.
- إنشاء Loyalty Object مستقل لكل عضوية.
- إنشاء رابط Save to Google Wallet بتوقيع RS256.
- تحديث بيانات البطاقة ورصيد النقاط/الزيارات عند مزامنة العضوية.
- نقطة الحالة: `GET /api/wallet/status`.

تم تثبيت رقم جهة الإصدار الخاص بـ POAC في نموذج الإعدادات:

```env
GOOGLE_WALLET_ISSUER_ID=3388000000023256268
GOOGLE_WALLET_ISSUER_NAME=POAC
GOOGLE_WALLET_SERVICE_ACCOUNT_FILE=./secrets/google-wallet-service-account.json
```

## إعداد حساب الخدمة

1. في Google Cloud افتح المشروع الذي فُعّلت فيه Google Wallet REST API.
2. أنشئ Service Account ثم أنشئ له مفتاح JSON.
3. انسخ ملف JSON إلى `poac-wallet-platform/secrets/google-wallet-service-account.json`.
4. اترك الملف كما نزّلته من Google، ولا تضعه داخل `public/`.
5. في Google Pay & Wallet Console أضف بريد حساب الخدمة كمستخدم بصلاحية `Developer`.
6. اضبط `APP_URL` على عنوان HTTPS العام للخادم.
7. اضبط `GOOGLE_WALLET_PROGRAM_LOGO` على رابط صورة PNG عامة عبر HTTPS، أو ارفع شعار الشركة واجعل `logo_url` رابطًا عامًا يمكن الوصول إليه.
8. أعد تشغيل الخادم ثم راجع `GET /api/wallet/status`؛ ستظهر جاهزية Google عندما يكون Issuer ID وملف حساب الخدمة صحيحين.

## وضع Demo والموافقة على النشر

حساب Issuer الجديد يبدأ في Demo Mode. يمكن إصدار بطاقات الاختبار فقط لحسابات Admin/Developer أو حسابات الاختبار المضافة إلى Issuer. بعد موافقة Google على Publishing Access يمكن إصدار البطاقات لجميع مستخدمي Google Wallet. انتظار موافقة النشر لا يمنع تجهيز الكود أو إجراء اختبارات الحسابات المسموح بها.

## اختبار أول بطاقة

1. أنشئ شركة وبرنامج ولاء وعضوية عميل اختبار داخل POAC Wallet.
2. افتح بوابة العميل بحساب يملك صلاحية الوصول إلى العضوية.
3. اضغط زر Google Wallet.
4. افتح رابط الحفظ بحساب Google مضاف كـ Admin/Developer أو ضمن حسابات الاختبار.
5. تحقق من ظهور البطاقة في Google Wallet؛ قد يظهر وسم `TEST ONLY` أثناء Demo Mode.
6. سجّل نقاطًا من لوحة الموظف، ثم تحقق من تحديث رصيد البطاقة.

## الأمان

- ملف `secrets/google-wallet-service-account.json` مستثنى من Git بواسطة `.gitignore`.
- لا تضع المفتاح في `public/` أو `public-config` أو كود الواجهة.
- لا ترسل ملف Service Account في المحادثة. أضفه محليًا إلى مجلد `secrets` أو إلى Secret Manager لدى مزود الاستضافة.
- إذا سبق رفع مفتاح حساب خدمة إلى مستودع عام، ألغِه وأنشئ مفتاحًا جديدًا.

## حدود ما تم تنفيذه

- تم ربط Issuer ID الذي زوّدنا به المستخدم في `.env.example`، وإضافة دعم قراءة ملف JSON محلي آمن دون كسر خيار متغير البيئة القديم.
- لم يتم إصدار بطاقة حقيقية بعد؛ فهذا يتطلب ملف Service Account الفعلي، صلاحية Developer، شعار HTTPS، وبيئة خادم متاحة.
- فحص الجاهزية يتحقق من صحة بنية بيانات الاعتماد محليًا، لكنه لا يثبت نجاح الاتصال بـ Google؛ نجاح الإصدار الفعلي يتأكد عند إنشاء Class/Object واستلام رابط الحفظ من Google API.

## خيار الاستضافة الآمن: Cloud Run بدون ملف JSON

عند استخدام Google Cloud Run، الأفضل تعيين حساب خدمة POAC كـ runtime service identity واستخدام Application Default Credentials بدلاً من تنزيل مفتاح JSON. نسخة Cloud Run المعدلة تدعم ذلك من خلال `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL` وService Account Credentials API لتوقيع رابط Save to Google Wallet. راجع `docs/CLOUD-RUN-KEYLESS-AR.md` للتجهيز والصلاحيات المطلوبة. لا تضع ملف JSON أو مفاتيح Supabase في GitHub أو داخل صورة Docker.
