const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

function request(port, method, p, body, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}) }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: d, headers: res.headers }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

function boot(args, env, ms) {
  return new Promise((resolve, reject) => {
    const port = 20700 + Math.floor(Math.random() * 400);
    const child = spawn(process.execPath, [path.join(ROOT, 'src', 'index.js')].concat(args), {
      cwd: ROOT,
      env: Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', QUARSCOPE_AUTO_START_OLLAMA: 'false' }, env || {}),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString(); if (/Web UI at|MCP server at/.test(out)) resolve({ child, port }); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('exit', (code) => reject(new Error('exited ' + code + ': ' + out.slice(0, 400))));
    setTimeout(() => reject(new Error('boot timeout: ' + out.slice(0, 300))), ms || 15000).unref();
  });
}

test('v083: new file through a junction is blocked', async () => {
  // Create allowed dir and outside dir + junction
  const base = path.join(os.tmpdir(), 'v083-' + Date.now());
  const allowed = path.join(base, 'allowed');
  const outside = path.join(base, 'outside');
  fs.mkdirSync(allowed, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  // Create junction (Windows only)
  try { require('child_process').execSync('mklink /J "' + path.join(allowed, 'link') + '" "' + outside + '"', { stdio: 'ignore' }); }
  catch (e) { /* skip on non-Windows */ return; }
  const { child, port } = await boot(['--web'], { QUARSCOPE_PROJECT_ROOT_ALLOWLIST: allowed });
  try {
    const target = path.join(allowed, 'link', 'brand-new.txt');
    const r = await request(port, 'POST', '/api/file', { path: target, content: 'pwned' });
    assert.notEqual(r.status, 200, 'expected non-200, got ' + r.status);
    // outside dir should NOT contain the file
    assert.ok(!fs.existsSync(path.join(outside, 'brand-new.txt')), 'file was created outside');
  } finally {
    try { child.kill(); } catch (e) {}
    try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) {}
  }
});

test('v083: code map honors QUARSCOPE_PROJECT_ROOT', async () => {
  const dir = path.join(os.tmpdir(), 'v083-map-' + Date.now());
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sample.js'), 'function hello() { return 1; }\n');
  const { child, port } = await boot(['--web'], { QUARSCOPE_PROJECT_ROOT: dir, QUARSCOPE_PROJECT_ROOT_ALLOWLIST: '' });
  try {
    const r = await request(port, 'GET', '/api/code-map');
    assert.strictEqual(r.status, 200, r.body);
    const body = JSON.parse(r.body);
    assert.strictEqual(fs.realpathSync(body.root), fs.realpathSync(dir));
  } finally {
    try { child.kill(); } catch (e) {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  }
});

test('v083: files API defaults to the first allowlist root', async () => {
  const base = path.join(os.tmpdir(), 'v083-allow-' + Date.now());
  const allowed = path.join(base, 'allowed');
  const outside = path.join(base, 'outside');
  fs.mkdirSync(allowed, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(allowed, 'hello.txt'), 'hello');
  const { child, port } = await boot(['--web'], { QUARSCOPE_PROJECT_ROOT_ALLOWLIST: allowed, QUARSCOPE_PROJECT_ROOT: '' });
  try {
    const r = await request(port, 'GET', '/api/files');
    assert.strictEqual(r.status, 200, r.body);
    const body = JSON.parse(r.body);
    const canon = (p) => {
      const r = fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p);
      return process.platform === 'win32' ? r.toLowerCase() : r;
    };
    assert.strictEqual(canon(body.dir), canon(allowed));
    assert.ok(body.entries.some((e) => e.name === 'hello.txt'));
    const bad = await request(port, 'GET', '/api/files?dir=' + encodeURIComponent(outside));
    assert.strictEqual(bad.status, 403);
  } finally {
    try { child.kill(); } catch (e) {}
    try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) {}
  }
});

test('v083: assertAllowedPath resolves parent for non-existent targets', () => {
  const src = read('src/index.js');
  assert.match(src, /realpathLoose\(resolved\)/);
});

test('v085: Use button checks r.ok before updating config', () => {
  const app = read('public/app.js');
  assert.match(app, /if \(!r\.ok\) \{/);
  assert.match(app, /setCfg\(\{ \.\.\.cfg, QUARSCOPE_MODEL: selected \}\)/);
});

test('v085: onboarding finish checks r.ok', () => {
  const app = read('public/app.js');
  // Count occurrences of r.ok check in finish context
  assert.ok(/if \(!r\.ok\) \{\s*\n\s*let msg = 'HTTP '/.test(app), 'onboarding r.ok check missing');
});

test('v085: SW cache version is current', () => {
  const sw = read('public/sw.js');
  assert.match(sw, /quarscope-harness-v43/);
});

test('v086: vendor fonts are served with a font MIME type', async () => {
  const { child, port } = await boot(['--web']);
  try {
    const r = await request(port, 'GET', '/vendor/fonts/KaTeX_Main-Regular.woff2');
    assert.strictEqual(r.status, 200);
    assert.match(r.headers['content-type'] || '', /font\/woff2/);
  } finally {
    try { child.kill(); } catch (e) {}
  }
});

test('v087: model pull fails with a clear unsupported message', async () => {
  const { child, port } = await boot(['--web']);
  try {
    const r = await request(port, 'POST', '/api/models/pull', { model: 'org/repo' });
    assert.strictEqual(r.status, 501);
    assert.match(r.body, /not supported/i);
  } finally {
    try { child.kill(); } catch (e) {}
  }
});

test('v087: model search opens HuggingFace and does not promise a pull', () => {
  const app = read('public/app.js');
  assert.match(app, /No model is bundled/);
  assert.match(app, /https:\/\/huggingface\.co\//);
  assert.doesNotMatch(app, /Models can be pulled/);
  assert.doesNotMatch(app, /pullModel/);
  assert.doesNotMatch(app, />Pull</);
});
