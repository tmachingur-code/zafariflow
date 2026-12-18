const test = require('node:test');
const assert = require('node:assert/strict');
const { generateSecret, verifyToken, tokenAt, provisioningUri } = require('../src/security/totp');

test('TOTP generated code verifies in current time window', () => {
  const secret = generateSecret();
  const now = Date.now();
  const token = tokenAt(secret, Math.floor(now / 30000));
  assert.equal(verifyToken(secret, token, now), true);
  assert.equal(verifyToken(secret, '000000', now), token === '000000');
});

test('TOTP provisioning URI identifies ZafariFlow and account', () => {
  const uri = provisioningUri('JBSWY3DPEHPK3PXP', 'admin@example.com');
  assert.match(uri, /^otpauth:\/\/totp\//);
  assert.match(uri, /issuer=ZafariFlow/);
  assert.match(uri, /secret=JBSWY3DPEHPK3PXP/);
});
