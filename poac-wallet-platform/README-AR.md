# POAC WALLET — نواة التشغيل V1

هذه الإضافة مبنية فوق الأرشيف الذي وصلنا. تم الإبقاء على مثال PassKit SDK الأصلي في مجلد `poac-wallet/` دون حذفه، وإنشاء تطبيق POAC مستقل في `poac-wallet-platform/` حتى لا تختلط أمثلة PassKit بتطبيق المنصة.

## ما تم إضافته في هذا الإصدار

- API بـ Node.js/Express، وحماية جلسات عبر Supabase Auth.
- قاعدة بيانات متعددة الشركات في `supabase/migrations/001_initial_poac_wallet.sql` تشمل الشركات والأدوار والفروع والعملاء وبرامج الولاء والعضويات وسجل النقاط والمكافآت والاستبدالات والاشتراكات وبطاقات Wallet وأجهزة Apple.
- سجل نقاط append-only، وعمليتا `poac_wallet_award_points` و`poac_wallet_redeem_reward` داخل معاملات قاعدة البيانات مع Idempotency Keys.
- دعوة مالك الشركة من مسؤول POAC وإنشاء الشركة والبرنامج والاشتراك التجريبي في معاملة قاعدة بيانات واحدة.
- إدارة أعضاء الفريق بدعوات البريد وتحديد صلاحيات المالك والمدير والموظف والكاشير والتسويق والتقارير، مع حصر تعديلات العضويات في الخادم.
- إعداد اسم الشركة وشعار PNG وألوان بطاقة الولاء واللغة من لوحة النشاط، مع محاولة مزامنة قالب Google وإرسال تحديثات Apple للأجهزة المسجلة.
- تعليق الشركات والاشتراكات يوقف عمليات لوحة الشركة حتى إعادة التفعيل.
- موصل Google Wallet: Loyalty Class لكل شركة وLoyalty Object لكل عضوية، ورابط Save to Google Wallet، وتحديث رصيد الكارت.
- موصل Apple Wallet: إنشاء `.pkpass` موقّع باستخدام `passkit-generator`، مع قالب عربي وألوان الشركة وشعارها وQR.
- خدمة Apple Wallet Web Service: تسجيل الأجهزة وإلغاء التسجيل والاستعلام عن البطاقات المتغيرة وتنزيل البطاقة الجديدة.
- إرسال تحديث APNs بمفتاح Token Authentication `.p8`.
- واجهة تشغيل أولية باللغة العربية لتسجيل الدخول وإدارة النشاط وإضافة العملاء والنقاط والمبيعات والمكافآت والفروع وإصدار روابط المحافظ.
- واجهة الفريق لإرسال الدعوات وتفعيل/إيقاف الأعضاء.
- بحث QR بالكاميرا في المتصفحات الداعمة لـ BarcodeDetector، مع إدخال الرمز يدوياً كخيار بديل.
- Cloudflare Worker يعمل كبوابة أمام خادم Node، مع سر خاص بين Worker والخادم.

## ما لم يتم تفعيله بعد

لا يمكن إصدار بطاقات حقيقية قبل تهيئة حساب Supabase وإدخال بيانات Google Wallet Issuer وService Account ومفاتيح Apple وشهاداتها. كما لم يتم إجراء اختبار على Issuer منشور أو iPhone فعلي من داخل بيئة العمل هذه. لا يعتبر هذا الإصدار اعتماداً إنتاجياً أو تدقيقاً أمنياً خارجياً.

## 1. المتطلبات

- Node.js 20 أو أحدث.
- مشروع Supabase.
- حساب Google Wallet Issuer مع Google Wallet REST API مفعّلة وصلاحية Developer لحساب الخدمة.
- حساب Apple Developer لإنشاء Pass Type ID وشهادة Pass Type ID ومفتاحها الخاص، وشهادة WWDR، ومفتاح APNs.
- عنوان HTTPS عام للـAPI.

## 2. إعداد Supabase

1. أنشئ مشروعاً مستقلاً باسم POAC WALLET.
2. افتح SQL Editor وشغّل الملف `supabase/migrations/001_initial_poac_wallet.sql` كاملاً مرة واحدة.
3. من Authentication أنشئ مستخدم مسؤول POAC.
4. في SQL Editor نفّذ الاستعلام التالي بعد استبدال البريد ببريد المسؤول:

```sql
insert into public.platform_admins(user_id, role)
select id, 'super_admin'
from auth.users
where lower(email) = lower('YOUR-POAC-ADMIN-EMAIL')
on conflict (user_id) do update set role = excluded.role;
```

5. اضبط سياسات Authentication ومزود SMS قبل إتاحة تسجيل دخول العملاء بالهاتف. أرقام العملاء في قاعدة البيانات يجب تخزينها بصيغة دولية متطابقة مع رقم Supabase Auth الموثق.

## 3. تشغيل Node API

```bash
cd poac-wallet-platform
npm install
cp .env.example .env
```

املأ `SUPABASE_URL` و`SUPABASE_ANON_KEY` و`SUPABASE_SERVICE_ROLE_KEY`، ثم أضف إعدادات المحافظ. لا تضع ملف `.env` أو أي ملفات مفاتيح في GitHub.

```bash
npm start
```

افتح `http://localhost:8787`. الواجهة تعرض حالة إعدادات المزودين، وتسجل الدخول عبر Supabase Auth. بعد اختيار الشركة يستطيع المالك/المدير ضبط هوية البطاقة من قسم «هوية بطاقة الولاء». يجب إضافة نطاق الشعار إلى `WALLET_ASSET_HOSTS` إذا لم يكن ضمن APP_URL أو SUPABASE_URL. وضع التطوير لا يستخدم بيانات Demo وهمية؛ لا بد من مشروع Supabase حقيقي.

## 4. Google Wallet

1. افتح Google Pay & Wallet Business Console وأنشئ Issuer Account.
2. فعّل Google Wallet REST API في Google Cloud.
3. استخدم حساب خدمة مضافاً إلى Users في Wallet Console بصلاحية Developer.
4. **عند النشر على Cloud Run، استخدم وضع Keyless الموصى به:** عيّن حساب الخدمة نفسه كـ Cloud Run service identity، وفعّل Service Account Credentials API، وامنح هوية التشغيل `roles/iam.serviceAccountTokenCreator` على مورد حساب الخدمة نفسه فقط. اضبط `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL` و`GOOGLE_WALLET_ISSUER_ID`. لا تضع JSON في الحاوية أو متغيرات البيئة.
5. **للتطوير المحلي فقط:** يمكن استخدام ملف JSON محفوظ خارج GitHub ومجلدات الواجهة، عبر `GOOGLE_WALLET_SERVICE_ACCOUNT_FILE`.
6. وفر شعاراً عاماً على HTTPS بصيغة PNG وحدد `GOOGLE_WALLET_PROGRAM_LOGO`.
7. أكمل مراجعة ونشر Class في Google قبل التشغيل العام. النظام ينشئ Class مستقلاً لكل شركة، وObject مستقلاً لكل عضوية.

لخطوات Cloud Run التفصيلية راجع `poac-wallet-platform/docs/CLOUD-RUN-KEYLESS-AR.md`.

روابط Google الرسمية:
- https://pay.google.com/business/console/
- https://console.cloud.google.com/
- https://developers.google.com/wallet/retail/loyalty-cards/getting-started/auth/rest

## 5. Apple Wallet

1. من Apple Developer أنشئ Pass Type ID مثل `pass.com.poac.wallet`.
2. أنشئ Pass Type ID Certificate لهذا المعرّف، ثم صدّر الشهادة والمفتاح الخاص من جهازك.
3. نزّل شهادة WWDR الرسمية.
4. أنشئ APNs Auth Key مع تفعيل خدمة APNs ونزّل ملف `.p8` مرة واحدة، واحتفظ بـKey ID وTeam ID.
5. ضع الملفات محلياً في مجلد `secrets/` أو في Secret Manager عند النشر.
6. عيّن متغيرات `APPLE_PASS_TYPE_IDENTIFIER` و`APPLE_TEAM_IDENTIFIER` ومسارات الشهادات و`APPLE_AUTH_SECRET` وبيانات APNs.
7. اضبط `APPLE_WEB_SERVICE_URL` على أصل النطاق فقط، مثال `https://wallet.example.com`؛ المسارات التي يناديها Wallet موجودة تحت `/v1`.

روابط Apple الرسمية:
- https://developer.apple.com/help/account/capabilities/create-wallet-identifiers-and-certificates/
- https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes
- https://developer.apple.com/help/account/capabilities/communicate-with-apns-using-authentication-tokens/

## 6. Cloudflare

هذا المشروع يضع Worker أمام الـAPI ويضيف سرّاً داخلياً في `x-poac-edge-token`. Worker لا يقوم وحده بتوقيع `.pkpass` ولا بفتح اتصال APNs HTTP/2؛ لذلك يجب تشغيل حاوية Node API في أصل HTTPS يمكن للـWorker الوصول إليه. يمكن استخدام خادم Node أو حاوية متوافقة مع حساب Cloudflare والاستضافة المتاحة.

داخل `cloudflare/`:

```bash
npx wrangler secret put POAC_API_ORIGIN
npx wrangler secret put POAC_EDGE_TOKEN
npx wrangler deploy
```

يجب أن يطابق `POAC_EDGE_TOKEN` القيمة الموجودة في بيئة Node. لا تعرضه في الواجهة أو في Git.

## 7. اختبار Dina's Corner

بعد إنشاء حساب Dina's Corner من لوحة POAC وإضافة فرع وبرنامج نقاط:

1. أضف عميل اختبار ورقم هاتفه بصيغة دولية.
2. سجّل عضويته ورقم بطاقته.
3. جرّب رابط Google على جهاز Android بعد نشر Issuer/Class.
4. نزّل ملف `.pkpass` على iPhone فعلياً بعد تجهيز شهادة Apple.
5. أضف 10 نقاط من لوحة الموظف وتأكد من دفتر النقاط وتحديث Google Wallet وظهور طلب تحديث Apple.
6. استبدل مكافأة، وتأكد من الرصيد وسجل العمليات.
7. جرّب عمليتين متزامنتين بمفتاح Idempotency واحد للتأكد من عدم احتساب النقاط مرتين.

## 8. إعداد شعار وهوية الشركة

من لوحة الشركة افتح «هوية بطاقة الولاء» وحدد الاسم الظاهر والألوان واللغة ورابط شعار PNG عام عبر HTTPS. نطاق الشعار يجب إدراجه في `WALLET_ASSET_HOSTS` (أسماء نطاقات فقط، مفصولة بفواصل). عند الحفظ يحاول الخادم تحديث Loyalty Class في Google Wallet، ويحدث وقت تعديل بطاقات Apple ويرسل APNs إلى الأجهزة المسجلة إذا كانت بيانات APNs مكتملة. حفظ الهوية ينجح حتى إذا لم تكن بيانات Wallet مضبوطة بعد، وتظهر نتيجة المزامنة في الواجهة.

## 9. حدود الإصدار

- هذه نواة تنفيذ أولية، وليست نسخة SaaS production-certified.
- الواجهة الحالية أولية وليست كل شاشات الإدارة/الموظفين/العملاء النهائية؛ كما أن إعداد العلامة التجارية وإدارة الفريق موجودان لكن لا توجد بعد واجهات شاملة لإدارة كل الفروع والموظفين والتقارير.
- تسجيل موظفين جدد وإدارة كل تفاصيل الصلاحيات والفروع ومحرر تصميم البطاقات يحتاج استكمال واجهات.
- دعم Google Wallet يعتمد على موافقة Google ونشر Issuer/Class.
- دعم Apple Wallet يعتمد على صحة شهادات Apple وTeam/Pass Type ID وتسجيل جهاز iPhone حقيقي.
- يجب مراجعة RLS واختبار مستخدمين من شركتين منفصلتين قبل استخدام بيانات عملاء حقيقية.
- مزامنة المحافظ منفصلة عن دفتر النقاط: إذا تعطل Google أو APNs تظل معاملة النقاط محفوظة ويظهر خطأ المزامنة في النتيجة.


## ملاحظة توافق قواعد البيانات (V1.1)

أسماء جداول ووظائف POAC Wallet أصبحت تبدأ بالبادئة `poac_wallet_` حتى لا تتعارض مع جداول أنظمة POAC أو المشاريع القديمة. لذلك جداول مثل `public.customers` و`public.redemptions` الموجودة مسبقاً لن يتم تعديلها أو حذفها.

استخدم ملف `supabase/migrations/001_initial_poac_wallet.sql` المحدّث، ثم استخدم `supabase/BOOTSTRAP-ADMIN-AR.sql` لإضافة مسؤول المنصة. لا تستخدم نسخة SQL القديمة التي لا تحتوي على بادئة `poac_wallet_`.


## تحديث الواجهات – شاشة الموظف وكارت العميل

- أصبحت مساحة الموظف واجهة تشغيل مستقلة عند الدخول بدور `staff` أو `cashier`، مع مسح QR، إدخال الرمز يدوياً، معاينة بطاقة العضو، اختيار الفرع، وتسجيل الزيارة.
- أصبحت صفحة العميل تعرض بطاقة رقمية لكل شركة، بألوان الشركة، واسم العميل، ورقم العضوية، وتقدم الزيارات من 10، ورمز QR.
- أضيف زر تحديث للبطاقات داخل بوابة العميل.
- تم تضييق مسار `/customer/memberships`: يسترجع العضويات المرتبطة فقط بملف عميل يحمل `auth_user_id` للمستخدم الحالي، ولا يعيد QR tokens الخاصة بباقي عملاء الشركة.
- رمز QR في بطاقة العميل هو رمز العضوية المعتم، ولا يُعرض إلا بعد ربط العميل بحسابه والتحقق من رقم الهاتف.
- ملف `../preview.html` معاينة شكلية تفاعلية للتصميم، ولا يسجل عمليات في قاعدة البيانات.

لا يتطلب تحديث الواجهة هذا ترحيل SQL جديداً؛ لكنه يتطلب نشر ملفات الواجهة وملف API معاً. مكتبة QR تُحمّل من jsDelivr، لذا يلزم اتصال إنترنت في المتصفح لإظهار رمز QR.


## استبدال مكافأة كارت الزيارات وإصدار الفاوتشر

لتفعيل صرف مكافأة الزيارة العاشرة لدينا كورنر:

1. شغّل `supabase/migrations/20261216_dina_visit_reward_redemption.sql` مرة واحدة بعد ترحيل كارت الزيارات ذي العشر خانات.
2. انشر تحديث الخادم والواجهة الموجود في هذا الإصدار معاً.
3. ادخل بحساب مالك/مدير الشركة، واختر الشركة وبرنامج الزيارات، ثم حدد اسم الهدية وتفاصيلها ومدة صلاحية القسيمة من لوحة إعداد المكافأة.
4. عند مسح QR العميل من شاشة الموظف، اختر الفرع وسجّل الزيارة كالمعتاد. عند الوصول إلى 10/10 يظهر زر `إصدار الفاوتشر وصرف مكافأة الزيارات`.
5. الإصدار ينشئ قسيمة ذات كود فريد، ويحفظها في سجل الاستبدالات، ويصفّر الكارت ويبدأ دورة جديدة. يمكن نسخ الكود أو طباعة الفاوتشر.
6. بعد تسليم الهدية فعلياً، يضغط الموظف `تأكيد تسليم الهدية للعميل` لتغيير حالة القسيمة إلى `used`.

الاستبدال والتحويل إلى الدورة الجديدة يتمان داخل معاملة قاعدة بيانات واحدة، مع قفل سجل العضوية ومفتاح منع التكرار. لا يمكن صرف مكافأة قبل إكمال 10 زيارات أو بدون تعريف مكافأة من مدير الشركة.


## تسجيل الدخول برقم الهاتف فقط (تحديث)

واجهة الدخول تستخدم رقم الهاتف بصيغة دولية ورمز SMS OTP فقط، مع وضعين: إنشاء حساب جديد وتسجيل الدخول. يتم إنشاء حساب الهاتف عبر Supabase Auth عند اختيار «إنشاء حساب جديد»، بينما يمنع وضع تسجيل الدخول إنشاء حساب جديد تلقائياً.

قبل الاختبار الفعلي: فعّل Phone Auth في Supabase، واضبط مزود SMS وقوالب/حدود إرسال الرسائل، وتأكد من أن `SUPABASE_URL` و`SUPABASE_ANON_KEY` وبيئة الخادم مضبوطة. لا تضع مفاتيح سرية داخل ملفات الواجهة أو GitHub.

ملاحظة تشغيلية: تغيّر تسجيل الدخول في الواجهة لا يحوّل تلقائياً دعوات ملاك الشركات وأعضاء الفريق الحالية من البريد الإلكتروني إلى الهاتف؛ مسارات دعوات الإدارة والفريق ما زالت تعتمد البريد في هذه النسخة، ويجب ترحيلها منفصلاً قبل اعتماد الهاتف كمعرّف موحد لكل أدوار المنصة.
