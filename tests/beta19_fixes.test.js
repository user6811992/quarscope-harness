const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const rm = (d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {} };

function request(port, method, p, body, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}) }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(d); } catch (e) {}
        resolve({ status: res.statusCode, headers: res.headers, body: d, json });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

function boot(args, env) {
  return new Promise((resolve, reject) => {
    const port = 22000 + Math.floor(Math.random() * 900);
    const child = spawn(process.execPath, [path.join(ROOT, 'src', 'index.js')].concat(args), {
      cwd: ROOT,
      env: Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', QUARSCOPE_AUTO_START_OLLAMA: 'false' }, env || {}),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString(); if (/Web UI at/.test(out)) resolve({ child, port }); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('exit', (code) => reject(new Error('exited ' + code + ': ' + out.slice(0, 400))));
    setTimeout(() => reject(new Error('boot timeout: ' + out.slice(0, 300))), 15000).unref();
  });
}

test('beta19: POST /api/project/init respects the root allowlist', async () => {
  const inside = tmp('qs-init-in-');
  const outside = tmp('qs-init-out-');
  const data = tmp('qs-init-data-');
  fs.writeFileSync(path.join(outside, 'AGENTS.md'), 'KEEP ME');
  const { child, port } = await boot(['--web'], { QUARSCOPE_DATA_DIR: data, QUARSCOPE_PROJECT_ROOT_ALLOWLIST: inside });
  try {
    const bad = await request(port, 'POST', '/api/project/init', { root: outside, force: true });
    assert.strictEqual(bad.status, 403, bad.body);
    assert.strictEqual(fs.readFileSync(path.join(outside, 'AGENTS.md'), 'utf8'), 'KEEP ME');
    assert.strictEqual(fs.existsSync(path.join(outside, 'PATH_RULES.md')), false);
    const ok = await request(port, 'POST', '/api/project/init', { root: inside, force: true });
    assert.strictEqual(ok.status, 200, ok.body);
    assert.strictEqual(fs.existsSync(path.join(inside, 'AGENTS.md')), true);
  } finally { try { child.kill(); } catch (e) {} rm(inside); rm(outside); rm(data); }
});

test('beta19: MCP missing/invalid tool arguments return a tool error, not JSON-RPC -32603', async () => {
  const mcp = require('../src/mcp_server');
  const dir = tmp('qs-mcp-args-');
  const prev = process.env.QUARSCOPE_PROJECT_ROOT;
  const prevDestructive = process.env.QUARSCOPE_MCP_ALLOW_DESTRUCTIVE;
  process.env.QUARSCOPE_PROJECT_ROOT = dir;
  // This test covers argument validation, so opt past the MCP destructive-tool
  // default gate (see review_fixes.test.js for that gate itself).
  process.env.QUARSCOPE_MCP_ALLOW_DESTRUCTIVE = 'true';
  try {
    for (const tool of ['read_file', 'write_file', 'delete_file']) {
      const r = await mcp.callTool(tool, {});
      assert.strictEqual(r.isError, true, tool + ' {} should be a tool error');
      assert.match(r.content[0].text, /path is required/i);
    }
    for (const badPath of [123, ' ']) {
      const r = await mcp.callTool('read_file', { path: badPath });
      assert.strictEqual(r.isError, true);
      assert.match(r.content[0].text, /path is required/i);
    }
  } finally {
    if (prev === undefined) delete process.env.QUARSCOPE_PROJECT_ROOT; else process.env.QUARSCOPE_PROJECT_ROOT = prev;
    if (prevDestructive === undefined) delete process.env.QUARSCOPE_MCP_ALLOW_DESTRUCTIVE; else process.env.QUARSCOPE_MCP_ALLOW_DESTRUCTIVE = prevDestructive;
    rm(dir);
  }
});

test('beta19: CORS/Host guard rejects Origin: null and DNS-rebinding Host headers', async () => {
  const data = tmp('qs-cors-data-');
  const { child, port } = await boot(['--web'], { QUARSCOPE_DATA_DIR: data });
  try {
    const nullOrigin = await request(port, 'GET', '/api/projects', undefined, { Origin: 'null' });
    assert.strictEqual(nullOrigin.status, 403, nullOrigin.body);
    assert.strictEqual(nullOrigin.headers['access-control-allow-origin'], undefined);
    const nullPreflight = await request(port, 'OPTIONS', '/api/chat', undefined, { Origin: 'null', 'Access-Control-Request-Method': 'POST' });
    assert.strictEqual(nullPreflight.status, 403);
    const rebind = await request(port, 'GET', '/api/config', undefined, { Host: 'evil.example:' + port, Origin: 'http://evil.example:' + port });
    assert.strictEqual(rebind.status, 403, rebind.body);
    const rebindNoOrigin = await request(port, 'GET', '/api/config', undefined, { Host: 'evil.example:' + port });
    assert.strictEqual(rebindNoOrigin.status, 403, rebindNoOrigin.body);
    const goodOrigin = 'http://127.0.0.1:' + port;
    const good = await request(port, 'GET', '/api/projects', undefined, { Origin: goodOrigin });
    assert.strictEqual(good.status, 200, good.body);
    assert.strictEqual(good.headers['access-control-allow-origin'], goodOrigin);
    const goodLocal = await request(port, 'GET', '/api/projects', undefined, { Host: 'localhost:' + port, Origin: 'http://localhost:' + port });
    assert.strictEqual(goodLocal.status, 200, goodLocal.body);
  } finally { try { child.kill(); } catch (e) {} rm(data); }
});

test('beta19: SSRF guard blocks IPv4-mapped IPv6 and other private literals', async () => {
  const ssrf = require('../src/ssrf_guard');
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.5', '169.254.1.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:a9fe:1', 'fd00::1', 'fe80::1', '2002:7f00:1::']) {
    assert.strictEqual(ssrf.isPrivateIp(ip), true, ip + ' should be private');
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '::ffff:8.8.8.8', '2606:4700:4700::1111']) {
    assert.strictEqual(ssrf.isPrivateIp(ip), false, ip + ' should be public');
  }
  const data = tmp('qs-ssrf-data-');
  const { child, port } = await boot(['--web'], { QUARSCOPE_DATA_DIR: data });
  const catalog = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify([{ name: 'loop-test', description: 'x' }]));
  });
  await new Promise((r) => catalog.listen(0, '127.0.0.1', r));
  const sport = catalog.address().port;
  try {
    for (const url of ['http://127.0.0.1:' + sport + '/catalog.json', 'http://[::1]:' + sport + '/catalog.json', 'http://[::ffff:127.0.0.1]:' + sport + '/catalog.json', 'http://[::ffff:7f00:1]:' + sport + '/catalog.json']) {
      const r = await request(port, 'POST', '/api/skills-catalog/fetch', { url });
      assert.strictEqual(r.status, 403, url + ' -> ' + r.status + ' ' + r.body);
    }
    const cat = await request(port, 'GET', '/api/skills-catalog');
    assert.strictEqual(cat.json.skills.length, 0);
  } finally {
    try { child.kill(); } catch (e) {}
    await new Promise((r) => catalog.close(r));
    rm(data);
  }
});

test('beta19: /api/fs/list is restricted to allowed roots for scoped PATs', async () => {
  const inside = tmp('qs-fs-in-');
  const outside = tmp('qs-fs-out-');
  const data = tmp('qs-fs-data-');
  fs.mkdirSync(path.join(inside, 'child'));
  fs.mkdirSync(path.join(outside, 'secret'));
  const master = 'master-' + crypto.randomBytes(8).toString('hex');
  const { child, port } = await boot(['--web'], { QUARSCOPE_DATA_DIR: data, QUARSCOPE_PROJECT_ROOT_ALLOWLIST: inside, QUARSCOPE_TOKEN: master });
  try {
    const mintCode = "const path=require('path'); const db=require('./src/storage/db'); db.open(path.join(process.env.QUARSCOPE_DATA_DIR,'harness.db')); const a=require('./src/access_tokens'); console.log(JSON.stringify(a.mint('t',['read'])));";
    const mint = spawnSync(process.execPath, ['-e', mintCode], {
      cwd: ROOT, env: Object.assign({}, process.env, { QUARSCOPE_DATA_DIR: data }), encoding: 'utf8',
    });
    assert.strictEqual(mint.status, 0, mint.stderr);
    const pat = JSON.parse(mint.stdout.trim().split('\n').pop()).token;
    const patAuth = { Authorization: 'Bearer ' + pat };
    const masterAuth = { Authorization: 'Bearer ' + master };
    const outsideList = await request(port, 'GET', '/api/fs/list?dir=' + encodeURIComponent(outside), undefined, patAuth);
    assert.strictEqual(outsideList.status, 403, outsideList.body);
    const roots = await request(port, 'GET', '/api/fs/list', undefined, patAuth);
    assert.strictEqual(roots.status, 200, roots.body);
    assert.deepStrictEqual(roots.json.dirs.map((d) => path.resolve(d.path)), [path.resolve(inside)]);
    const insideList = await request(port, 'GET', '/api/fs/list?dir=' + encodeURIComponent(inside), undefined, patAuth);
    assert.strictEqual(insideList.status, 200, insideList.body);
    assert.strictEqual(insideList.json.parent, '');
    assert.deepStrictEqual(insideList.json.dirs.map((d) => d.name), ['child']);
    const masterOutside = await request(port, 'GET', '/api/fs/list?dir=' + encodeURIComponent(outside), undefined, masterAuth);
    assert.strictEqual(masterOutside.status, 200, masterOutside.body);
    assert.deepStrictEqual(masterOutside.json.dirs.map((d) => d.name), ['secret']);
  } finally { try { child.kill(); } catch (e) {} rm(inside); rm(outside); rm(data); }
});
