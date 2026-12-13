const { test } = require('node:test');
const assert = require('node:assert');
const at = require('../src/hardware_autotune');

test('hardware_autotune: derives backend/context/tool settings', () => {
  const t = at.tune();
  assert.equal(typeof t.profile, 'string');
  assert.ok(t.profile.length > 0);
  assert.equal(typeof t.settings.backendType, 'string');
  assert.ok(t.settings.context >= 512);
  assert.equal(typeof t.settings.toolBudget, 'number');
  assert.ok(t.settings.llama === null || typeof t.settings.llama === 'object');
});

test('hardware_autotune: dry run does not write and tool is registered', () => {
  const before = at.load();
  const r = at.apply(null, { dryRun: true });
  assert.equal(r.ok, true);
  assert.equal(r.dryRun, true);
  assert.deepEqual(at.load(), before);
  assert.ok(at.tools().some((t) => t.name === 'hardware_autotune'));
});
