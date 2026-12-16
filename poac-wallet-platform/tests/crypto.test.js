const test = require('node:test');
const assert = require('node:assert/strict');
const { randomToken, sha256, safeEqualHex, hmacToken, signJwt } = require('../src/lib/crypto');

test('randomToken returns url-safe random token', () => {
  const value = randomToken(24);
  assert.match(value, /^[A-Za-z0-9_-]+$/);
  assert.ok(value.length >= 30);
});

test('hash comparison is timing-safe and rejects different values', () => {
  const digest = sha256('sample');
  assert.equal(safeEqualHex(digest, sha256('sample')), true);
  assert.equal(safeEqualHex(digest, sha256('other')), false);
  assert.equal(safeEqualHex(digest, 'not-hex'), false);
});

test('Apple token derivation requires a long secret and is deterministic per serial', () => {
  assert.throws(() => hmacToken('short', 'serial'));
  assert.equal(hmacToken('a'.repeat(40), 'serial'), hmacToken('a'.repeat(40), 'serial'));
  assert.notEqual(hmacToken('a'.repeat(40), 'serial'), hmacToken('a'.repeat(40), 'other'));
});

test('JWT creation produces three segments', () => {
  const { generateKeyPairSync } = require('node:crypto');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const token = signJwt({ iss: 'test', aud: 'google' }, privateKey);
  assert.equal(token.split('.').length, 3);
});
