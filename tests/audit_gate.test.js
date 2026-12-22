const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const gate = require('../src/audit_gate');
const coding = require('../src/tools/coding');

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const cleanup = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} };

function projectWithLock() {
  const dir = tmp('qs-audit-gate-');
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"demo","version":"1.0.0"}');
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{"lockfileVersion":3,"packages":{}}');
  return dir;
}

const highFinding = {
  ok: true,
  ecosystem: 'npm',
  total: 1,
  counts: { high: 1 },
  vulnerabilities: [{
    name: 'lodash',
    package: 'lodash',
    version: '4.17.20',
    severity: 'high',
    id: 'GHSA-test',
    url: 'https://example.test/advisory',
  }],
};

test('audit gate is disabled by default and skips unsupported projects', async () => {
  const dir = tmp('qs-audit-gate-off-');
  let calls = 0;
  const fake = async () => { calls++; return highFinding; };
  try {
    const off = await gate.checkProject(dir, { enforce: false, auditProject: fake });
    assert.equal(off.enabled, false);
    assert.equal(off.ok, true);
    assert.equal(calls, 0);

    const plain = tmp('qs-audit-gate-plain-');
    try {
      fs.writeFileSync(path.join(plain, 'README.md'), 'no lockfile\n');
      const skipped = await gate.checkProject(plain, { enforce: true, auditProject: fake });
      assert.equal(skipped.enabled, true);
      assert.equal(skipped.ok, true);
      assert.equal(skipped.skipped, true);
      assert.equal(calls, 0);
    } finally {
      cleanup(plain);
    }
  } finally {
    cleanup(dir);
  }
});

test('audit gate blocks high findings and allows low findings at a high threshold', async () => {
  const dir = projectWithLock();
  try {
    let calls = 0;
    const blocked = await gate.checkProject(dir, {
      enforce: true,
      failOn: 'high',
      auditProject: async () => { calls++; return highFinding; },
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.blocking.length, 1);
    assert.equal(blocked.blocking[0].package, 'lodash');
    assert.equal(calls, 1);

    const low = Object.assign({}, highFinding, {
      total: 1,
      counts: { low: 1 },
      vulnerabilities: [Object.assign({}, highFinding.vulnerabilities[0], { severity: 'low' })],
    });
    const allowed = await gate.checkProject(dir, {
      enforce: true,
      failOn: 'high',
      auditProject: async () => low,
    });
    assert.equal(allowed.ok, true);
    assert.equal(allowed.blocking.length, 0);
  } finally {
    cleanup(dir);
  }
});

test('audit gate treats unknown severity as blocking only for any', async () => {
  const dir = projectWithLock();
  const unknown = Object.assign({}, highFinding, {
    total: 1,
    counts: { unknown: 1 },
    vulnerabilities: [Object.assign({}, highFinding.vulnerabilities[0], { severity: 'unknown' })],
  });
  try {
    const highThreshold = await gate.checkProject(dir, {
      enforce: true,
      failOn: 'high',
      auditProject: async () => unknown,
    });
    assert.equal(highThreshold.ok, true);

    const anyThreshold = await gate.checkProject(dir, {
      enforce: true,
      failOn: 'any',
      auditProject: async () => unknown,
    });
    assert.equal(anyThreshold.ok, false);
    assert.equal(anyThreshold.blocking.length, 1);
  } finally {
    cleanup(dir);
  }
});

test('audit gate denies a missing project root instead of skipping', async () => {
  const r = await gate.checkProject(path.join(os.tmpdir(), 'qs-does-not-exist-' + Date.now()), {
    enforce: true,
    auditProject: async () => highFinding,
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /does not exist/);
});

test('audit gate denies audit failures and invalid thresholds', async () => {
  const dir = projectWithLock();
  try {
    const failed = await gate.checkProject(dir, {
      enforce: true,
      auditProject: async () => ({ ok: false, error: 'OSV unavailable' }),
    });
    assert.equal(failed.ok, false);
    assert.match(failed.error, /OSV unavailable/);

    const invalid = await gate.checkProject(dir, {
      enforce: true,
      failOn: 'urgent',
      auditProject: async () => highFinding,
    });
    assert.equal(invalid.ok, false);
    assert.match(invalid.error, /invalid/i);
  } finally {
    cleanup(dir);
  }
});

test('execCodingTool blocks run_command and run_python before execution when the gate blocks', async () => {
  const dir = projectWithLock();
  const oldSandbox = process.env.QUARSCOPE_SANDBOX;
  process.env.QUARSCOPE_SANDBOX = 'off';
  try {
    const fake = async () => highFinding;
    const marker = path.join(dir, 'audit-ran.txt');
    const markerPy = path.join(dir, 'audit-ran-py.txt');

    const cmd = await coding.execCodingTool(
      'run_command',
      { command: 'echo SHOULD_NOT_RUN > ' + marker },
      dir,
      { auditEnforce: true, auditProject: fake, allowShell: true }
    );
    assert.equal(cmd.ok, false);
    assert.match(cmd.output, /BLOCKED \(audit\)/);
    assert.equal(fs.existsSync(marker), false);

    const py = await coding.execCodingTool(
      'run_python',
      { code: 'open("' + markerPy + '", "w").write("x")' },
      dir,
      { auditEnforce: true, auditProject: fake }
    );
    assert.equal(py.ok, false);
    assert.match(py.output, /BLOCKED \(audit\)/);
    assert.equal(fs.existsSync(markerPy), false);
  } finally {
    if (oldSandbox === undefined) delete process.env.QUARSCOPE_SANDBOX;
    else process.env.QUARSCOPE_SANDBOX = oldSandbox;
    cleanup(dir);
  }
});

test('execCodingTool allows execution when the audit gate is explicitly off', async () => {
  const dir = projectWithLock();
  const oldSandbox = process.env.QUARSCOPE_SANDBOX;
  process.env.QUARSCOPE_SANDBOX = 'off';
  try {
    const r = await coding.execCodingTool(
      'run_command',
      { command: 'echo AUDIT_GATE_OFF_OK' },
      dir,
      { auditEnforce: false, allowShell: true }
    );
    assert.equal(r.ok, true, r.output);
    assert.match(r.output, /AUDIT_GATE_OFF_OK/);
  } finally {
    if (oldSandbox === undefined) delete process.env.QUARSCOPE_SANDBOX;
    else process.env.QUARSCOPE_SANDBOX = oldSandbox;
    cleanup(dir);
  }
});