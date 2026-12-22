const { test } = require('node:test');
const assert = require('node:assert');
const decompiler = require('../src/decompiler_bridge');
const netchecks = require('../src/network_checks');

test('wave2: decompiler_bridge scores and ranks hypotheses by evidence', () => {
  const h = decompiler.hypothesis('config decryptor', ['x', 'y', 'z']);
  assert.equal(h.ok, true);
  assert.equal(h.status, 'accepted');
  assert.equal(h.confidence, 1);
  const partial = decompiler.hypothesis('maybe', ['one'], { expected: 3 });
  assert.equal(partial.status, 'needs-evidence');
  const loop = decompiler.loop([partial, h]);
  assert.equal(loop.best.description, 'config decryptor');
  assert.deepEqual(decompiler.tools().map((t) => t.name), ['decompile_hypothesis', 'decompile_loop']);
});

test('wave2: network_checks evaluates declarative conditions and respects offline mode', async () => {
  const r = netchecks.check([
    { name: 'status', actual: 200, op: 'eq', expected: 200 },
    { name: 'port', actual: 8080, op: 'gte', expected: 8000 },
    { name: 'body', actual: 'hello world', op: 'contains', expected: 'world' },
  ]);
  assert.equal(r.pass, true);
  const bad = netchecks.check([{ name: 'status', actual: 500, op: 'eq', expected: 200 }]);
  assert.equal(bad.pass, false);
  const prev = process.env.QUARSCOPE_OFFLINE;
  process.env.QUARSCOPE_OFFLINE = 'true';
  try {
    const offline = await netchecks.dispatch('netcheck_probe', { checks: [] });
    assert.equal(offline.ok, false);
    assert.match(offline.error, /offline/i);
  } finally {
    if (prev === undefined) delete process.env.QUARSCOPE_OFFLINE; else process.env.QUARSCOPE_OFFLINE = prev;
  }
});

test('wave2: MCP surface exposes re_triage, tool guardrails, and network checks', async () => {
  const mcp = require('../src/mcp_server');
  const names = mcp.toolsList().map((t) => t.name);
  for (const n of ['re_triage', 'tool_guard_rescue', 'tool_guard_validate', 'tool_guard_workflow', 'netcheck_assert', 'netcheck_probe']) {
    assert.ok(names.includes(n), 'missing MCP tool ' + n);
  }
  const guard = await mcp.callTool('tool_guard_validate', { name: 'x', result: { ok: true, output: 'ok' } });
  assert.equal(guard.isError, undefined);
  assert.equal(JSON.parse(guard.content[0].text).valid, true);
  const net = await mcp.callTool('netcheck_assert', { conditions: [{ name: 'a', actual: 1, op: 'eq', expected: 1 }] });
  assert.equal(JSON.parse(net.content[0].text).pass, true);
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-mcp-triage-'));
  const prevDir = process.env.QUARSCOPE_DATA_DIR;
  const prevRoot = process.env.QUARSCOPE_PROJECT_ROOT;
  process.env.QUARSCOPE_DATA_DIR = tmp;
  // The MCP surface only accepts paths inside the configured project roots.
  process.env.QUARSCOPE_PROJECT_ROOT = tmp;
  try {
    const sample = path.join(tmp, 'sample.txt');
    fs.writeFileSync(sample, 'not a PE');
    delete require.cache[require.resolve('../src/core/config')];
    const tri = await mcp.callTool('re_triage', { path: sample, write: false });
    assert.ok(tri.content[0].text.includes('verdict'));
    assert.equal(tri.isError, false);
  } finally {
    if (prevDir === undefined) delete process.env.QUARSCOPE_DATA_DIR; else process.env.QUARSCOPE_DATA_DIR = prevDir;
    if (prevRoot === undefined) delete process.env.QUARSCOPE_PROJECT_ROOT; else process.env.QUARSCOPE_PROJECT_ROOT = prevRoot;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
