const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const audit = require('../src/dependency_audit');

const v2 = require('./fixtures/npm-audit-vulnerable.json');

test('npm audit v2 parser normalizes vulnerabilities and counts', () => {
  const r = audit.parseNpmAuditJson(v2);
  assert.equal(r.ok, true);
  assert.equal(r.ecosystem, 'npm');
  assert.equal(r.total, 2);
  assert.equal(r.counts.critical, 1);
  assert.equal(r.counts.high, 1);
  assert.equal(r.vulnerabilities.find((v) => v.name === 'lodash').severity, 'high');
  assert.equal(r.vulnerabilities.find((v) => v.name === 'lodash').isDirect, true);
  assert.match(r.vulnerabilities.find((v) => v.name === 'lodash').url, /advisories\/1/);
});

test('npm audit v1 advisories parser deduplicates by module', () => {
  const r = audit.parseNpmAuditJson({
    advisories: {
      1: { module: 'lodash', severity: 'high', title: 'Prototype Pollution', vulnerable_versions: '<4.17.12', patched_versions: '4.17.12', url: 'https://npmjs.com/advisories/1' },
      2: { module: 'lodash', severity: 'high', title: 'Another', vulnerable_versions: '<4.17.12', url: 'https://npmjs.com/advisories/2' },
      3: { module: 'minimist', severity: 'critical', title: 'Critical', vulnerable_versions: '*',
      },
    },
  });
  assert.equal(r.ok, true);
  assert.equal(r.total, 2);
  assert.equal(r.counts.critical, 1);
  assert.equal(r.counts.high, 1);
});

test('npm audit parser rejects invalid JSON', () => {
  const r = audit.parseNpmAuditJson('{not json');
  assert.equal(r.ok, false);
  assert.match(r.error, /invalid npm audit JSON/);
});

test('auditProject reports unsupported pip metadata instead of guessing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-audit-unsupported-'));
  try {
    fs.writeFileSync(path.join(dir, 'pyproject.toml'), '[project]\nname = "x"\n');
    const r = await audit.auditProject(dir);
    assert.equal(r.ok, false);
    assert.equal(r.ecosystem, 'pip');
    assert.match(r.error, /no pinned dependencies found in pyproject\.toml/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});