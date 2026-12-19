ضع ملفات الشهادات والمفاتيح هنا محلياً أو في Secret Manager لدى مزود الاستضافة.
لا ترفع أي ملف PEM أو P8 أو JSON Service Account إلى GitHub.

Apple Wallet:
- AppleWWDRCA.pem       شهادة Apple WWDR
- PassCertificate.pem  شهادة Pass Type ID
- PassKey.pem          المفتاح الخاص المطابق للشهادة
- AuthKey_XXXXXXXXXX.p8 مفتاح APNs عند تفعيل تحديث البطاقات

تأكد أن APPLE_PASS_TYPE_IDENTIFIER وAPPLE_TEAM_IDENTIFIER يطابقان الشهادة.

Google Wallet:
- google-wallet-service-account.json  ملف مفتاح حساب الخدمة الذي تم تنزيله من Google Cloud.
- اضبط GOOGLE_WALLET_SERVICE_ACCOUNT_FILE=./secrets/google-wallet-service-account.json في .env.
- لا ترفع هذا الملف إلى GitHub أو إلى أي مجلد عام.
- رقم جهة الإصدار الحالي لـ POAC: 3388000000023256268.
