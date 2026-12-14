const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');

test('packaging/windows/quarscope-harness.cmd parses and launches node', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-cmd-'));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-cmd-data-'));
  try {
    fs.copyFileSync(path.join(root, 'packaging', 'windows', 'quarscope-harness.cmd'), path.join(dir, 'quarscope-harness.cmd'));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'index.js'), "console.log('cmd-ok')");
    fs.writeFileSync(path.join(dir, '.deps-ok'), 'ok');
    const r = spawnSync('cmd', ['/c', 'quarscope-harness.cmd', '--version'], {
      cwd: dir,
      env: Object.assign({}, process.env, { QUARSCOPE_DATA_DIR: data }),
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /cmd-ok/);
    assert.doesNotMatch(r.stderr, /unexpected at this time/);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    try { fs.rmSync(data, { recursive: true, force: true }); } catch (e) {}
  }
});
