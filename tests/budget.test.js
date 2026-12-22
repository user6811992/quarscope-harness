const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ROOT = path.join(__dirname, '..');
const backends = require('../src/backends');
const { runAgent } = require('../src/agent/run');
const mcp = require('../src/integrations/mcp');

test('run.js does not start a tool after the wall-clock budget is spent', async () => {
  const orig = backends.backendChat;
  backends.backendChat = async () => {
    await new Promise((r) => setTimeout(r, 1200));
    return {
      data: {
        message: {
          content: '',
          tool_calls: [{
            id: 'c1', type: 'function',
            function: { name: 'read_file', arguments: JSON.stringify({ path: 'package.json' }) },
          }],
        },
      },
    };
  };
  try {
    const res = await runAgent({
      model: 'test', maxSeconds: 1, maxIterations: 2,
      messages: [{ role: 'user', content: 'read package.json' }],
      projectRoot: ROOT,
      onEvent: () => {},
    });
    const skipped = (res.toolLog || []).find((t) => /time budget exhausted/.test(String(t.resultPreview || '')));
    assert.ok(skipped, 'tool call should be marked as skipped by the budget');
    assert.match(String(res.final.final), /Tool results/);
  } finally {
    backends.backendChat = orig;
  }
});

test('mcp.exportEvidence only calls servers that advertise export_evidence_bundle', async () => {
  const calls = [];
  const clients = [
    {
      config: { name: 'rea' },
      client: {
        tools: [{ name: 'export_evidence_bundle' }],
        callTool: async (name, args) => { calls.push({ name, args }); return {}; },
      },
    },
    {
      config: { name: 'other' },
      client: {
        tools: [{ name: 'read_file' }],
        callTool: async () => { throw new Error('must not be called'); },
      },
    },
  ];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-evidence-'));
  const out = await mcp.exportEvidence(clients, dir);
  assert.equal(out.length, 1);
  assert.equal(out[0].server, 'rea');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'export_evidence_bundle');
  assert.match(calls[0].args.path, /evidence-rea\.json$/);
});

test('mcp client does not restart the server when a tool call times out', async () => {
  const { McpClient } = require('../src/integrations/mcp');
  const c = new McpClient({ name: 'rea', timeoutMs: 1000 });
  let starts = 0;
  c.start = async () => { starts += 1; };
  c._request = async (method, params, ms) => {
    if (method === 'tools/call') { assert.equal(ms, 1000); throw new Error('timeout: tools/call'); }
    return {};
  };
  await assert.rejects(() => c.callTool('open_binary', { path: 'x' }), /timeout/);
  assert.equal(starts, 0, 'a busy server must not be killed and retried');
});

test('mcp client still reconnects after a transport error', async () => {
  const { McpClient } = require('../src/integrations/mcp');
  const c = new McpClient({ name: 'rea' });
  let starts = 0;
  let calls = 0;
  c.start = async () => { starts += 1; };
  c._request = async (method) => {
    if (method !== 'tools/call') return {};
    calls += 1;
    if (calls === 1) throw new Error('write EPIPE');
    return { ok: true };
  };
  const r = await c.callTool('x', {});
  assert.deepEqual(r, { ok: true });
  assert.equal(starts, 1);
});

test('the summary call carries a NEXT: request from the latest user message', async () => {
  const orig = backends.backendChat;
  const seen = [];
  backends.backendChat = async (opts) => {
    seen.push(opts);
    if (Array.isArray(opts.tools) && opts.tools.length > 0) {
      await new Promise((r) => setTimeout(r, 1200));
      return {
        data: {
          message: {
            content: '',
            tool_calls: [{
              id: 'c1', type: 'function',
              function: { name: 'read_file', arguments: JSON.stringify({ path: 'package.json' }) },
            }],
          },
        },
      };
    }
    return { data: { message: { content: 'NEXT: do the next thing' } } };
  };
  try {
    await runAgent({
      model: 'test', maxSeconds: 1, maxIterations: 2,
      messages: [{ role: 'user', content: 'investigate this. End with NEXT: <step>' }],
      projectRoot: ROOT,
      onEvent: () => {},
    });
    const summary = seen.find((o) => Array.isArray(o.tools) && o.tools.length === 0 && /summar/i.test(String((o.messages[0] || {}).content || '')));
    assert.ok(summary, 'summary call was made');
    assert.match(summary.messages[0].content, /NEXT:/);
    assert.match(summary.messages[1].content, /NEXT:/);
  } finally {
    backends.backendChat = orig;
  }
});
