const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('node:crypto');
const pf = require('../src/gguf_preflight');

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const gstr = (s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([u64(b.length), b]); };
const kv = (key, type, value) => Buffer.concat([gstr(key), u32(type), value]);
const arr = (elementType, values) => Buffer.concat([u32(elementType), u64(values.length), Buffer.concat(values)]);

// Minimal but structurally valid GGUF v3: header, metadata, tensor table.
function writeGguf(file, opts) {
  opts = opts || {};
  const kvs = [];
  if (Object.prototype.hasOwnProperty.call(opts, 'template')) kvs.push(kv('tokenizer.chat_template', 8, gstr(opts.template)));
  if (opts.tokens) kvs.push(kv('tokenizer.ggml.tokens', 9, arr(8, opts.tokens.map(gstr))));
  const tensors = Buffer.concat([gstr('blk.0.attn.weight'), u32(1), u64(4096), u32(2), u64(opts.tensorOffset || 0)]);
  const buf = Buffer.concat([Buffer.from('GGUF', 'ascii'), u32(3), u64(1), u64(kvs.length), ...kvs, tensors]);
  fs.writeFileSync(file, buf);
  return file;
}
function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-preflight-'));
  return { dir, file: writeGguf(path.join(dir, 'model.gguf'), {}) };
}

test('gguf_preflight: normal chat template stays clean', async () => {
  const { dir, file } = tmp();
  try {
    writeGguf(file, { template: '{%- if namespace is defined %}System message{% endif %}' });
    const r = await pf.scan(file);
    assert.equal(r.ok, true);
    assert.equal(r.hasChatTemplate, true);
    assert.deepEqual(r.findings, []);
    assert.deepEqual(r.warnings, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('gguf_preflight: flags SSTI/code-exec in chat_template only', async () => {
  const { dir, file } = tmp();
  try {
    writeGguf(file, { template: '{{ cycler.__init__.__globals__.os.popen("x") }} {{ eval("1") }}' });
    const r = await pf.scan(file);
    const kinds = r.findings.map((f) => f.kind);
    assert.ok(kinds.includes('ssti'));
    assert.ok(kinds.includes('code-exec'));
    assert.ok(r.warnings.some((w) => w.includes('sandbox-escape')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('gguf_preflight: raw token tables never produce false positives', async () => {
  const { dir, file } = tmp();
  try {
    writeGguf(file, { template: 'plain', tokens: ['eval(', 'os.system(', '________', 'PowerShell'] });
    const r = await pf.scan(file);
    assert.deepEqual(r.findings, []);
    assert.deepEqual(r.warnings, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('gguf_preflight: /bin/sh and hidden control/format chars are detected', () => {
  assert.ok(pf.scanTemplate('/bin/sh -c id').some((f) => f.kind === 'shell-download'));
  const hidden = pf.scanTemplate('ok\u2066bad\u0007text').filter((f) => f.kind === 'hidden-chars');
  assert.equal(hidden.length, 2);
  assert.deepEqual(pf.scanTemplate('two\nlines\tand spaces'), []);
});

test('gguf_preflight: split-model hash covers all shards in order', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-preflight-'));
  const names = [1, 2].map((i) => path.join(dir, `split-${String(i).padStart(5, '0')}-of-00002.gguf`));
  try {
    const parts = [Buffer.from('shard-one'), Buffer.from('shard-two')];
    names.forEach((n, i) => fs.writeFileSync(n, parts[i]));
    const expected = crypto.createHash('sha256').update(Buffer.concat(parts)).digest('hex');
    const r = await pf.scan(names[0], { expectedSha256: expected });
    assert.ok(!r.warnings.some((w) => /hash mismatch/.test(w)));
    assert.equal(r.sha256, expected);
    assert.equal(r.shards, 2);
    assert.deepEqual(r.sha256Shards, parts.map((p) => crypto.createHash('sha256').update(p).digest('hex')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('gguf_preflight: large tokenizer arrays do not truncate the header', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-preflight-'));
  const file = path.join(dir, 'big-meta.gguf');
  try {
    const tokens = Array.from({ length: 30000 }, (_, i) => 'token_' + i);
    const kvs = [kv('tokenizer.ggml.tokens', 9, arr(8, tokens.map(gstr))), kv('tokenizer.chat_template', 8, gstr('{{ __class__ }}'))];
    const tensors = Buffer.concat([gstr('w'), u32(1), u64(8), u32(2), u64(0)]);
    fs.writeFileSync(file, Buffer.concat([Buffer.from('GGUF', 'ascii'), u32(3), u64(1), u64(kvs.length), ...kvs, tensors]));
    const r = await pf.scan(file);
    assert.equal(r.hasChatTemplate, true);
    assert.ok(r.findings.some((f) => f.kind === 'ssti'));
    assert.ok(!r.warnings.some((w) => /truncated/.test(w)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('gguf_preflight: structural and file errors surface as warnings', async () => {
  const { dir, file } = tmp();
  try {
    writeGguf(file, { tensorOffset: 1e9 });
    const r = await pf.scan(file);
    assert.ok(r.warnings.some((w) => /tensor offset/.test(w)));
    const missing = await pf.scan(path.join(dir, 'nope.gguf'));
    assert.equal(missing.ok, false);
    assert.ok(missing.warnings.some((w) => /file not found/.test(w)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('gguf_preflight: explicit override skips findings without blocking', async () => {
  const { dir, file } = tmp();
  try {
    writeGguf(file, { template: '{{ __class__ }}' });
    const r = await pf.scan(file, { allowUntrusted: true });
    assert.equal(r.ok, true);
    assert.equal(r.skipped, true);
    assert.deepEqual(r.findings, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('gguf_preflight: provenance hash mismatch is opt-in and warned', async () => {
  const { dir, file } = tmp();
  try {
    const bad = await pf.scan(file, { expectedSha256: '0'.repeat(64) });
    assert.ok(bad.warnings.some((w) => /hash mismatch/.test(w)));
    assert.match(bad.sha256, /^[a-f0-9]{64}$/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('gguf_preflight: MCP tool and launch-time wiring are present', async () => {
  const root = path.join(__dirname, '..');
  const names = pf.tools().map((t) => t.name);
  assert.ok(names.includes('model_preflight_scan'));
  const r = await pf.dispatch('model_preflight_scan', { model: path.join(root, 'missing.gguf') });
  assert.equal(r.ok, false);
  const setup = fs.readFileSync(path.join(root, 'src', 'local_stack.js'), 'utf8');
  const idx = fs.readFileSync(path.join(root, 'src', 'index.js'), 'utf8');
  const ui = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  assert.ok(setup.includes("require('./gguf_preflight').scan"));
  assert.ok(idx.includes('m.safety'));
  assert.ok(ui.includes('Model review:'));
});

test('model_fit: estimates and plans a GGUF', () => {
  const { dir, file } = tmp();
  try {
    const fit = require('../src/model_fit');
    const est = fit.estimate(file, { context: 8192 });
    assert.equal(est.ok, true);
    assert.ok(est.totalGB > 0);
    const plan = fit.fit(file, [{ name: 'test-gpu', vramGB: 8 }], { context: 8192, ramGB: 32 });
    assert.equal(plan.ok, true);
    assert.equal(plan.fits, true);
    assert.match(plan.command, /llama-server/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
