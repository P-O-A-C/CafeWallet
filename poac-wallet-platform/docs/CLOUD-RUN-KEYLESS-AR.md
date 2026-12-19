# تشغيل POAC Wallet على Google Cloud Run بدون ملف JSON دائم

هذا الدليل يجهز Backend الحالي في `poac-wallet-platform` لاستخدام هوية Cloud Run (ADC) بدلاً من تخزين مفتاح Service Account خاص داخل التطبيق. تم الإبقاء على خيار ملف JSON للتطوير المحلي فقط.

## ما تغير في نسخة Cloud Run

- موصل Google Wallet يقبل `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL` مع Application Default Credentials.
- توقيع رابط Save to Google Wallet في وضع Cloud Run يتم عن طريق Service Account Credentials API (`signJwt`) باستخدام المفتاح المُدار من Google، وليس ملف JSON خاصاً داخل الحاوية.
- ملف Docker يلتقط منفذ Cloud Run (`PORT=8080`).
- `.dockerignore` و`.gitignore` يستبعدان ملفات البيئة والمفاتيح ومجلد `secrets`.

## متطلبات Google Cloud

1. استخدم حساب الخدمة الذي أضفته بالفعل إلى Google Wallet Business Console بدور Developer.
2. عيّن حساب الخدمة نفسه كـ **Cloud Run service identity** للخدمة. الحساب الحالي في هذا المشروع هو `poac-wallet-sa@poac-wallet.iam.gserviceaccount.com`؛ تحقق من أنه يطابق البريد المسجل في Wallet Console.
3. فعّل APIs التالية في مشروع `poac-wallet`: Cloud Run Admin API، Cloud Build API، Artifact Registry API، Google Wallet API، وService Account Credentials API.
4. امنح حساب خدمة Cloud Run دور `roles/iam.serviceAccountTokenCreator` على **مورد حساب الخدمة نفسه فقط** حتى يستطيع استدعاء `signJwt` باسمه. لا تمنح هذا الدور على المشروع كله.
5. لا تضبط `GOOGLE_APPLICATION_CREDENTIALS` على Cloud Run، ولا تضع ملف JSON داخل الصورة أو متغيرات البيئة.

مثال أوامر Google Cloud CLI (نفّذها بعد اختيار مشروع `poac-wallet`):

```bash
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com walletobjects.googleapis.com iamcredentials.googleapis.com --project=poac-wallet

gcloud iam service-accounts add-iam-policy-binding poac-wallet-sa@poac-wallet.iam.gserviceaccount.com \
  --member="serviceAccount:poac-wallet-sa@poac-wallet.iam.gserviceaccount.com" \
  --role="roles/iam.serviceAccountTokenCreator" \
  --project=poac-wallet
```

يجب أن يكون حسابك الذي ينفذ الأوامر مخولاً بإدارة APIs وسياسات حساب الخدمة. الأمر الثاني يضيف الدور على حساب الخدمة المحدد، وليس على كل المشروع.

## متغيرات التشغيل

إعدادات Google Wallet: 

```text
GOOGLE_WALLET_ISSUER_ID=3388000000023256268
GOOGLE_WALLET_ISSUER_NAME=POAC
GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL=poac-wallet-sa@poac-wallet.iam.gserviceaccount.com
```

إعدادات Supabase المطلوبة لتشغيل التطبيق: `SUPABASE_URL` و`SUPABASE_ANON_KEY` و`SUPABASE_SERVICE_ROLE_KEY`. ضع مفاتيح Supabase السرية في Secret Manager أو في Secrets الخاصة بخدمة Cloud Run، ولا تضعها داخل GitHub أو ملف ZIP.

وأيضاً اضبط `APP_URL` إلى عنوان HTTPS الفعلي للتطبيق، و`CORS_ORIGINS` إلى أصول الواجهة المسموح بها، و`GOOGLE_WALLET_PROGRAM_LOGO` إلى رابط شعار PNG عام عبر HTTPS. لا تستخدم قيم أمثلة عند النشر.

## النشر دون ربط GitHub

يمكن نشر مجلد `poac-wallet-platform` كمصدر إلى Cloud Run باستخدام Google Cloud CLI أو Cloud Shell بعد رفع مجلد المصدر إلى Cloud Shell. لا يلزم ربط حساب GitHub. من داخل مجلد `poac-wallet-platform` استخدم أمراً من الشكل التالي بعد تجهيز Secret في Secret Manager لقيمة `SUPABASE_SERVICE_ROLE_KEY`:

```bash
gcloud run deploy poac-wallet-api \
  --source . \
  --project poac-wallet \
  --region me-central1 \
  --service-account poac-wallet-sa@poac-wallet.iam.gserviceaccount.com \
  --allow-unauthenticated \
  --set-env-vars NODE_ENV=production,GOOGLE_WALLET_ISSUER_ID=3388000000023256268,GOOGLE_WALLET_ISSUER_NAME=POAC,GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL=poac-wallet-sa@poac-wallet.iam.gserviceaccount.com,SUPABASE_URL=YOUR_SUPABASE_URL,SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY \
  --set-secrets SUPABASE_SERVICE_ROLE_KEY=poac-wallet-supabase-role:latest
```

استبدل قيم Supabase بالقيم الحقيقية، وأنشئ Secret باسم `poac-wallet-supabase-role` قبل النشر. لا تكتب Service Role Key مباشرة في الأمر أو في ملف ZIP. `me-central1` هي منطقة الدوحة؛ راجع توافر المنطقة والاختيار الأنسب لحسابك قبل النشر. بعد أول نشر، اضبط `APP_URL` و`CORS_ORIGINS` على عنوان Cloud Run الفعلي، وحدد `GOOGLE_WALLET_PROGRAM_LOGO` كرابط PNG عام عبر HTTPS.

## فحص ما بعد النشر

- افتح `/health` وتأكد من `{ "ok": true }`.
- افتح `/api/wallet/status` وتأكد أن `google.authenticationMode` تساوي `cloud-run-adc`. هذه علامة إعداد فقط وليست اختبار اتصال كامل مع Google.
- اختبر إنشاء Class/Object ورابط Save to Google Wallet بحساب اختبار مصرح به في وضع Demo. لا تعتبر الواجهة أو readiness وحدهما إثباتاً أن Issuer حصل على Publishing Access.

## ملاحظات أمان

- ملف JSON الذي تم تنزيله أثناء الإعداد ليس مطلوباً لوضع Cloud Run keyless. احتفظ به مؤقتاً خارج المجلدات المتزامنة، ثم احذف مفتاحه من صفحة Keys بعد التأكد من نجاح النشر والاختبار، وأعد سياسة منع إنشاء المفاتيح إلى حالة الحماية السابقة إذا لم تعد تحتاج إنشاء مفاتيح.
- لا ترسل Service Role Key أو أي ملف مفاتيح أو شهادة في المحادثة.
- هذا الدليل لا يهيئ Apple Wallet. تكامل Apple يحتاج شهادات Pass Type وWWDR ومفتاح APNs؛ خزّنها بشكل منفصل في Secret Manager عند تجهيز Apple.
