# POAC Wallet

المصدر المعتمد لتطبيق POAC Wallet هو **Cloudflare Workers + D1**.

- كود التطبيق وإعداد النشر: `poac-wallet-platform/cloudflare/`
- Worker: `poac-wallet-platform/cloudflare/worker.js`
- إعداد Wrangler: `poac-wallet-platform/cloudflare/wrangler.toml`
- مخطط D1: `poac-wallet-platform/cloudflare/migrations/0001_initial_schema.sql`
- تعليمات التشغيل: `poac-wallet-platform/cloudflare/README-AR.md`

لإدارة التطبيق محليًا، افتح Terminal داخل مجلد `poac-wallet-platform/cloudflare` ثم نفّذ:

```bash
npm install
npx wrangler login
npx wrangler dev
```

لا تضع أسرار Cloudflare أو كلمات المرور أو مفاتيح Google/Apple داخل GitHub.
