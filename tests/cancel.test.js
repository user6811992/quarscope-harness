const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

test('chat stop endpoint aborts the in-flight run', () => {
  const src = read('src/index.js');
  assert.match(src, /\/api\/chat\/stop/);
  assert.match(src, /inflight\.get\(sid\)/);
  assert.match(src, /ac\.abort\(\)/);
});

test('streaming chat passes an abort signal into the agent', () => {
  const src = read('src/index.js');
  assert.match(src, /const ac = new AbortController\(\)/);
  assert.match(src, /signal: ac\.signal/);
  // An aborted run still persists the partial reply.
  assert.match(src, /\(stopped by user\)/);
});

test('the UI swaps Send for Stop while a run is active', () => {
  const app = read('public/app.js');
  assert.match(app, /async function stop\(\)/);
  assert.match(app, /\/api\/chat\/stop/);
  assert.match(app, /btn-stop/);
  assert.match(app, /loading\s*\n?\s*\? html`<button class="btn-stop"/);
});

test('an MCP process that exited is reported instead of hanging', async () => {
  const { McpClient } = require('../src/integrations/mcp');
  const c = new McpClient({ name: 'rea' });
  await assert.rejects(() => c._request('tools/call', {}), /not running/);
});

test('an aborted run rethrows instead of becoming an error reply', () => {
  const src = read('src/agent/run.js');
  assert.match(src, /if \(signal && signal\.aborted\) throw e/);
  assert.match(src, /err\.name = 'AbortError'/);
});

test('abort is not counted as a backend failure', () => {
  const src = read('src/backends/index.js');
  assert.match(src, /const isAbort =/);
  assert.match(src, /if \(isAbort\(e\)\) throw e/);
});
