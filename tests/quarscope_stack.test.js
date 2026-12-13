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
