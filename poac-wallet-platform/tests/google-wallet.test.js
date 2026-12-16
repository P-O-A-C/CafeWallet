const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { makeIds, parseServiceAccount } = require('../src/services/google-wallet');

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
