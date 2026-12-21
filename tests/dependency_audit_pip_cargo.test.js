const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const audit = require('../src/dependency_audit');

test('parseRequirements handles pins, extras, comments, markers, and ranges', () => {
  const { pinned, skipped } = audit.parseRequirements(`
    # comment
    django[argon2]==4.2.1
    requests==2.31.0  # inline comment
    foo>=1.0
    -r other-constraints.txt
    bar === 1.2.3 ; python_version > "3.8"
  `);
  assert.deepEqual(pinned.map((p) => [p.name, p.version]), [
    ['django', '4.2.1'],
    ['requests', '2.31.0'],
    ['bar', '1.2.3'],
  ]);
  assert.equal(skipped.length, 2);
  assert.match(skipped[0].reason, /range\/unpinned/);
  assert.match(skipped[1].reason, /pip option/);
});

test('parseCargoLock extracts package name/version blocks', () => {
  const text = `
    version = 3

    [[package]]
    name = "serde"
    version = "1.0.219"

    [[package]]
    name = "libc"
    version = "0.2.172"
  `;
  assert.deepEqual(audit.parseCargoLock(text), [
    { name: 'serde', version: '1.0.219' },
    { name: 'libc', version: '0.2.172' },
  ]);
});

test('auditPackages normalizes OSV findings, fixed versions, and severity', async () => {
  const original = global.fetch;
  global.fetch = async (url, opts) => {
    assert.match(url, /api\.osv\.dev/);
    const body = JSON.parse(opts.body);
    assert.equal(body.queries.length, 1);
    return {
      ok: true,
      json: async () => ({
        results: [{
          vulns: [{
            id: 'GHSA-test',
            aliases: ['CVE-2026-0001'],
            summary: 'Test vulnerability',
            database_specific: { severity: 'HIGH' },
            affected: [{
              package: { name: 'demo', ecosystem: 'PyPI' },
              ranges: [{ events: [{ introduced: '0' }, { fixed: '1.2.4' }] }],
            }],
            references: [{ type: 'ADVISORY', url: 'https://example.test/advisory' }],
          }],
        }],
      }),
    };
  };
  try {
    const r = await audit.auditPackages([{ name: 'demo', version: '1.2.3', ecosystem: 'PyPI' }]);
    assert.equal(r.ok, true);
    assert.equal(r.total, 1);
    assert.equal(r.counts.high, 1);
    assert.equal(r.vulnerabilities[0].package, 'demo');
    assert.equal(r.vulnerabilities[0].id, 'GHSA-test');
    assert.deepEqual(r.vulnerabilities[0].aliases, ['CVE-2026-0001']);
    assert.deepEqual(r.vulnerabilities[0].fixed, ['1.2.4']);
    assert.equal(r.vulnerabilities[0].url, 'https://example.test/advisory');
  } finally {
    global.fetch = original;
  }
});

test('parseTomlPackages reads poetry/uv-style package blocks', () => {
  const text = `
    [[package]]
    name = "requests"
    version = "2.31.0"

    [[package]]
    name = "urllib3"
    version = "2.2.1"
  `;
  assert.deepEqual(audit.parseTomlPackages(text), [
    { name: 'requests', version: '2.31.0' },
    { name: 'urllib3', version: '2.2.1' },
  ]);
});

test('parsePyprojectDependencies reads single-line and multi-line arrays', () => {
  const text = `
    [project]
    name = "demo"
    dependencies = [
      "django==4.2.1", # direct pin
      "foo>=1.0",
      "bar===1.2.3",
    ]

    [project.optional-dependencies]
    dev = ["pytest>=8"]
  `;
  const { pinned, skipped } = audit.parsePyprojectDependencies(text);
  assert.deepEqual(pinned.map((p) => [p.name, p.version]), [
    ['django', '4.2.1'],
    ['bar', '1.2.3'],
  ]);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0].raw, /foo>=/);
});

test('auditPackages maps unrecognized severity to unknown', async () => {
  const original = global.fetch;
  global.fetch = async (url, opts) => ({
    ok: true,
    json: async () => ({
      results: [{
        vulns: [{
          id: 'GHSA-unknown',
          summary: 'Unknown severity',
          database_specific: { severity: 'URGENT' },
          affected: [{ package: { name: 'demo', ecosystem: 'PyPI' }, ranges: [{ events: [{ fixed: '2.0.0' }] }] }],
        }],
      }],
    }),
  });
  try {
    const r = await audit.auditPackages([{ name: 'demo', version: '1.0.0', ecosystem: 'PyPI' }]);
    assert.equal(r.counts.unknown, 1);
    assert.equal(r.counts.high, 0);
  } finally {
    global.fetch = original;
  }
});

test('auditProject uses poetry.lock through OSV', async () => {
  const original = global.fetch;
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({
        results: body.queries.map((q) => ({
          vulns: [{
            id: 'GHSA-poetry',
            summary: 'Poetry lock finding',
            database_specific: { severity: 'MODERATE' },
            affected: [{
              package: { name: q.package.name, ecosystem: q.package.ecosystem },
              ranges: [{ events: [{ fixed: '3.3.3' }] }],
            }],
          }],
        })),
      }),
    };
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-audit-poetry-'));
  try {
    fs.writeFileSync(path.join(dir, 'poetry.lock'), `
      [[package]]
      name = "demo"
      version = "1.2.3"
    `);
    const r = await audit.auditProject(dir);
    assert.equal(r.ok, true);
    assert.equal(r.ecosystem, 'PyPI');
    assert.equal(r.total, 1);
    assert.equal(r.vulnerabilities[0].package, 'demo');
    assert.deepEqual(r.vulnerabilities[0].fixed, ['3.3.3']);
    assert.equal(r.sourceFile, 'poetry.lock');
  } finally {
    global.fetch = original;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('auditProject dispatches Cargo.lock and pinned requirements through OSV', async () => {
  const original = global.fetch;
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({
        results: body.queries.map((q) => ({
          vulns: [{
            id: 'GHSA-generic',
            summary: 'Generic OSV finding',
            database_specific: { severity: 'CRITICAL' },
            affected: [{
              package: { name: q.package.name, ecosystem: q.package.ecosystem },
              ranges: [{ events: [{ fixed: '9.9.9' }] }],
            }],
          }],
        })),
      }),
    };
  };

  const cargoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-audit-cargo-'));
  const pipDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-audit-pip-'));
  try {
    fs.writeFileSync(path.join(cargoDir, 'Cargo.lock'), `
      version = 3
      [[package]]
      name = "serde"
      version = "1.0.219"
    `);
    const cargo = await audit.auditProject(cargoDir);
    assert.equal(cargo.ok, true);
    assert.equal(cargo.ecosystem, 'crates.io');
    assert.equal(cargo.total, 1);
    assert.equal(cargo.vulnerabilities[0].package, 'serde');
    assert.deepEqual(cargo.vulnerabilities[0].fixed, ['9.9.9']);

    fs.writeFileSync(path.join(pipDir, 'requirements.txt'), 'demo==1.2.3\nfoo>=1.0\n');
    const pip = await audit.auditProject(pipDir);
    assert.equal(pip.ok, true);
    assert.equal(pip.ecosystem, 'PyPI');
    assert.equal(pip.total, 1);
    assert.equal(pip.vulnerabilities[0].package, 'demo');
    assert.equal(pip.skipped.length, 1);
    assert.equal(pip.sourceFile, 'requirements.txt');
  } finally {
    global.fetch = original;
    fs.rmSync(cargoDir, { recursive: true, force: true });
    fs.rmSync(pipDir, { recursive: true, force: true });
  }
});