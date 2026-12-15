const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-connprof-'));
process.env.QUARSCOPE_DATA_DIR = tmp;
const cp = require('../src/connection_profiles');

after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} });

test('connection_profiles: save, list, get and remove', () => {
  const saved = cp.save('local llama', { backendType: 'llamacpp', backendUrl: 'http://127.0.0.1:8080', model: 'C:\\models\\x.gguf' });
  assert.equal(saved.ok, true);
  assert.equal(saved.profile.name, 'local_llama');
  assert.equal(cp.list().length, 1);
  assert.equal(cp.get('local_llama').backendUrl, 'http://127.0.0.1:8080');
  assert.equal(cp.remove('local_llama').removed, true);
  assert.equal(cp.list().length, 0);
});

test('connection_profiles: rejects unsafe fields', () => {
  assert.equal(cp.save('bad', { backendType: '../escape', backendUrl: 'http://127.0.0.1:1' }).ok, false);
  assert.equal(cp.save('bad', { backendType: 'llamacpp', backendUrl: 'file:///etc/passwd' }).ok, false);
  assert.equal(cp.save('bad', { backendUrl: 'http://127.0.0.1:1' }).ok, false);
});

test('connection_profiles: apply updates backend and settings', () => {
  cp.save('ollama-local', { backendType: 'ollama', backendUrl: 'http://127.0.0.1:11434', model: 'llama3' });
  const r = cp.apply('ollama-local');
  assert.equal(r.ok, true);
  assert.equal(r.type, 'ollama');
  assert.equal(r.url, 'http://127.0.0.1:11434');
  const settings = require('../src/settings').load();
  assert.equal(settings.BACKEND_TYPE, 'ollama');
  assert.equal(settings.BACKEND_URL, 'http://127.0.0.1:11434');
  assert.equal(settings.QUARSCOPE_MODEL, 'llama3');
  assert.ok(cp.tools().some((t) => t.name === 'connection_profile_apply'));
});
