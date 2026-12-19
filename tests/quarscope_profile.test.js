const { test } = require('node:test');
const assert = require('node:assert');
const hp = require('../src/hardware_profile');

test('qwen4 resolves to a lean local profile', () => {
  const p = hp.resolve('qwen4');
  assert.ok(['qwen4-8gb', 'qwen4-12gb', 'qwen4-24gb'].includes(p.name), p.name);
  assert.ok(p.toolBudget <= 32, String(p.toolBudget));
});

test('cloud model keeps the wide default budget', () => {
  assert.equal(hp.resolve('gpt-4o').toolBudget, 64);
});

test('explicit profile overrides detection', () => {
  assert.equal(hp.resolve('gpt-4o', { profile: 'qwen4-8gb' }).toolBudget, 12);
});

test('qwen4-8gb profile caps subagent recursion', () => {
  const p = hp.resolve('qwen4', { profile: 'qwen4-8gb' });
  assert.equal(p.maxSubagentDepth, 1);
  assert.equal(p.maxSubagents, 2);
});

test('qwen4-12gb profile allows one more subagent level', () => {
  const p = hp.resolve('qwen4', { profile: 'qwen4-12gb' });
  assert.equal(p.maxSubagentDepth, 2);
  assert.equal(p.maxSubagents, 3);
});
