// tests/re_analyzers.test.js
// Optional user-installed analyzer contract (no bundled binaries; explicit approval).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-re-analyzers-'));
process.env.QUARSCOPE_DATA_DIR = dataDir;
const analyzers = require('../src/re_analyzers');
const cases = require('../src/re_cases');

const savedEnv = {};
function setEnv(k, v) { if (!(k in savedEnv)) savedEnv[k] = process.env[k]; if (v == null) delete process.env[k]; else process.env[k] = v; }

test('analyzers: availability detection, confirmation gate and safe invocation', () => {
  const fakeBin = path.join(dataDir, 'diec-fake');
  fs.writeFileSync(fakeBin, 'not-executed-in-this-test');
  setEnv('QUARSCOPE_DIE_BIN', fakeBin);
  try {
    const list = analyzers.listAdapters();
    const die = list.find((a) => a.name === 'die');
    assert.equal(die.available, true);
    assert.equal(die.binary, 'diec-fake');
    assert.equal(list.find((a) => a.name === 'yara').requiresRules, true);
    const names = list.map((a) => a.name);
    for (const n of ['yara', 'die', 'capa', 'olevba']) assert.ok(names.includes(n), 'missing adapter ' + n);

    const sample = path.join(dataDir, 'lure.exe');
    fs.writeFileSync(sample, Buffer.from('MZ sample'));
    const token = process.env.QUARSCOPE_TOKEN;
    setEnv('QUARSCOPE_TOKEN', 'should-not-reach-child');
    const calls = [];
    const fakeSpawn = (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      return { status: 0, stdout: JSON.stringify({ path: sample, hint: 'Detect It Easy', note: cmd }), stderr: '' };
    };
    try {
      const denied = analyzers.runAdapter('die', sample, {}, { spawnSync: fakeSpawn });
      assert.equal(denied.ok, false);
      assert.equal(denied.code, 'CONFIRMATION_REQUIRED');
      assert.equal(denied.started, false);
      assert.equal(calls.length, 0);

      const ran = analyzers.runAdapter('die', sample, { confirmed: true, sampleDisplay: 'samples/a1-lure.exe' }, { spawnSync: fakeSpawn });
      assert.equal(ran.ok, true);
      assert.equal(ran.started, true);
      assert.equal(ran.analyzer, 'die');
      assert.equal(ran.exitCode, 0);
      assert.deepEqual(calls[0].args, ['-j', sample]);
      assert.equal(calls[0].opts.shell, false);
      assert.equal('QUARSCOPE_TOKEN' in calls[0].opts.env, false);
      assert.ok(ran.output && ran.output.path === 'samples/a1-lure.exe', JSON.stringify(ran.output));
      assert.equal(JSON.stringify(ran.output).includes(dataDir), false, 'analyzer output must be sanitized');
      assert.equal(ran.disclosure.localBinary, true);
      assert.equal(ran.disclosure.network, 'none');
      assert.equal(ran.disclosure.sampleSent, false);
      assert.equal(JSON.stringify(ran).includes(dataDir), false);
    } finally { setEnv('QUARSCOPE_TOKEN', token); }

    // YARA requires a local rule file; exit code 1 is treated as a valid no-match run.
    const noRules = analyzers.runAdapter('yara', sample, { confirmed: true }, { spawnSync: fakeSpawn });
    assert.equal(noRules.code, 'RULES_REQUIRED');
    const missingRules = analyzers.runAdapter('yara', sample, { confirmed: true, rules: path.join(dataDir, 'missing.yar') }, { spawnSync: fakeSpawn });
    assert.equal(missingRules.code, 'RULES_NOT_FOUND');
    const rules = path.join(dataDir, 'rules.yar');
    fs.writeFileSync(rules, 'rule x { condition: false }');
    setEnv('QUARSCOPE_YARA_BIN', fakeBin);
    try {
      const yaraCalls = [];
      const yaraSpawn = (cmd, args, opts) => { yaraCalls.push(args); return { status: 1, stdout: '', stderr: 'no matches' }; };
      const yr = analyzers.runAdapter('yara', sample, { confirmed: true, rules }, { spawnSync: yaraSpawn });
      assert.equal(yr.ok, true);
      assert.equal(yr.exitCode, 1);
      assert.deepEqual(yaraCalls[0], [rules, sample]);
      assert.equal(yr.rulesName, 'rules.yar');
    } finally { setEnv('QUARSCOPE_YARA_BIN', null); }

    // capa and olevba run with fixed args; non-zero exit is reported as failure.
    setEnv('QUARSCOPE_CAPA_BIN', fakeBin);
    setEnv('QUARSCOPE_OLEVBA_BIN', fakeBin);
    try {
      const capa = analyzers.runAdapter('capa', sample, { confirmed: true }, { spawnSync: () => ({ status: 0, stdout: '{"rules":{}}', stderr: '' }) });
      assert.equal(capa.ok, true);
      assert.deepEqual(capa.output, { rules: {} });
      const ole = analyzers.runAdapter('olevba', sample, { confirmed: true }, { spawnSync: () => ({ status: 2, stdout: 'macro output', stderr: 'warning' }) });
      assert.equal(ole.ok, false);
      assert.match(ole.error, /exited with code 2/);
      assert.equal(ole.started, true);
      const err = analyzers.runAdapter('die', sample, { confirmed: true }, { spawnSync: () => ({ error: new Error('timed out'), status: null, stdout: '', stderr: '' }) });
      assert.equal(err.ok, false);
      assert.match(err.error, /timed out/);
    } finally { setEnv('QUARSCOPE_CAPA_BIN', null); setEnv('QUARSCOPE_OLEVBA_BIN', null); }
  } finally { setEnv('QUARSCOPE_DIE_BIN', null); }
});

test('analyzers: missing binary is rejected without spawning', () => {
  setEnv('QUARSCOPE_DIE_BIN', null);
  const sample = path.join(dataDir, 'sample.bin');
  fs.writeFileSync(sample, 'x');
  let spawned = false;
  const deps = { spawnSync: (cmd) => { spawned = true; return cmd === 'where' || cmd === 'which' ? { status: 1, stdout: '' } : { status: 0, stdout: '' }; } };
  const r = analyzers.runAdapter('die', sample, { confirmed: true }, deps);
  assert.equal(r.ok, false);
  assert.equal(r.started, false);
  assert.equal(r.code, 'ANALYZER_NOT_FOUND');
  assert.equal(analyzers.runAdapter('nope', sample, { confirmed: true }, deps).code, 'UNKNOWN_ANALYZER');
});

test('analyzers: case integration records analysis, invalidates report, sanitizes disclosure and exports', () => {
  const fakeBin = path.join(dataDir, 'diec-fake-2');
  fs.writeFileSync(fakeBin, 'fake');
  setEnv('QUARSCOPE_DIE_BIN', fakeBin);
  const created = cases.createCase({ name: 'Analyzer case' });
  const id = created.case.id;
  const dir = path.join(cases.casesRoot(), id);
  const fixture = path.join(dataDir, 'lure2.exe');
  fs.writeFileSync(fixture, Buffer.from('MZ test analyzer sample http://evil.example/x'));
  try {
    assert.equal(cases.addArtifact(id, fixture).ok, true);
    assert.equal(cases.triageCase(id).ok, true);
    assert.equal(cases.buildReport(id).ok, true);

    const denied = cases.analyzeArtifact(id, 'A1', 'die', {});
    assert.equal(denied.ok, false);
    assert.equal(denied.code, 'CONFIRMATION_REQUIRED');
    const unknown = cases.analyzeArtifact(id, 'A1', 'nope', { confirmed: true });
    assert.equal(unknown.ok, false);

    const sampleAbs = path.join(dir, JSON.parse(fs.readFileSync(path.join(dir, 'case.json'), 'utf8')).artifacts[0].stored);
    const fakeSpawn = (cmd, args) => ({ status: 0, stdout: JSON.stringify({ path: sampleAbs, detected: 'PE64' }), stderr: '' });
    const run = cases.analyzeArtifact(id, 'A1', 'die', { confirmed: true, deps: { spawnSync: fakeSpawn } });
    assert.equal(run.ok, true);
    assert.equal(run.analysis.ok, true);
    assert.equal(run.case.report, null);
    assert.equal(run.case.reportStale, true);
    assert.equal(run.case.artifacts[0].analyses.length, 1);
    assert.equal(JSON.stringify(run.case).includes(dataDir), false, 'analysis output in manifest must be sanitized');

    const rebuilt = cases.buildReport(id);
    assert.equal(rebuilt.ok, true);
    assert.equal(rebuilt.report.disclosure.externalTools.length, 1);
    assert.equal(rebuilt.report.disclosure.externalTools[0].analyzer, 'die');
    assert.equal(rebuilt.report.disclosure.externalTools[0].localBinary, true);
    assert.equal(rebuilt.report.disclosure.externalTools[0].network, 'none');
    assert.ok(rebuilt.report.ledger.some((l) => l.kind === 'analysis'));
    assert.match(rebuilt.markdown, /External analyses \(A1\)/);
    assert.match(rebuilt.markdown, /External tools:\*\* die on A1 \(local binary\)/);
    assert.equal(rebuilt.markdown.includes(dataDir), false);
    assert.equal(cases.verifyCase(id).ok, true);
    const html = cases.exportCase(id, 'html');
    assert.ok(html.body.includes('External analyses'));
    const bundle = cases.exportCase(id, 'json');
    assert.equal(bundle.body.includes(dataDir), false);
    const pdf = cases.exportCase(id, 'pdf');
    assert.ok(pdf.body.toString('latin1').includes('External analyses'));
  } finally {
    setEnv('QUARSCOPE_DIE_BIN', null);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
