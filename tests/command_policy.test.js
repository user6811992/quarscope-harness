const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const coding = require('../src/tools/coding');
const policy = require('../src/command_policy');

test('command policy: read-only is allowed and destructive needs approval', () => {
  assert.equal(policy.evaluateCommand('git status', {}).allowed, true);
  assert.equal(policy.evaluateCommand('git add .', {}).allowed, false);
  assert.equal(policy.evaluateCommand('git add .', { allowDestructive: true }).allowed, true);
  assert.equal(policy.evaluateCommand('rm -rf .', { allowDestructive: true }).allowed, false);
});

test('command policy: explicit allowlist can permit a destructive command', () => {
  const r = policy.evaluateCommand('git add .', {
    allowDestructive: false,
    allowedDestructive: ['^git add \\.$'],
  });
  assert.equal(r.allowed, true);
  assert.equal(r.category, 'destructive');
});

test('run_command denies destructive commands without allowDestructive', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-cmd-policy-'));
  try {
    const r = await coding.execCodingTool('run_command', { command: 'git add .' }, dir, { allowShell: true });
    assert.equal(r.ok, false);
    assert.match(r.output, /command policy/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});