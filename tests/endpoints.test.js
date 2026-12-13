const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-ep-'));
process.env.BACKEND_TYPE = 'llamacpp';
process.env.BACKEND_URL = 'http://127.0.0.1:8080';
const endpoints = require('../src/endpoints');

test('the local endpoint is seeded from the active backend', () => {
  const list = endpoints.list();
  assert.strictEqual(list[0].id, 'local');
  assert.strictEqual(list[0].url, 'http://127.0.0.1:8080');
  assert.strictEqual(list[0].local, true);
});

test('a cloud endpoint stores a key but the list never returns it', () => {
  const saved = endpoints.upsert({ id: 'cloud', name: 'Cloud', url: 'https://cloud.example', model: 'reviewer-1', apiKey: 'sk-secret' });
  assert.strictEqual(saved.keySet, true);
  assert.strictEqual(saved.local, false);
  assert.ok(!JSON.stringify(endpoints.list()).includes('sk-secret'));
  assert.strictEqual(endpoints.get('cloud').apiKey, 'sk-secret');
});

test('editing without a key keeps the stored one; an empty key clears it', () => {
  endpoints.upsert({ id: 'cloud', url: 'https://cloud.example', model: 'reviewer-2' });
  assert.strictEqual(endpoints.get('cloud').apiKey, 'sk-secret');
  endpoints.upsert({ id: 'cloud', url: 'https://cloud.example', apiKey: '' });
  assert.strictEqual(endpoints.get('cloud').apiKey, '');
  assert.strictEqual(endpoints.list().find((e) => e.id === 'cloud').keySet, false);
});

test('bad ids and URLs are rejected', () => {
  assert.throws(() => endpoints.upsert({ id: '../x', url: 'https://ok.example' }), /id must match/);
  assert.throws(() => endpoints.upsert({ id: 'x', url: 'file:///etc/passwd' }), /url must start/);
});

test('an endpoint can be deleted except the local one', () => {
  endpoints.upsert({ id: 'temp', url: 'https://temp.example', model: 'm' });
  assert.strictEqual(endpoints.get('temp').id, 'temp');
  assert.deepStrictEqual(endpoints.remove('temp'), { ok: true, id: 'temp' });
  assert.strictEqual(endpoints.get('temp'), null);
  assert.throws(() => endpoints.remove('local'), /cannot be removed/);
});

test('local detection covers loopback names only', () => {
  assert.strictEqual(endpoints.isLocal('http://127.0.0.1:8080'), true);
  assert.strictEqual(endpoints.isLocal('http://localhost:1234/v1'), true);
  assert.strictEqual(endpoints.isLocal('http://[::1]:8080'), true);
  assert.strictEqual(endpoints.isLocal('https://api.openai.com'), false);
});
