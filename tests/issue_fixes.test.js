// tests/issue_fixes.test.js
// Regression tests for the issue #34-#57 fix round.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
if (!process.env.QUARSCOPE_DATA_DIR) process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-issue-fixes-'));
const DATA = require('../src/core/config').DATA_DIR;

test('#34: rollback restore rejects ids outside the generated format', () => {
  const rollback = require('../src/rollback');
  const victim = path.join(os.tmpdir(), 'qs-victim-' + Date.now() + '.json');
  fs.writeFileSync(victim, 'KEEP');
  try {
    fs.mkdirSync(path.join(DATA, 'rollback'), { recursive: true });
    fs.writeFileSync(path.join(DATA, 'victim.json'), JSON.stringify({ kind: 'file', existed: true, path: victim, content: Buffer.from('PWNED').toString('base64') }));
    const r = rollback.restore('../victim');
    assert.equal(r.ok, false);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'KEEP');
  } finally { try { fs.rmSync(victim); } catch (e) {} }
});

test('#44: cron parser rejects a negative step instead of looping forever', () => {
  const st = require('../src/scheduled_tasks');
  assert.throws(() => st.nextRun(st.parseCron('*/-1 * * * *')), /invalid cron step/);
});

test('#47: mutating tools invalidate the tool cache', () => {
  const tc = require('../src/tool_cache');
  assert.ok(tc.MUTATING.has('run_python'));
  assert.ok(tc.MUTATING.has('propose_patch'));
});

test('#48: package guard covers npx/exec and bare installs', () => {
  const pg = require('../src/package_guard');
  assert.equal(pg.checkCommand('npx lodash').decision, 'deny');
  assert.equal(pg.checkCommand('npm exec evil-pkg').decision, 'deny');
  assert.equal(pg.checkCommand('npm install').decision, 'deny');
  assert.equal(pg.checkCommand('npm ci').decision, 'deny');
  assert.equal(pg.checkCommand('npm install lodash@4.17.21').decision, 'allow');
});

test('#48: command policy covers node -p and python -m', () => {
  const cp = require('../src/command_policy');
  assert.equal(cp.classifyCommand('node -p process.env.PATH'), 'destructive');
  assert.equal(cp.classifyCommand('python -m http.server'), 'destructive');
});

test('#50: charter protected paths are normalized before comparison', () => {
  const charter = require('../src/charter');
  const c = { protected_paths: ['secrets'] };
  for (const p of ['secrets/key', './secrets/key', 'secrets\\key', 'sub/../secrets/key']) {
    assert.equal(charter.enforce(c, 'read_file', { path: p }).allowed, false, p);
  }
  assert.equal(charter.enforce(c, 'read_file', { path: 'secrets2/key' }).allowed, true);
});

test('#52: registry package identifiers cannot start with a dash', () => {
  const reg = require('../src/mcp_registry');
  assert.throws(() => reg.buildSpec({ name: 'x', packages: [{ registryType: 'npm', identifier: '--registry=//evil', version: '1.0.0' }] }), /unsafe package identifier|no installable/);
});

test('#51: script parsing is bounded for huge samples', () => {
  const formats = require('../src/re_triage_formats');
  const big = Buffer.alloc(8 * 1024 * 1024 + 1, 0x41);
  const r = formats.parseScript(big, 'Shell');
  assert.equal(r.truncated, true);
  assert.ok(r.lineCount >= 1);
});

async function withFakeBackend(toolCall, fn) {
  const backends = require('../src/backends');
  const orig = backends.backendChat;
  let call = 0;
  backends.backendChat = async () => {
    call++;
    if (call === 1) {
      return { data: { message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: toolCall }] } } };
    }
    return { data: { message: { content: 'done' } } };
  };
  try { return await fn(); } finally { backends.backendChat = orig; }
}

test('#35: non-dry-run propose_patch needs approval even with autoApprove', async () => {
  const { runAgent } = require('../src/agent/run');
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-patch-'));
  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ dependencies: { lodash: '4.17.20' } }, null, 2));
  try {
    const res = await withFakeBackend(
      { name: 'propose_patch', arguments: JSON.stringify({ dependency: 'lodash', fixedVersion: '4.17.21', dryRun: false }) },
      () => runAgent({ model: 'test', messages: [{ role: 'user', content: 'patch it' }], projectRoot: project, autoApprove: true, approvalHandler: async () => false, maxIterations: 2 })
    );
    assert.equal(JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8')).dependencies.lodash, '4.17.20');
    assert.ok((res.toolLog || []).some((t) => /approval denied/.test(String(t.resultPreview || ''))));
  } finally { fs.rmSync(project, { recursive: true, force: true }); }
});

test('#42: clean-room mode blocks delegation', async () => {
  const { runAgent } = require('../src/agent/run');
  const res = await withFakeBackend(
    { name: 'delegate_to_agent', arguments: JSON.stringify({ agent: 'default', task: 'read secret.txt' }) },
    () => runAgent({ model: 'test', messages: [{ role: 'user', content: 'go' }], projectRoot: ROOT, cleanRoom: true, maxIterations: 2 })
  );
  assert.ok((res.toolLog || []).some((t) => /BLOCKED \(clean room\)/.test(String(t.resultPreview || ''))));
});

test('#57: search_files runs in a worker and still returns matches', async () => {
  const coding = require('../src/tools/coding');
  const r = await coding.execCodingTool('search_files', { pattern: 'function restore', path: 'src', limit: 20 }, ROOT, {});
  assert.equal(r.ok, true);
  assert.match(String(r.output), /rollback\.js:\d+:/);
});

test('#51: worker-backed triage matches synchronous triage', async () => {
  const re = require('../src/re_triage');
  const p = path.join(os.tmpdir(), 'qs-triage-worker-' + Date.now() + '.txt');
  fs.writeFileSync(p, 'http://evil.example/gate.php\npowershell -enc AAAA\n');
  try {
    const sync = re.triage(p);
    const worker = await re.triageInWorker(p, { timeoutMs: 30000 });
    assert.equal(worker.ok, true);
    assert.equal(worker.input.hashes.sha256, sync.input.hashes.sha256);
  } finally { try { fs.rmSync(p); } catch (e) {} }
});

test('#55: pinned request helper rejects private literals', async () => {
  await assert.rejects(() => require('../src/ssrf_guard').requestPublic('http://[::1]:9/'), /not allowed/);
});

test('#54: verified file helpers reject a swapped identity', () => {
  const sec = require('../src/core/security');
  const p = path.join(os.tmpdir(), 'qs-verified-' + Date.now() + '.txt');
  try {
    fs.writeFileSync(p, 'one');
    sec.writeFileVerified(p, 'two');
    assert.equal(fs.readFileSync(p, 'utf8'), 'two');
    assert.equal(sec.readFileVerified(p, 'utf8'), 'two');
    const orig = fs.statSync;
    fs.statSync = (t, ...rest) => {
      const st = orig(t, ...rest);
      return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { dev: (st.dev || 0) + 1 });
    };
    try { assert.throws(() => sec.readFileVerified(p, 'utf8'), /changed during path validation/); }
    finally { fs.statSync = orig; }
  } finally { try { fs.rmSync(p); } catch (e) {} }
});

test('#54: handle-verified open rejects a swap between validation and open', () => {
  const sec = require('../src/core/security');
  // Windows has no /proc/self/fd equivalent; openVerifiedInside narrows the
  // race by re-stating the path, but cannot observe a swap when both the path
  // and the opened handle resolve to the same swapped file. Skip the POSIX-only
  // fd-path assertion there rather than pretending the window is closed.
  if (process.platform === 'win32') return;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-race-'));
  const inside = path.join(root, 'inside.txt');
  const outside = path.join(os.tmpdir(), 'qs-outside-' + Date.now() + '.txt');
  fs.writeFileSync(inside, 'inside');
  fs.writeFileSync(outside, 'outside');
  try {
    assert.equal(sec.readFileInside(inside, [root], 'utf8'), 'inside');
    const origOpen = fs.openSync;
    fs.openSync = (t, ...rest) => origOpen(String(t).toLowerCase() === inside.toLowerCase() ? outside : t, ...rest);
    try { assert.throws(() => sec.readFileInside(inside, [root], 'utf8'), /changed|outside|opened/i); }
    finally { fs.openSync = origOpen; }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    try { fs.rmSync(outside); } catch (e) {}
  }
});

test('#54: handle-verified open rejects a symlink that escapes the roots', () => {
  const sec = require('../src/core/security');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-race2-'));
  const outside = path.join(os.tmpdir(), 'qs-outside2-' + Date.now() + '.txt');
  const link = path.join(root, 'link.txt');
  fs.writeFileSync(outside, 'outside');
  try {
    try { fs.symlinkSync(outside, link, 'file'); } catch (e) { return; } // needs privileges on Windows
    assert.throws(() => sec.readFileInside(link, [root], 'utf8'), /outside|changed/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    try { fs.rmSync(outside); } catch (e) {}
  }
});
