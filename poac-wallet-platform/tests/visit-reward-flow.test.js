const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261216_dina_visit_reward_redemption.sql'), 'utf8');
const api = fs.readFileSync(path.join(root, 'src/routes/api.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.mjs'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

test('visit reward migration creates a unique voucher and resets card atomically', () => {
  assert.match(migration, /create or replace function public\.poac_wallet_redeem_visit_card/i);
  assert.match(migration, /unique index if not exists ux_poac_wallet_redemptions_voucher_code/i);
  assert.match(migration, /set stamps_balance = 0,\s*visit_card_cycle = visit_card_cycle \+ 1/i);
  assert.match(migration, /for update/i);
});

test('visit reward can only be configured by owner or manager', () => {
  assert.match(migration, /only business owners or managers can configure visit rewards/i);
  assert.match(api, /router\.post\('\/business\/visit-reward', auth, requireTenantRole\('owner','manager'\)/);
});

test('staff workflow issues voucher and separately confirms gift delivery', () => {
  assert.match(api, /router\.post\('\/staff\/redeem-visit-card'/);
  assert.match(api, /router\.post\('\/staff\/use-visit-voucher'/);
  assert.match(app, /إصدار الفاوتشر وصرف مكافأة الزيارات/);
  assert.match(app, /تأكيد تسليم الهدية للعميل/);
});

test('staff voucher endpoints verify selected-tenant membership and redemption records', () => {
  assert.match(api, /from\('poac_wallet_memberships'\)[\s\S]*?eq\('tenant_id', req\.tenantId\)[\s\S]*?poac_wallet_redeem_visit_card/);
  assert.match(api, /from\('poac_wallet_redemptions'\)[\s\S]*?eq\('tenant_id', req\.tenantId\)[\s\S]*?poac_wallet_mark_visit_voucher_used/);
  assert.match(migration, /if v_redemption\.status <> 'issued' then/i);
  assert.match(migration, /voucher_expires_at < now\(\)/);
});

test('customer can view issued vouchers and QR', () => {
  assert.match(api, /router\.get\('\/customer\/vouchers'/);
  assert.match(app, /data-voucher-qr/);
  assert.match(html, /voucher-ticket/);
});
