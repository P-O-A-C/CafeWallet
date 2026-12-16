const crypto = require('node:crypto');

function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}
function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}
function safeEqualHex(left, right) {
  if (!/^[a-f0-9]+$/i.test(left || '') || !/^[a-f0-9]+$/i.test(right || '')) return false;
  const a = Buffer.from(left, 'hex');
  const b = Buffer.from(right, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function hmacToken(secret, scope) {
  if (!secret || secret.length < 32) throw new Error('APPLE_AUTH_SECRET must contain at least 32 characters.');
  return crypto.createHmac('sha256', secret).update(scope).digest('base64url');
}
function signJwt(payload, privateKey, header = { alg: 'RS256', typ: 'JWT' }) {
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const unsigned = `${encodedHeader}.${encodedPayload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  return `${unsigned}.${signer.sign(privateKey).toString('base64url')}`;
}
function signEs256Jwt(payload, privateKey, keyId, teamId) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ iss: teamId, iat: now, ...payload })).toString('base64url');
  const unsigned = `${header}.${body}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${unsigned}.${signature}`;
}
module.exports = { randomToken, sha256, safeEqualHex, hmacToken, signJwt, signEs256Jwt };
