const test = require('node:test');
const assert = require('node:assert');
const { encrypt, decrypt } = require('../src/endpoint_crypt');

const payload = { endpoints: [{ id: 'cloud', url: 'https://cloud.example', model: 'm', apiKey: 'sk-secret' }] };

test('an encrypted export round-trips with the passphrase', () => {
  const blob = encrypt(payload, 'correct horse');
  assert.strictEqual(blob.version, 1);
  assert.deepStrictEqual(decrypt(blob, 'correct horse'), payload);
});

test('the ciphertext never contains the key', () => {
  const blob = encrypt(payload, 'correct horse');
  assert.ok(!JSON.stringify(blob).includes('sk-secret'));
});

test('a wrong passphrase is rejected', () => {
  const blob = encrypt(payload, 'correct horse');
  assert.throws(() => decrypt(blob, 'wrong horse'));
});

test('a passphrase is required', () => {
  assert.throws(() => encrypt(payload, ''), /passphrase required/);
  assert.throws(() => decrypt({ version: 1 }, ''), /passphrase required/);
  assert.throws(() => decrypt({ version: 9 }, 'x'), /unsupported/);
});
