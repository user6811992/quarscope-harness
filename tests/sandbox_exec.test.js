const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const sandboxExec = require('../src/sandbox_exec');
const coding = require('../src/tools/coding');
const profiles = require('../src/agents/profiles');

const dockerReady = (() => {
  try {
    execSync('docker --version', { stdio: 'ignore', timeout: 5000 });
    execSync('docker image inspect ' + sandboxExec.DEFAULT_IMAGE, { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch (e) {
    return false;
  }
})();

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const cleanup = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} };

test('sandbox mode resolution respects off/restricted/container/auto', () => {
  const old = process.env.QUARSCOPE_SANDBOX;
  try {
    process.env.QUARSCOPE_SANDBOX = 'off';
    assert.equal(sandboxExec.resolveMode({ sandbox: true }), 'off');
    process.env.QUARSCOPE_SANDBOX = 'restricted';
    assert.equal(sandboxExec.resolveMode({ sandbox: true }), 'restricted');
    process.env.QUARSCOPE_SANDBOX = 'container';
    assert.equal(sandboxExec.resolveMode({ sandbox: false }), 'container');
    process.env.QUARSCOPE_SANDBOX = 'auto';
    assert.equal(sandboxExec.resolveMode({ sandbox: false }), dockerReady ? 'container' : 'none');
  } finally {
    if (old === undefined) delete process.env.QUARSCOPE_SANDBOX;
    else process.env.QUARSCOPE_SANDBOX = old;
  }
});

test('auto returns none when the effective sandbox image is missing', () => {
  const oldImage = process.env.QUARSCOPE_SANDBOX_IMAGE;
  const oldMode = process.env.QUARSCOPE_SANDBOX;
  try {
    process.env.QUARSCOPE_SANDBOX = 'auto';
    process.env.QUARSCOPE_SANDBOX_IMAGE = 'qs-definitely-missing-image:latest';
    assert.equal(sandboxExec.resolveMode({ sandbox: false }), 'none');
  } finally {
    if (oldImage === undefined) delete process.env.QUARSCOPE_SANDBOX_IMAGE;
    else process.env.QUARSCOPE_SANDBOX_IMAGE = oldImage;
    if (oldMode === undefined) delete process.env.QUARSCOPE_SANDBOX;
    else process.env.QUARSCOPE_SANDBOX = oldMode;
  }
});

test('container sandbox writes project, hides host paths, blocks network and root writes', { skip: !dockerReady }, async () => {
  const dir = tmp('qs-sandbox-exec-');
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'keep');
  try {
    const r1 = await sandboxExec.runCommand('pwd && touch sandbox-probe.txt && node -e "console.log(\'node-ok\', process.platform)"', { projectRoot: dir, timeout: 30000, sandbox: true });
    assert.equal(r1.ok, true, r1.output);
    assert.match(r1.output, /\/workspace/);
    assert.match(r1.output, /node-ok/);
    assert.ok(fs.existsSync(path.join(dir, 'sandbox-probe.txt')), 'project write should be visible on host');

    const r2 = await sandboxExec.runCommand('if [ -e /c/Users ]; then echo HOST_PATH_VISIBLE; else echo HOST_PATH_ABSENT; fi; if touch /root/qs-blocked 2>/dev/null; then echo ROOT_WRITABLE; else echo ROOT_READONLY; fi', { projectRoot: dir, timeout: 30000, sandbox: true });
    assert.equal(r2.ok, true, r2.output);
    assert.match(r2.output, /HOST_PATH_ABSENT/);
    assert.match(r2.output, /ROOT_READONLY/);

    const r3 = await sandboxExec.runCommand('node -e \'require("net").connect(53,"1.1.1.1").on("error",e=>{console.log("NETWORK_BLOCKED",e.code);process.exit(7)})\'', { projectRoot: dir, timeout: 30000, sandbox: true });
    assert.equal(r3.ok, false);
    assert.match(r3.output, /NETWORK_BLOCKED/);
  } finally {
    cleanup(dir);
  }
});

test('missing sandbox image fails closed instead of falling back to host', { skip: !dockerReady }, async () => {
  const oldImage = process.env.QUARSCOPE_SANDBOX_IMAGE;
  const oldMode = process.env.QUARSCOPE_SANDBOX;
  const dir = tmp('qs-sandbox-missing-');
  try {
    process.env.QUARSCOPE_SANDBOX = 'container';
    process.env.QUARSCOPE_SANDBOX_IMAGE = 'qs-definitely-missing-image:latest';
    const r = await sandboxExec.runCommand('touch should-not-run-on-host', { projectRoot: dir, timeout: 30000 });
    assert.equal(r.ok, false);
    assert.ok(!/should-not-run-on-host/.test(r.output || ''));
    assert.equal(fs.existsSync(path.join(dir, 'should-not-run-on-host')), false);
  } finally {
    if (oldImage === undefined) delete process.env.QUARSCOPE_SANDBOX_IMAGE;
    else process.env.QUARSCOPE_SANDBOX_IMAGE = oldImage;
    if (oldMode === undefined) delete process.env.QUARSCOPE_SANDBOX;
    else process.env.QUARSCOPE_SANDBOX = oldMode;
    cleanup(dir);
  }
});

test('default profile uses the sandbox and default image includes git/python', { skip: !dockerReady }, async () => {
  assert.equal(profiles.DEFAULT_PROFILES.default.sandbox, true);
  const dir = tmp('qs-sandbox-default-');
  try {
    const r = await sandboxExec.runCommand('git --version && python3 --version', { projectRoot: dir, sandbox: true });
    assert.equal(r.ok, true, r.output);
    assert.match(r.output, /git version/);
    assert.match(r.output, /Python 3/);
  } finally {
    cleanup(dir);
  }
});

test('WSL adapter maps paths and builds args', () => {
  assert.equal(sandboxExec.toWslPath('C:\\foo\\bar'), '/mnt/c/foo/bar');
  assert.equal(sandboxExec.toWslPath('/tmp/proj'), '/tmp/proj');
  assert.equal(sandboxExec.toWslPath('\\\\server\\share'), null);
  assert.deepEqual(
    sandboxExec.buildWslArgs({ distro: 'Ubuntu', projectRoot: 'C:\\proj' }, ['echo', 'hi']),
    ['-d', 'Ubuntu', '--cd', 'C:/proj', '--', 'echo', 'hi']
  );
});

test('WSL backend runs Linux commands and writes the project', { skip: process.platform !== 'win32' || !sandboxExec.isWslAvailable() }, async () => {
  const old = process.env.QUARSCOPE_SANDBOX;
  delete process.env.QUARSCOPE_SANDBOX;
  const dir = tmp('qs-sandbox-wsl-');
  try {
    const r = await sandboxExec.runCommand('pwd && echo WSL_OK && touch wsl-probe.txt', { projectRoot: dir, timeout: 30000, sandbox: 'wsl' });
    assert.equal(r.ok, true, r.output);
    assert.match(r.output, /WSL_OK/);
    assert.match(r.output, /\/mnt\/c\//);
    assert.ok(fs.existsSync(path.join(dir, 'wsl-probe.txt')), 'WSL project write should be visible on host');

    const py = await sandboxExec.runPython('print("PY_OK")', { projectRoot: dir, timeout: 30000, sandbox: 'wsl' });
    assert.equal(py.ok, true, py.output);
    assert.match(py.output, /PY_OK/);
  } finally {
    if (old === undefined) delete process.env.QUARSCOPE_SANDBOX;
    else process.env.QUARSCOPE_SANDBOX = old;
    cleanup(dir);
  }
});

test('WSL missing distro fails closed instead of falling back to host', { skip: process.platform !== 'win32' || !sandboxExec.isWslAvailable() }, async () => {
  const oldDistro = process.env.QUARSCOPE_WSL_DISTRO;
  const oldMode = process.env.QUARSCOPE_SANDBOX;
  const dir = tmp('qs-sandbox-wsl-missing-');
  try {
    process.env.QUARSCOPE_WSL_DISTRO = 'definitely-not-a-distro';
    delete process.env.QUARSCOPE_SANDBOX;
    const r = await sandboxExec.runCommand('touch should-not-run-on-host', { projectRoot: dir, timeout: 30000, sandbox: 'wsl' });
    assert.equal(r.ok, false);
    assert.match(r.error, /not available/);
    assert.equal(fs.existsSync(path.join(dir, 'should-not-run-on-host')), false);
  } finally {
    if (oldDistro === undefined) delete process.env.QUARSCOPE_WSL_DISTRO;
    else process.env.QUARSCOPE_WSL_DISTRO = oldDistro;
    if (oldMode === undefined) delete process.env.QUARSCOPE_SANDBOX;
    else process.env.QUARSCOPE_SANDBOX = oldMode;
    cleanup(dir);
  }
});

test('execCodingTool routes run_command/run_python through WSL when requested', { skip: process.platform !== 'win32' || !sandboxExec.isWslAvailable() }, async () => {
  const oldMode = process.env.QUARSCOPE_SANDBOX;
  process.env.QUARSCOPE_SANDBOX = 'wsl';
  const dir = tmp('qs-sandbox-tool-wsl-');
  try {
    const r = await coding.execCodingTool('run_command', { command: 'echo WSL_TOOL_OK && touch wsl-tool.txt' }, dir, { sandbox: true });
    assert.equal(r.ok, true, r.output);
    assert.match(r.output, /WSL_TOOL_OK/);
    assert.ok(fs.existsSync(path.join(dir, 'wsl-tool.txt')));

    const py = await coding.execCodingTool('run_python', { code: 'print("PY_TOOL_OK")' }, dir, { sandbox: true });
    assert.equal(py.ok, true, py.output);
    assert.match(py.output, /PY_TOOL_OK/);
  } finally {
    if (oldMode === undefined) delete process.env.QUARSCOPE_SANDBOX;
    else process.env.QUARSCOPE_SANDBOX = oldMode;
    cleanup(dir);
  }
});

test('execCodingTool routes sandboxed run_command/run_python through the container', { skip: !dockerReady }, async () => {
  const oldMode = process.env.QUARSCOPE_SANDBOX;
  const dir = tmp('qs-sandbox-tool-');
  try {
    process.env.QUARSCOPE_SANDBOX = 'container';
    const r = await coding.execCodingTool(
      'run_command',
      { command: 'node -e "require(\'fs\').writeFileSync(\'sandboxed.txt\', \'ok\')"' },
      dir,
      { sandbox: true, allowShell: true },
    );
    assert.equal(r.ok, true, r.output);
    assert.equal(r.sandbox, 'container');
    assert.ok(fs.existsSync(path.join(dir, 'sandboxed.txt')), 'container write should reach the project');

    const py = await coding.execCodingTool('run_python', { code: "open('py-sandbox.txt','w').write('ok')" }, dir, { sandbox: true });
    assert.equal(py.ok, true, py.output);
    assert.equal(py.sandbox, 'container');
    assert.ok(fs.existsSync(path.join(dir, 'py-sandbox.txt')), 'container Python write should reach the project');
  } finally {
    if (oldMode === undefined) delete process.env.QUARSCOPE_SANDBOX;
    else process.env.QUARSCOPE_SANDBOX = oldMode;
    cleanup(dir);
  }
});