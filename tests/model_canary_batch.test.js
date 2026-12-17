const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const batch = require('../src/model_canary_batch');

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
function fakeGguf(file) {
  fs.writeFileSync(file, Buffer.concat([Buffer.from('GGUF', 'ascii'), u32(3), u64(0), u64(0)]));
}

test('batch: finds only GGUF files, recursively, without duplicates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-batch-'));
  try {
    fs.mkdirSync(path.join(dir, 'sub'));
    fakeGguf(path.join(dir, 'a.gguf'));
    fakeGguf(path.join(dir, 'sub', 'b.gguf'));
    fs.writeFileSync(path.join(dir, 'skip.txt'), 'no');
    const found = batch.filesIn(dir);
    assert.equal(found.length, 2);
    assert.ok(!found.some((f) => f.endsWith('skip.txt')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('batch: runs sequentially and stores scores via runAndStore', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-batch-'));
  try {
    fakeGguf(path.join(dir, 'one.gguf'));
    fakeGguf(path.join(dir, 'two.gguf'));
    const calls = [];
    const deps = { canary: { runAndStore: async (opts) => {
      calls.push(opts.model);
      return { ok: true, sha256: 'a'.repeat(64), canary: { score: 4, passed: calls.length === 1 } };
    } } };
    const r = await batch.run({ roots: [dir], limit: 2, chat: async () => ({}) }, deps);
    assert.equal(r.ok, true);
    assert.equal(r.total, 2);
    assert.equal(r.passed, 1);
    assert.equal(r.failed, 1);
    assert.equal(calls.length, 2);
    assert.ok(r.note.includes('not a safety proof'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('batch: limits work and reports errors without aborting the rest', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-batch-'));
  try {
    for (const n of ['a', 'b', 'c']) fakeGguf(path.join(dir, n + '.gguf'));
    let n = 0;
    const deps = { canary: { runAndStore: async () => {
      n += 1;
      if (n === 1) return { ok: false, error: 'backend offline' };
      return { ok: true, sha256: 'b'.repeat(64), canary: { score: 4, passed: true } };
    } } };
    const r = await batch.run({ roots: [dir], limit: 2, chat: async () => ({}) }, deps);
    assert.equal(r.total, 2);
    assert.equal(r.errors, 1);
    assert.equal(r.passed, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('batch: alias inputs add cases and skipped without dropping existing fields', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-batch-'));
  try {
    fakeGguf(path.join(dir, 'one.gguf'));
    const deps = { canary: { runAndStore: async () => ({ ok: true, sha256: 'c'.repeat(64), canary: { score: 4, passed: true, cases: [{ id: 'x', passed: true }] } }) } };
    const r = await batch.run({ dir, chat: async () => ({}) }, deps);
    assert.equal(r.total, 1);
    assert.equal(r.results[0].cases.length, 1);
    assert.ok(Array.isArray(r.skipped));
    assert.equal(r.results[0].canary.cases.length, 1); // existing field kept
    const r2 = await batch.run({ models: [path.join(dir, 'one.gguf')], chat: async () => ({}) }, deps);
    assert.equal(r2.total, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('batch: refuses a healthy external backend and binds chat to its own URL', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-batch-'));
  try {
    fakeGguf(path.join(dir, 'one.gguf'));
    const calls = [];
    const deps = {
      canary: { runAndStore: async (o) => { calls.push(o.chat); return { ok: true, sha256: 'd'.repeat(64), canary: { score: 4, passed: true } }; } },
      backends: { getType: () => 'llamacpp', getUrl: () => 'http://127.0.0.1:8081', setBackend: () => {}, backendChat: async () => ({}) },
      backendSetup: {
        healthy: async () => true,
        ensure: async () => { throw new Error('ensure should not be called'); },
        isHarnessOwned: () => false,
        stopOwned: async () => {},
      },
    };
    const r = await batch.run({ roots: [dir], url: 'http://127.0.0.1:8091' }, deps);
    assert.equal(r.errors, 1);
    assert.match(r.results[0].error, /already listening/);
    assert.equal(calls.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('batch: refuses non-llamacpp global backend without injected chat', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-batch-'));
  const oldType = process.env.BACKEND_TYPE;
  try {
    fakeGguf(path.join(dir, 'one.gguf'));
    process.env.BACKEND_TYPE = 'ollama';
    let called = 0;
    const r = await batch.run({ roots: [dir] }, { canary: { runAndStore: async () => { called += 1; return { ok: true }; } }, backends: { getType: () => 'ollama' } });
    assert.equal(r.ok, false);
    assert.match(r.error, /wrong-model/);
    assert.equal(called, 0);
  } finally {
    if (oldType === undefined) delete process.env.BACKEND_TYPE; else process.env.BACKEND_TYPE = oldType;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('batch: stale harness-owned child is stopped and restarted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-batch-'));
  try {
    fakeGguf(path.join(dir, 'one.gguf'));
    let stopped = 0;
    let ensured = 0;
    const r = await batch.run({ roots: [dir] }, {
      canary: { runAndStore: async () => ({ ok: true, sha256: 'e'.repeat(64), canary: { score: 4, passed: true } }) },
      backends: { getType: () => 'llamacpp' },
      backendSetup: {
        healthy: async () => true,
        isHarnessOwned: () => true,
        stopOwned: async () => { stopped += 1; },
        ensure: async () => { ensured += 1; return { ok: true, started: true, harnessOwned: true }; },
      },
    });
    assert.equal(r.errors, 0, JSON.stringify(r.results));
    assert.ok(stopped >= 1);
    assert.equal(ensured, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('batch: rejects concurrent invocation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-batch-'));
  try {
    fakeGguf(path.join(dir, 'one.gguf'));
    let release;
    const first = batch.run({ roots: [dir], chat: async () => ({}) }, { canary: { runAndStore: async () => new Promise((resolve) => { release = () => resolve({ ok: true, canary: { score: 4, passed: true } }); }) } });
    await new Promise((resolve) => setImmediate(resolve));
    const second = await batch.run({ roots: [dir], chat: async () => ({}) });
    assert.equal(second.ok, false);
    assert.equal(second.busy, true);
    assert.equal(second.error, 'batch already running');
    release();
    await first;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('batch: chatFor local HTTP stub URL/body and reasoning-only parsing', async () => {
  const oldFetch = global.fetch;
  let seen;
  try {
    global.fetch = async (url, opts) => {
      seen = { url, body: JSON.parse(opts.body) };
      return { ok: true, json: async () => ({ choices: [{ message: { content: '', reasoning_content: 'reasoning only' } }] }) };
    };
    const out = await batch.chatFor('http://127.0.0.1:8091', 'm.gguf')({
      model: 'other.gguf',
      messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }],
      maxTokens: 1,
      options: { temperature: 1, num_predict: 1 },
    }, null, AbortSignal.timeout(1000));
    assert.equal(seen.url, 'http://127.0.0.1:8091/v1/chat/completions');
    assert.equal(seen.body.model, 'm.gguf');
    assert.deepEqual(seen.body.messages, [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }]);
    assert.deepEqual(seen.body.tools, []);
    assert.equal(seen.body.stream, false);
    assert.equal(seen.body.temperature, 0);
    assert.equal(seen.body.max_tokens, 1);
    assert.equal(require('../src/model_canary').textOf(out), 'reasoning only');
  } finally { global.fetch = oldFetch; }
});

test('batch: MCP tool surface is registered', async () => {
  const root = path.join(__dirname, '..');
  assert.ok(batch.tools().some((t) => t.name === 'model_canary_batch'));
  const mcp = fs.readFileSync(path.join(root, 'src', 'mcp_server.js'), 'utf8');
  assert.ok(mcp.includes("require('./model_canary_batch').dispatch"));
});

