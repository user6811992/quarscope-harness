const { test } = require('node:test');
const assert = require('node:assert');
const { buildArgs } = require('../src/local_stack');

test('stack args use the qwen4-8gb profile', () => {
  const { args } = buildArgs({ llamaBin: 'llama-server', model: 'model.gguf', port: 8080, profile: 'qwen4-8gb' });
  assert.ok(args.includes('--n-cpu-moe'));
  assert.equal(args[args.indexOf('--n-cpu-moe') + 1], '32');
  assert.equal(args[args.indexOf('-ub') + 1], '2048');
  assert.ok(args.includes('--spec-type'));
  assert.ok(args.includes('draft-mtp'));
});

test('stack args fail clearly without a model path', () => {
  assert.throws(() => buildArgs({ llamaBin: 'llama-server', model: '', port: 8080, profile: 'qwen4-8gb' }), /model path missing/);
});

test('thread count and MTP draft depth come from config', () => {
  const { args } = buildArgs({
    llamaBin: 'llama-server', model: 'm.gguf', port: 8080, profile: 'qwen4-8gb', threads: 8, draftMax: 2,
  });
  assert.strictEqual(args[args.indexOf('-t') + 1], '8');
  assert.strictEqual(args[args.indexOf('--spec-draft-n-max') + 1], '2');
});

test('invalid thread and draft values fail clearly', () => {
  assert.throws(() => buildArgs({ llamaBin: 'llama-server', model: 'm.gguf', port: 8080, profile: 'qwen4-8gb', threads: 0 }), /invalid threads/);
  assert.throws(() => buildArgs({ llamaBin: 'llama-server', model: 'm.gguf', port: 8080, profile: 'qwen4-8gb', draftMax: 99 }), /invalid draftMax/);
});

test('quantized KV cache type applies to both K and V', () => {
  const { args } = buildArgs({ llamaBin: 'llama-server', model: 'm.gguf', port: 8080, profile: 'qwen4-8gb', kvType: 'q8_0' });
  assert.strictEqual(args[args.indexOf('-ctk') + 1], 'q8_0');
  assert.strictEqual(args[args.indexOf('-ctv') + 1], 'q8_0');
  assert.throws(() => buildArgs({ llamaBin: 'llama-server', model: 'm.gguf', port: 8080, profile: 'qwen4-8gb', kvType: 'half' }), /invalid kvType/);
});

test('mtp:false suppresses MTP flags, mtp:true keeps them', () => {
  const base = { llamaBin: 'llama-server', model: 'm.gguf', port: 8080, profile: 'qwen4-8gb' };
  const off = buildArgs(Object.assign({}, base, { mtp: false })).args;
  assert.ok(!off.includes('--spec-type'), 'MTP flags must be absent when mtp is false');
  assert.ok(!off.includes('--spec-draft-n-max'));
  const on = buildArgs(Object.assign({}, base, { mtp: true })).args;
  assert.ok(on.includes('--spec-type'));
});

test('QUARSCOPE_MTP=false overrides the profile default', () => {
  const { loadConfig } = require('../src/local_stack');
  const prev = process.env.QUARSCOPE_MTP;
  try {
    process.env.QUARSCOPE_MTP = 'false';
    assert.strictEqual(loadConfig().mtp, false);
    process.env.QUARSCOPE_MTP = 'true';
    assert.strictEqual(loadConfig().mtp, true);
  } finally {
    if (prev === undefined) delete process.env.QUARSCOPE_MTP; else process.env.QUARSCOPE_MTP = prev;
  }
});

test('launchers only report failure after the server process exits', () => {
  const fs = require('fs');
  const path = require('path');
  const app = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'launch-app.ps1'), 'utf8');
  assert.match(app, /AddSeconds\(180\)/);
  assert.match(app, /\$server\.HasExited/);
  const dev = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'launch-quarscope.ps1'), 'utf8');
  assert.match(dev, /\$proc\.HasExited/);
  assert.doesNotMatch(dev, /for \(\$i = 0; \$i -lt 240;/);
});
