ضع ملفات الشهادات والمفاتيح هنا محلياً أو في Secret Manager لدى مزود الاستضافة.
لا ترفع أي ملف PEM أو P8 أو JSON Service Account إلى GitHub.

Apple Wallet:
- AppleWWDRCA.pem       شهادة Apple WWDR
- PassCertificate.pem  شهادة Pass Type ID
- PassKey.pem          المفتاح الخاص المطابق للشهادة
- AuthKey_XXXXXXXXXX.p8 مفتاح APNs عند تفعيل تحديث البطاقات

تأكد أن APPLE_PASS_TYPE_IDENTIFIER وAPPLE_TEAM_IDENTIFIER يطابقان الشهادة.
