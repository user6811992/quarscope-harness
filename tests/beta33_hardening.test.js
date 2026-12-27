// Regression tests for the remaining verified #158 hardening items (beta.33).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function tempDir(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-b33-' + label + '-'));
  process.env.QUARSCOPE_DATA_DIR = path.join(dir, 'data');
  fs.mkdirSync(process.env.QUARSCOPE_DATA_DIR, { recursive: true });
  delete require.cache[require.resolve('../src/core/config')];
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(path.resolve(__dirname, '..', 'src') + path.sep) && !key.includes('index.js')) delete require.cache[key];
  }
  return dir;
}

test('#125 runProcess caps child stdout/stderr output', async () => {
  tempDir('125');
  const { runProcess } = require('../src/core/security');
  const r = await runProcess(process.execPath, ['-e', 'process.stdout.write("A".repeat(2*1024*1024))'], { maxOutputBytes: 4096, timeout: 10000 });
  assert.equal(r.ok, false);
  assert.equal(r.outputTruncated, true);
  assert.ok(r.output.length < 5000, 'output must be bounded');
  const small = await runProcess(process.execPath, ['-e', 'process.stdout.write("ok")'], { maxOutputBytes: 4096 });
  assert.equal(small.ok, true);
  assert.equal(small.stdout, 'ok');
});

test('#127 orchestrator.run does not hardcode autoApprove and respects readOnly', async () => {
  const dir = tempDir('127');
  const agent = require('../src/agent/run');
  const orch = require('../src/orchestrator');
  const seen = [];
  const orig = agent.runAgent;
  agent.runAgent = async (opts) => { seen.push(opts); return { final: { final: 'done' } }; };
  try {
    await orch.run([{ id: 'a', prompt: 'hello' }], { projectRoot: dir });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].autoApprove, false);
    assert.equal(seen[0].readOnly, true);
  } finally { agent.runAgent = orig; }
});

test('#73 rollback rejects tampered snapshot paths outside the recorded root', () => {
  const dir = tempDir('73');
  const rb = require('../src/rollback');
  const legit = path.join(dir, 'sample.txt');
  fs.writeFileSync(legit, 'original');
  const id = rb.snapshotFile('sample.txt', dir);
  // Tamper with the snapshot to point at an arbitrary path outside rootDir.
  const outside = path.join(os.tmpdir(), 'qs-b33-outside-' + Date.now() + '.txt');
  fs.writeFileSync(outside, 'DO NOT TOUCH');
  const file = path.join(process.env.QUARSCOPE_DATA_DIR, 'rollback', id + '.json');
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  rec.path = outside;
  rec.content = Buffer.from('HACKED').toString('base64');
  fs.writeFileSync(file, JSON.stringify(rec));
  assert.equal(rb.get(id), null);
  assert.equal(rb.restore(id).ok, false);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'DO NOT TOUCH');
  // A legitimate snapshot still restores normally.
  const id2 = rb.snapshotFile('sample.txt', dir);
  fs.writeFileSync(legit, 'changed');
  assert.equal(rb.restore(id2).ok, true);
  assert.equal(fs.readFileSync(legit, 'utf8'), 'original');
});

test('#126 pipeline_job preserves stopped status', () => {
  tempDir('126-pj');
  const pj = require('../src/pipeline_job');
  const state = pj.start({ task: 'stop test' });
  assert.equal(state.status, 'running');
  pj.stop();
  assert.equal(state.status, 'stopped');
});

test('#126 mcp_presets rejects dangerous project roots', () => {
  tempDir('126-mp');
  const mp = require('../src/mcp_presets');
  assert.throws(() => mp.buildPresets(['fs'], '/tmp/evil & touch /tmp/pwned'), /invalid project root/);
  const ok = mp.buildPresets(['fs'], '/tmp/safe-project');
  assert.ok(ok.length > 0);
});

test('#106 re_analyzers.resolveBinary applies safeDirs on POSIX too', () => {
  const dir = tempDir('106');
  const ra = require('../src/re_analyzers');
  const fakeBin = path.join(dir, 'yara');
  fs.writeFileSync(fakeBin, '#!/bin/sh\n');
  const adapter = { candidates: ['yara'], binEnv: 'NO_SUCH_ENV' };
  const deps = { spawnSync: () => ({ status: 0, stdout: fakeBin + '\n' }) };
  assert.equal(ra.resolveBinary(adapter, { safeDirs: ['/usr/bin'] }, deps), null);
  assert.equal(ra.resolveBinary(adapter, { safeDirs: [dir] }, deps), fakeBin);
});

test('#143 session cache maps are bounded', () => {
  const idx = fs.readFileSync(path.resolve(__dirname, '..', 'src/index.js'), 'utf8');
  assert.match(idx, /MAX_SESSION_CACHE/);
  assert.match(idx, /function cacheSet\(/);
  assert.match(idx, /cacheSet\(sessions, sid, msgs, sessionUpdated\)/);
});

test('#65 subagent handoff propagates charter/readOnly/offline', () => {
  const idx = fs.readFileSync(path.resolve(__dirname, '..', 'src/agent/run.js'), 'utf8');
  const start = idx.indexOf('const subRes = await runAgent({');
  const block = start >= 0 ? idx.slice(start, start + 1100) : '';
  for (const key of ['readOnly', 'charter', 'offline', 'allowDestructive']) {
    assert.ok(block.includes(key), 'subagent handoff must include ' + key);
  }
});
