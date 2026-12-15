const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const coding = require('../src/tools/coding');
const mcp = require('../src/mcp_server');

test('beta17: read_file returns ok:false for missing, overlong, and directory paths', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-read-'));
  try {
    fs.mkdirSync(path.join(dir, 'sub'));
    for (const p of ['missing.txt', 'a/'.repeat(2500) + 'x.txt', 'sub']) {
      const r = await coding.execCodingTool('read_file', { path: p }, dir);
      assert.strictEqual(r.ok, false, 'expected ok:false for ' + p.slice(0, 40));
      assert.match(r.output, /^cannot read file: /);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('beta17: MCP read_file returns a tool error instead of JSON-RPC -32603', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-mcp-read-'));
  const prev = process.env.QUARSCOPE_PROJECT_ROOT;
  process.env.QUARSCOPE_PROJECT_ROOT = dir;
  try {
    const r = await mcp.callTool('read_file', { path: 'missing.txt' });
    assert.strictEqual(r.isError, true);
    assert.match(r.content[0].text, /cannot read file/);
  } finally {
    if (prev === undefined) delete process.env.QUARSCOPE_PROJECT_ROOT; else process.env.QUARSCOPE_PROJECT_ROOT = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function request(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    }).on('error', reject);
  });
}

test('beta17: GET /api/file returns 404 for a missing file and stays up', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-api-file-'));
  const port = 21100 + Math.floor(Math.random() * 300);
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'index.js'), '--web'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      PORT: String(port), HOST: '127.0.0.1', QUARSCOPE_AUTO_START_OLLAMA: 'false',
      QUARSCOPE_PROJECT_ROOT: dir, QUARSCOPE_PROJECT_ROOT_ALLOWLIST: dir,
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((resolve, reject) => {
      let out = '';
      child.stdout.on('data', (d) => { out += d.toString(); if (/Web UI at/.test(out)) resolve(); });
      child.stderr.on('data', (d) => { out += d.toString(); });
      child.on('exit', (code) => reject(new Error('exited ' + code + ': ' + out.slice(0, 300))));
      setTimeout(() => reject(new Error('boot timeout: ' + out.slice(0, 300))), 15000).unref();
    });
    const missing = await request(port, '/api/file?path=' + encodeURIComponent(path.join(dir, 'missing.txt')));
    assert.strictEqual(missing.status, 404, missing.body);
    const longPath = path.join(dir, 'a'.repeat(400), 'x.txt');
    const long = await request(port, '/api/file?path=' + encodeURIComponent(longPath));
    assert.ok(long.status === 400 || long.status === 404, 'unexpected status ' + long.status + ' ' + long.body);
    const alive = await request(port, '/api/version');
    assert.strictEqual(alive.status, 200);
  } finally {
    try { child.kill(); } catch (e) {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
