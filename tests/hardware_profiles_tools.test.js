const { test } = require('node:test');
const assert = require('node:assert');
const hp = require('../src/hardware_profiles');

test('hardware_profile: export and import tools are registered', () => {
  const names = hp.tools().map((t) => t.name);
  assert.ok(names.includes('hardware_profile_export'));
  assert.ok(names.includes('hardware_profile_import'));
});

