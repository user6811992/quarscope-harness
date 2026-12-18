const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bridge = require('../src/model_bridge');
const registry = require('../src/model_registry');

function tmpdir(name) { return fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-' + name + '-')); }

test('model_bridge: storePaths returns ollama and lmstudio locations', () => {
  const p = bridge.storePaths('/fakehome');
  assert.ok(p.ollama.includes('ollama'));
  assert.ok(p.lmStudio.includes('lmstudio'));
  assert.ok(p.manifests.includes('manifests'));
  assert.ok(p.blobs.includes('blobs'));
});

test('model_bridge: detectModelStores reports missing stores cleanly', () => {
  const r = bridge.detectModelStores(path.join(os.tmpdir(), 'quarscope-no-such-home-' + Date.now()));
  assert.equal(r.ollama.exists, false);
  assert.equal(r.lmStudio.exists, false);
  assert.equal(r.canBridge, false);
});

test('model_bridge: listOllamaModels reads manifests and blob digests', () => {
  const root = tmpdir('bridge-models');
  try {
    const p = bridge.storePaths(root);
    fs.mkdirSync(path.join(p.manifests, 'library', 'llama3.2'), { recursive: true });
    fs.mkdirSync(p.blobs, { recursive: true });
    fs.writeFileSync(path.join(p.blobs, 'sha256-abcdef123456'), 'fakeblob');
    fs.writeFileSync(path.join(p.manifests, 'library', 'llama3.2', 'latest'), JSON.stringify({ layers: [{ digest: 'sha256:abcdef123456' }] }));
    const models = bridge.listOllamaModels(root);
    assert.equal(models.length, 1);
    assert.ok(models[0].name.includes('llama3.2'));
    assert.equal(models[0].blobPaths.length, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('model_bridge: syncModels dryRun does not create links and tools expose status/sync', () => {
  const root = tmpdir('bridge-dry');
  try {
    const r = bridge.syncModels(root, { dryRun: true });
    assert.equal(r.ok, true);
    assert.ok(Array.isArray(r.skippedLinks));
    assert.deepEqual(bridge.tools().map((t) => t.name), ['model_bridge_status', 'model_bridge_sync']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('model_registry: normalizeName strips shard tags and hashes', () => {
  assert.equal(registry.normalizeName('model-00001-of-00002.gguf'), 'model');
  assert.ok(!registry.normalizeName('sha256-abcdef').startsWith('sha256-'));
});

test('model_registry: dedupe removes bridged duplicates', () => {
  const out = registry.dedupe([
    { name: 'llama3:8b', sizeGB: 4.7, provider: 'ollama' },
    { name: 'llama3-8b.gguf', sizeGB: 4.7, provider: 'lmstudio' },
    { name: 'unique-model', sizeGB: 2.1, provider: 'llamacpp' },
  ]);
  assert.equal(out.length, 2);
  assert.ok(out.some((x) => x.bridged));
  assert.ok(out.some((x) => x.providers.includes('lmstudio')));
});

test('model_registry: PROVIDERS includes all local backends', () => {
  for (const p of ['ollama', 'lmstudio', 'vllm']) assert.ok(registry.PROVIDERS.includes(p));
});
