// src/lib/crypto.js
const crypto = require('crypto');

const ENC_KEY_HEX = process.env.ENC_KEY || '';
const USE_KEY = ENC_KEY_HEX && ENC_KEY_HEX.length === 64;
const ENC_KEY = USE_KEY ? Buffer.from(ENC_KEY_HEX, 'hex') : null;

if (!USE_KEY) {
  console.warn('⚠️ ENC_KEY not set or not 64 hex chars. Falling back to plaintext. Set ENC_KEY (32-byte hex) in production.');
}

/**
 * Encrypt text (utf8) -> base64 (iv + authTag + ciphertext)
 * If ENC_KEY not present, returns plaintext.
 */
function encrypt(text) {
  if (!ENC_KEY) return String(text);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, data]).toString('base64');
}

/**
 * Decrypt base64 produced by encrypt() -> utf8 text.
 * If ENC_KEY not present, returns input as-is.
 * Throws on invalid input / auth failure.
 */
function decrypt(b64) {
  if (!ENC_KEY) return b64;
  if (!b64) return b64;
  const raw = Buffer.from(b64, 'base64');
  // iv(12) | tag(16) | ciphertext(...)
  if (raw.length < 28) throw new Error('Invalid encrypted payload');
  const iv = raw.slice(0, 12);
  const tag = raw.slice(12, 28);
  const ciphertext = raw.slice(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, iv);
  decipher.setAuthTag(tag);
  const out = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return out.toString('utf8');
}

module.exports = { encrypt, decrypt, hasKey: USE_KEY };
