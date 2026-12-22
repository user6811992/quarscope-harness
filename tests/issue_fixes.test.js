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
