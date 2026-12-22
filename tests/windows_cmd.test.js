const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const cmd = process.env.ComSpec || 'cmd';

test('packaging/windows/quarscope-harness.cmd parses and launches node', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-cmd-'));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-cmd-data-'));
  try {
    fs.copyFileSync(path.join(root, 'packaging', 'windows', 'quarscope-harness.cmd'), path.join(dir, 'quarscope-harness.cmd'));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'index.js'), "console.log('cmd-ok')");
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.copyFileSync(path.join(root, 'scripts', 'check-node.js'), path.join(dir, 'scripts', 'check-node.js'));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'qs-cmd-test', version: '1.0.0', private: true,
      scripts: { preinstall: 'node scripts/check-node.js' },
    }));
    const r = spawnSync(cmd, ['/c', path.join(dir, 'quarscope-harness.cmd'), '--version'], {
      cwd: dir,
      env: Object.assign({}, process.env, { QUARSCOPE_DATA_DIR: data, npm_config_cache: path.join(data, 'npm-cache'), npm_config_update_notifier: 'false' }),
      encoding: 'utf8',
      timeout: 60000,
    });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /cmd-ok/);
    assert.doesNotMatch(r.stderr, /Cannot find module|unexpected at this time/);
    assert.strictEqual(fs.existsSync(path.join(dir, '.deps-ok')), true);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    try { fs.rmSync(data, { recursive: true, force: true }); } catch (e) {}
  }
});
