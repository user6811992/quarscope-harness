const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

const SRC = path.join(__dirname, '..', 'src');
const originalDataDir = process.env.QUARSCOPE_DATA_DIR;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-hwprof-'));
process.env.QUARSCOPE_DATA_DIR = tmp;
delete require.cache[require.resolve(path.join(SRC, 'core', 'config'))];
delete require.cache[require.resolve(path.join(SRC, 'hardware_profiles'))];
const hp = require(path.join(SRC, 'hardware_profiles'));

const baseProfile = {
  name: 'my-amd-vulkan',
  backendType: 'llamacpp',
  engine: 'llama.cpp (Vulkan)',
  quant: 'Q4_K_M',
  context: 16384,
  threads: 12,
  gpuLayers: 40,
  host: '127.0.0.1',
  port: 8081,
  device: 'Vulkan0',
  model: 'D:\\AiModels\\model.gguf',
  flags: ['--n-gpu-to-vulkan'],
  notes: 'RX 5700 XT 8GB',
};

test('hardware_profile: validation drops unknown and unsafe fields', () => {
  const v = hp.validate({ ...baseProfile, command: 'rm -rf /', flags: ['--ok; curl evil'] });
  assert.equal(v.ok, true);
  assert.equal(v.profile.command, undefined);
  assert.ok(v.warnings.some((w) => w.includes('command')));
  assert.ok(v.warnings.some((w) => w.includes('flags')));
  assert.equal(v.profile.flags, undefined);
  assert.deepEqual(hp.validate(baseProfile).profile.flags, baseProfile.flags);
  const bad = hp.validate({ name: 'x', context: -5 });
  assert.equal(bad.profile.context, undefined);
  assert.ok(bad.warnings.some((w) => w.includes('context')));
});

test('hardware_profile: save, list, get, export, import', () => {
  const s = hp.save('my-amd-vulkan', baseProfile);
  assert.equal(s.ok, true);
  assert.equal(hp.get('my-amd-vulkan').engine, baseProfile.engine);
  assert.equal(hp.list().length, 1);
  const ex = hp.exportProfile('my-amd-vulkan');
  assert.equal(ex.ok, true);
  assert.equal(hp.remove('my-amd-vulkan').ok, true);
  const im = hp.importProfile(ex.json);
  assert.equal(im.ok, true);
  assert.equal(hp.list().length, 1);
});

test('hardware_profile: backendType is canonical; engine aliases normalize; variants and mismatches are preserved', () => {
  const variant = hp.validate({ name: 'arc', backendType: 'llama.cpp', engine: 'llama.cpp (Vulkan)' });
  assert.equal(variant.profile.backendType, 'llamacpp');
  assert.equal(variant.profile.engine, 'llama.cpp (Vulkan)');
  assert.deepEqual(variant.warnings, []);

  const legacyEngine = hp.validate({ name: 'lm', engine: 'LM Studio' });
  assert.equal(legacyEngine.profile.backendType, 'lmstudio');
  assert.equal(legacyEngine.profile.engine, 'LM Studio');

  const mismatch = hp.validate({ name: 'mismatch', backendType: 'llamacpp', engine: 'LM Studio' });
  assert.equal(mismatch.profile.backendType, 'llamacpp'); // never silently switch backends
  assert.equal(mismatch.profile.engine, 'LM Studio');
  assert.ok(mismatch.warnings.some((w) => w.includes('keeping backendType')));
});

test('hardware_profile: list normalizes legacy engine-only profiles and orders backendType before engine', () => {
  fs.mkdirSync(hp.DIR(), { recursive: true });
  fs.writeFileSync(path.join(hp.DIR(), 'legacy.json'), JSON.stringify({ name: 'legacy', engine: 'llama.cpp (Vulkan)', quant: 'Q5_K_M' }));
  const listed = hp.list().find((p) => p.name === 'legacy');
  assert.equal(listed.backendType, 'llamacpp');
  assert.equal(listed.engine, 'llama.cpp (Vulkan)');
});

test('hardware_profile: active profile applies env at startup', () => {
  assert.equal(hp.setActive('my-amd-vulkan').ok, true);
  const applied = hp.applyActive();
  assert.equal(applied.ok, true);
  assert.equal(applied.env.BACKEND_TYPE, 'llamacpp');
  assert.equal(applied.env.BACKEND_URL, 'http://127.0.0.1:8081');
  assert.equal(process.env.QUARSCOPE_CONTEXT, '16384');
  assert.equal(process.env.QUARSCOPE_BACKEND_FLAGS, '--n-gpu-to-vulkan');
  const settings = JSON.parse(fs.readFileSync(path.join(tmp, 'settings.json'), 'utf8'));
  assert.equal(settings.BACKEND_TYPE, 'llamacpp');
});

test('hardware_profile: suggest produces a usable profile including model', () => {
  const s = hp.suggest();
  assert.equal(s.ok, true);
  const v = hp.validate(s.profile);
  assert.equal(v.ok, true);
  assert.equal(typeof s.profile.model, 'string');
  assert.ok(s.profile.model.length > 0);
});

test('hardware_profile: applying a saved profile ignores harness metadata', () => {
  const saved = hp.get('my-amd-vulkan');
  assert.ok(saved && saved.id && saved.saved);
  const applied = hp.apply(saved);
  assert.equal(applied.ok, true);
  assert.deepEqual(applied.warnings, []);
  assert.equal(applied.profile.id, undefined);
  assert.equal(applied.profile.saved, undefined);
});

test('hardware_profile: apply replaces stale URL when backend type changes', () => {
  const b = require(path.join(SRC, 'backends'));
  const oldType = b.getType();
  const oldUrl = process.env.BACKEND_URL;
  try {
    b.setBackend('llamacpp', 'http://127.0.0.1:8081');
    process.env.BACKEND_URL = 'http://127.0.0.1:8081';
    const applied = hp.apply({ name: 'switch-lmstudio', backendType: 'lmstudio' });
    assert.equal(applied.ok, true);
    assert.equal(applied.env.BACKEND_URL, 'http://127.0.0.1:1234');
    assert.equal(process.env.BACKEND_URL, 'http://127.0.0.1:1234');
  } finally {
    if (oldType) b.setBackend(oldType, oldUrl);
    if (oldUrl == null) delete process.env.BACKEND_URL; else process.env.BACKEND_URL = oldUrl;
  }
});

test('hardware_profile: suggest prefers current backend and configured model', () => {
  const b = require(path.join(SRC, 'backends'));
  const oldType = b.getType();
  const oldModel = process.env.QUARSCOPE_MODEL;
  try {
    b.setBackend('llamacpp', 'http://127.0.0.1:8081');
    process.env.QUARSCOPE_MODEL = 'local-only-model.gguf';
    const s = hp.suggest();
    assert.equal(s.ok, true);
    assert.equal(s.profile.backendType, 'llamacpp');
    assert.equal(s.profile.model, 'local-only-model.gguf');
  } finally {
    if (oldType) b.setBackend(oldType);
    if (oldModel == null) delete process.env.QUARSCOPE_MODEL; else process.env.QUARSCOPE_MODEL = oldModel;
  }
});

test('hardware_profile: vendor-neutral profiles cannot modify the trust ledger', () => {
  const trust = require(path.join(SRC, 'model_trust'));
  const sha256 = 'a'.repeat(64);
  assert.equal(trust.observe({ sha256, pathHint: 'local.gguf', source: 'local', sizeBytes: 100 }).ok, true);
  assert.equal(trust.setCanary(sha256, { version: 1, passed: true, cases: [{ id: 'x', passed: true }] }).ok, true);
  assert.equal(trust.setTrusted(sha256, true, 'explicit decision').ok, true);
  const original = trust.list();

  const profiles = [
    { name: 'arc-vulkan', backendType: 'llamacpp', engine: 'llama.cpp (Vulkan)', device: 'Vulkan0', gpuLayers: 999 },
    { name: 'amd-vulkan', backendType: 'llamacpp', engine: 'llama.cpp (Vulkan)', device: 'Vulkan0', gpuLayers: 20 },
    { name: 'cuda', backendType: 'llamacpp', engine: 'llama.cpp (CUDA)', device: 'CUDA0', gpuLayers: 40 },
    { name: 'metal', backendType: 'llamacpp', engine: 'llama.cpp (Metal)', gpuLayers: 99 },
    { name: 'cpu', backendType: 'llamacpp', engine: 'llama.cpp', gpuLayers: 0, threads: 16 },
    { name: 'ollama', backendType: 'ollama', engine: 'Ollama' },
    { name: 'lmstudio', backendType: 'lmstudio', engine: 'LM Studio' },
    { name: 'openai', backendType: 'openai', engine: 'OpenAI-compatible' },
  ];

  for (const profile of profiles) {
    const injected = {
      ...profile,
      sha256: 'b'.repeat(64), trusted: false, trustedAt: null,
      canary: null, preflight: null, source: 'url', sourceRef: 'https://example.invalid/model',
    };
    const checked = hp.validate(injected);
    assert.equal(checked.ok, true);
    for (const field of ['sha256', 'trusted', 'trustedAt', 'canary', 'preflight', 'source', 'sourceRef']) {
      assert.equal(checked.profile[field], undefined, field + ' must be dropped');
    }
    assert.equal(hp.apply(checked.profile).ok, true);
    assert.deepEqual(trust.list(), original, 'profile apply must not rewrite the ledger');
  }
});

test('hardware_profile: contextLimit uses env then active profile then default', () => {
  const prev = process.env.QUARSCOPE_CONTEXT;
  try {
    process.env.QUARSCOPE_CONTEXT = '32768';
    assert.equal(hp.contextLimit(), 32768);
    delete process.env.QUARSCOPE_CONTEXT;
    assert.equal(hp.contextLimit(), baseProfile.context);
  } finally {
    if (prev == null) delete process.env.QUARSCOPE_CONTEXT; else process.env.QUARSCOPE_CONTEXT = prev;
  }
  const fresh = path.join(__dirname, '..', 'src', 'hardware_profiles.js');
  // Isolated module with no active profile -> 8192 default.
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-ctx-'));
  const savedDir = process.env.QUARSCOPE_DATA_DIR;
  try {
    process.env.QUARSCOPE_DATA_DIR = tmp2;
    delete require.cache[require.resolve(path.join(SRC, 'core', 'config'))];
    delete require.cache[require.resolve(fresh)];
    const freshHp = require(fresh);
    delete process.env.QUARSCOPE_CONTEXT;
    assert.equal(freshHp.contextLimit(), 8192);
  } finally {
    if (savedDir == null) delete process.env.QUARSCOPE_DATA_DIR; else process.env.QUARSCOPE_DATA_DIR = savedDir;
    delete require.cache[require.resolve(path.join(SRC, 'core', 'config'))];
    delete require.cache[require.resolve(fresh)];
    require(fresh);
    fs.rmSync(tmp2, { recursive: true, force: true });
  }
});

test('hardware_profile: MCP tools wired', () => {
  const root = path.join(__dirname, '..');
  const mcp = fs.readFileSync(path.join(root, 'src', 'mcp_server.js'), 'utf8');
  assert.ok(mcp.includes('./hardware_profiles'));
  assert.ok(mcp.includes("name.startsWith('hardware_profile_')"));
});

test.after(() => {
  if (originalDataDir == null) delete process.env.QUARSCOPE_DATA_DIR;
  else process.env.QUARSCOPE_DATA_DIR = originalDataDir;
  fs.rmSync(tmp, { recursive: true, force: true });
});

