// tests/deep_dive_fixes.test.js
// Regression tests for the deep-dive findings (#29-#33, S1-S10).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const enc = new TextEncoder();
function sseResponse(chunks) {
  let i = 0;
  return {
    ok: true,
    body: { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true }) }) },
  };
}
async function withFetch(stub, fn) {
  const orig = global.fetch;
  global.fetch = stub;
  try { return await fn(); } finally { global.fetch = orig; }
}
async function withBackendState(patch, fn) {
  const backends = require('../src/backends');
  const saved = Object.assign({}, backends.state, { routerUrls: (backends.state.routerUrls || []).slice() });
  Object.assign(backends.state, patch);
  try { return await fn(backends); } finally {
    for (const k of Object.keys(backends.state)) delete backends.state[k];
    Object.assign(backends.state, saved);
  }
}

test('#29: stdio MCP client rejects JSON-RPC error responses instead of resolving undefined', async () => {
  const { McpClient } = require('../src/integrations/mcp');
  const c = new McpClient({ name: 'probe' });
  const p = new Promise((resolve, reject) => c.pending.set(1, { resolve, reject }));
  c._onData(Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'boom' } }) + '\n'));
  await assert.rejects(p, /boom/);
});

test('#29/S1: HTTP MCP client times out against a server that never responds', async () => {
  const http = require('http');
  const srv = http.createServer(() => {});
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const { McpHttpClient } = require('../src/integrations/mcp');
    const c = new McpHttpClient({ name: 'probe', url: 'http://127.0.0.1:' + srv.address().port, timeoutMs: 200 });
    await assert.rejects(() => c._request('initialize', {}), /timeout|abort/i);
  } finally { srv.close(); }
});

test('#30: round-robin router uses the picked URL for the current request', async () => {
  const calls = [];
  await withBackendState({ type: 'router', url: 'http://a', routerUrls: ['http://a', 'http://b'], routerStrategy: 'round-robin', routerIndex: 0 }, async (backends) => {
    await withFetch(async (url) => { calls.push(String(url)); return sseResponse([]); }, async () => {
      await backends.backendChat({ model: 'm', messages: [{ role: 'user', content: 'x' }] });
      await backends.backendChat({ model: 'm', messages: [{ role: 'user', content: 'x' }] });
    });
  });
  assert.deepEqual(calls.map((u) => new URL(u).host), ['a', 'b']);
});

test('#31: reasoning_content deltas are captured as thinking', async () => {
  const backends = require('../src/backends');
  const r = await withBackendState({ type: 'llamacpp', url: 'http://local', routerUrls: [] }, () => withFetch(
    async () => sseResponse([
      'data: {"choices":[{"delta":{"reasoning_content":"think-1"}}]}\n\n',
      'data: {"choices":[{"delta":{"reasoning_content":" think-2"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"hello"}}]}\n\n',
      'data: [DONE]\n\n',
    ]),
    () => backends.backendChat({ model: 'm', messages: [] })
  ));
  assert.equal(r.data.message.thinking, 'think-1 think-2');
  assert.equal(r.data.message.content, 'hello');
});

test('#32a: 4xx backend responses are not retried', async () => {
  const backends = require('../src/backends');
  let hits = 0;
  await withBackendState({ type: 'llamacpp', url: 'http://local', routerUrls: [] }, () => withFetch(
    async () => { hits++; return { ok: false, status: 400, text: async () => 'bad request' }; },
    async () => { await assert.rejects(() => backends.backendChat({ model: 'm', messages: [] }), /Chat failed: 400/); }
  ));
  assert.equal(hits, 1);
});

test('#32b: streamed tool calls without index are not fused', async () => {
  const backends = require('../src/backends');
  const r = await withBackendState({ type: 'llamacpp', url: 'http://local', routerUrls: [] }, () => withFetch(
    async () => sseResponse([
      'data: {"choices":[{"delta":{"tool_calls":[{"function":{"name":"alpha","arguments":"{\\"x\\":1}"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"function":{"name":"beta","arguments":"{\\"y\\":2}"}}]}}]}\n\n',
    ]),
    () => backends.backendChat({ model: 'm', messages: [] })
  ));
  const tcs = r.data.message.tool_calls;
  assert.equal(tcs.length, 2);
  assert.equal(tcs[0].function.name, 'alpha');
  assert.equal(tcs[1].function.name, 'beta');
});

test('#33: --format flags are not dangerous commands, real format commands are', () => {
  const { isDangerousCmd } = require('../src/core/security');
  assert.equal(isDangerousCmd('git log --format=%h'), false);
  assert.equal(isDangerousCmd('git log --pretty=format:%s'), false);
  assert.equal(isDangerousCmd('format C: /q'), true);
  const cp = require('../src/command_policy');
  assert.equal(cp.classifyCommand('git log --format=%h'), 'readonly');
});

test('S3: GGUF preflight rejects an implausible string length before allocating', () => {
  const p = path.join(os.tmpdir(), 'qs-gguf-' + Date.now() + '.gguf');
  const buf = Buffer.alloc(64);
  buf.write('GGUF', 0, 'ascii');
  buf.writeUInt32LE(3, 4);
  buf.writeBigUInt64LE(0n, 8);
  buf.writeBigUInt64LE(1n, 16);
  buf.writeBigUInt64LE(17n * 1024n * 1024n, 24);
  try {
    fs.writeFileSync(p, buf);
    fs.truncateSync(p, 32 * 1024 * 1024);
    const parsed = require('../src/gguf_preflight').parseHeader(p, fs.statSync(p).size);
    assert.match(String(parsed.truncated), /implausible GGUF string length/);
  } finally { try { fs.rmSync(p); } catch (e) {} }
});

test('S5: personal access tokens expire', () => {
  const db = require('../src/storage/db');
  const dbPath = path.join(os.tmpdir(), 'qs-pat-' + Date.now() + '.sqlite');
  db.open(dbPath);
  try {
    const at = require('../src/access_tokens');
    const expired = at.mint('expired', ['read'], { expires: new Date(Date.now() - 1000).toISOString() });
    const v = at.verify(expired.token);
    assert.equal(v.ok, false);
    assert.equal(v.expired, true);
    const live = at.mint('live', ['read']);
    assert.equal(at.verify(live.token).ok, true);
    assert.ok(live.expires);
  } finally {
    db.close();
    try { fs.rmSync(dbPath, { force: true }); } catch (e) {}
  }
});

test('S6: search_files rejects nested-quantifier regexes', async () => {
  const coding = require('../src/tools/coding');
  const r = await coding.execCodingTool('search_files', { pattern: '(a+)+', path: '.' }, ROOT, {});
  assert.equal(r.ok, false);
  assert.match(r.output, /nested quantifiers/);
});
