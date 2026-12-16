# POAC WALLET project package

This archive preserves the original PassKit Node SDK quickstart under `poac-wallet/` and adds an independent POAC WALLET platform implementation under `poac-wallet-platform/`.

- Arabic implementation guide: `poac-wallet-platform/README-AR.md`
- Supabase schema and RLS: `poac-wallet-platform/supabase/migrations/001_initial_poac_wallet.sql`
- Node API, Google Wallet and Apple Wallet integrations: `poac-wallet-platform/src/`
- Arabic operating console: `poac-wallet-platform/public/`
- Cloudflare edge gateway: `poac-wallet-platform/cloudflare/`
- Original visual prototype: `preview.html`

Important: API credentials and Apple/Google certificates are not included. Configure a real Supabase project, Google Wallet Issuer, Apple Developer signing certificate and APNs key before issuing live passes. See `poac-wallet-platform/README-AR.md`.
