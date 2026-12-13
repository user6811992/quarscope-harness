// src/endpoint_crypt.js
// Opt-in encrypted backup for endpoint keys (AES-256-GCM, scrypt KDF).
const crypto = require('crypto');

function encrypt(obj, pass) {
  if (!pass) throw new Error('passphrase required');
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(String(pass), salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
  return {
    version: 1,
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

function decrypt(blob, pass) {
  if (!pass) throw new Error('passphrase required');
  if (!blob || blob.version !== 1 || !blob.salt || !blob.iv || !blob.tag || !blob.data) {
    throw new Error('unsupported encrypted file');
  }
  const key = crypto.scryptSync(String(pass), Buffer.from(blob.salt, 'base64'), 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

module.exports = { encrypt, decrypt };
