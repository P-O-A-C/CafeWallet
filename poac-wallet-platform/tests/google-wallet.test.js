const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeIds, parseServiceAccount, buildLoyaltyObject } = require('../src/services/google-wallet');

test('Google Wallet resource IDs are tenant- and membership-scoped', () => {
  const a = makeIds('1234567890', 'tenant-a', 'member-1');
  const b = makeIds('1234567890', 'tenant-a', 'member-2');
  const c = makeIds('1234567890', 'tenant-b', 'member-1');
  assert.notEqual(a.objectId, b.objectId);
  assert.notEqual(a.classId, c.classId);
  assert.equal(a.objectId.startsWith('1234567890.'), true);
  assert.ok(a.objectId.length <= 64);
});

test('Google Wallet refuses placeholder service-account credentials', () => {
  const config = {
    GOOGLE_WALLET_ISSUER_ID: '1234567890',
    GOOGLE_WALLET_SERVICE_ACCOUNT_JSON: JSON.stringify({
      project_id: 'demo-project',
      client_email: 'wallet@demo-project.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----'
    })
  };
  assert.throws(() => parseServiceAccount(config), /placeholder/);
});

test('Google Wallet accepts a real PEM service-account key shape', () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const config = {
    GOOGLE_WALLET_ISSUER_ID: '1234567890',
    GOOGLE_WALLET_SERVICE_ACCOUNT_JSON: JSON.stringify({
      project_id: 'demo-project',
      client_email: 'wallet@demo-project.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' })
    })
  };
  const account = parseServiceAccount(config);
  assert.equal(account.client_email, 'wallet@demo-project.iam.gserviceaccount.com');
  assert.ok(account.private_key.includes('BEGIN PRIVATE KEY'));
});

test('visit loyalty cards display visit stamps out of the configured ten', () => {
  const object = buildLoyaltyObject({
    ids: { classId: '123.class', objectId: '123.member' },
    membership: { card_number: 'POAC-ABC123', qr_token: 'q'.repeat(32), stamps_balance: 4, points_balance: 0 },
    customer: { full_name: 'Test Customer' },
    program: { earn_mode: 'visit', max_stamps_per_card: 10 }
  });
  assert.equal(object.loyaltyPoints.label, 'Visits');
  assert.equal(object.loyaltyPoints.balance.string, '4 / 10');
});

test('purchase loyalty cards retain their points balance display', () => {
  const object = buildLoyaltyObject({
    ids: { classId: '123.class', objectId: '123.member' },
    membership: { card_number: 'POAC-ABC123', qr_token: 'q'.repeat(32), stamps_balance: 2, points_balance: 75 },
    customer: { full_name: 'Test Customer' },
    program: { earn_mode: 'purchase' }
  });
  assert.equal(object.loyaltyPoints.label, 'Points');
  assert.equal(object.loyaltyPoints.balance.string, '75');
});

test('Google Wallet can load the service-account JSON from a local secrets file', () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const account = {
    type: 'service_account',
    project_id: 'demo-project',
    client_email: 'wallet@demo-project.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' })
  };
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'poac-wallet-google-'));
  const file = path.join(directory, 'service-account.json');
  try {
    fs.writeFileSync(file, JSON.stringify(account), { mode: 0o600 });
    const parsed = parseServiceAccount({
      GOOGLE_WALLET_ISSUER_ID: '3388000000023256268',
      googleWalletServiceAccountFile: file
    });
    assert.equal(parsed.client_email, account.client_email);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
