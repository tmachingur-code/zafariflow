const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buffer) {
  let bits = 0, value = 0, output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { output += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) output += ALPHABET[(value << (5 - bits)) & 31];
  return output;
}
function base32Decode(input) {
  const clean = String(input).toUpperCase().replace(/=+$/,'').replace(/\s/g,'');
  let bits = 0, value = 0; const out = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new Error('Invalid authenticator secret.');
    value = (value << 5) | index; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function generateSecret() { return base32Encode(crypto.randomBytes(20)); }
function tokenAt(secret, counter) {
  const key = base32Decode(secret);
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | ((digest[offset+1] & 0xff) << 16) | ((digest[offset+2] & 0xff) << 8) | (digest[offset+3] & 0xff);
  return String(binary % 1000000).padStart(6, '0');
}
function verifyToken(secret, token, now = Date.now()) {
  if (!/^\d{6}$/.test(String(token || ''))) return false;
  const counter = Math.floor(now / 30000);
  for (let drift = -1; drift <= 1; drift++) {
    const expected = tokenAt(secret, counter + drift);
    const a = Buffer.from(expected), b = Buffer.from(String(token));
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}
function encryptSecret(secret) {
  const key = Buffer.from(process.env.TOTP_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) throw new Error('TOTP_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join('.');
}
function decryptSecret(value) {
  const key = Buffer.from(process.env.TOTP_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) throw new Error('TOTP_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  const [iv, tag, encrypted] = String(value).split('.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]).toString('utf8');
}
function provisioningUri(secret, email) {
  const label = encodeURIComponent(`ZafariFlow:${email}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=ZafariFlow&algorithm=SHA1&digits=6&period=30`;
}
module.exports = { generateSecret, verifyToken, encryptSecret, decryptSecret, provisioningUri, tokenAt };
