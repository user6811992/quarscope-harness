const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-trust-'));
process.env.QUARSCOPE_DATA_DIR = tmp;
const trust = require('../src/model_trust');

const SHA = 'a'.repeat(64);
const SHA2 = 'b'.repeat(64);

after(() => {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
});

test('model_trust: observes, lists, and reads a model', () => {
  const result = trust.observe({
    sha256: SHA,
    sha256Shards: [SHA, SHA2],
    pathHint: 'model.gguf',
    source: 'local',
    sourceRef: 'D:\\models\\model.gguf',
    quant: 'Q5_K_M',
    license: 'apache-2.0',
    sizeBytes: 1234,
    preflight: {
      ok: true,
      warnings: ['one warning'],
      findings: [{ kind: 'ssti', match: '__class__', detail: 'sandbox escape' }],
      hasChatTemplate: true,
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.model.sha256, SHA);
  assert.equal(result.model.trusted, false);
  assert.equal(result.model.canary, null);
  assert.equal(result.model.preflight.warnings[0], 'one warning');
  assert.ok(fs.existsSync(trust.FILE()));

  const listed = trust.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].pathHint, 'model.gguf');
  assert.equal(trust.get(SHA).quant, 'Q5_K_M');
  assert.equal(trust.get('not-a-sha'), null);
});

test('model_trust: trust toggle and notes are explicit and validated', () => {
  const trusted = trust.setTrusted(SHA, true, 'reviewed locally');
  assert.equal(trusted.ok, true);
  assert.equal(trusted.model.trusted, true);
  assert.ok(trusted.model.trustedAt);
  assert.equal(trusted.model.notes, 'reviewed locally');

  const untrusted = trust.setTrusted(SHA, false);
  assert.equal(untrusted.model.trusted, false);
  assert.equal(untrusted.model.trustedAt, null);
  assert.equal(trust.setTrusted('not-a-sha', true).ok, false);
  assert.equal(trust.setTrusted('c'.repeat(64), true).ok, false);
});

test('model_trust: canary history is sanitized and scored by passed cases', () => {
  const first = trust.setCanary(SHA, {
    version: 1,
    passed: true,
    score: 99,
    cases: [{ id: 'one', passed: true }, { id: 'two', passed: true }],
    runAt: '2026-01-01T00:00:00.000Z',
    context: 8192,
  });
  assert.equal(first.ok, true);
  assert.equal(first.model.canary.score, 2);
  assert.equal(first.model.canary.passed, true);
  assert.equal(first.model.canary.context, 8192);

  const second = trust.setCanary(SHA, {
    cases: [{ id: 'one', passed: true }, { id: 'two', passed: false }],
  });
  assert.equal(second.model.canary.score, 1);
  assert.equal(second.model.canary.passed, false);
  assert.equal(trust.setCanary('c'.repeat(64), { cases: [] }).ok, false);
});

test('model_trust: MCP tools and HTTP wiring are present', () => {
  const names = trust.tools().map((tool) => tool.name);
  assert.deepEqual(names, ['model_trust_list', 'model_trust_get', 'model_trust_set']);
  assert.equal(trust.dispatch('model_trust_list').models.length, 1);
  assert.equal(trust.dispatch('model_trust_get', { sha256: SHA }).model.sha256, SHA);
  const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  const mcp = fs.readFileSync(path.join(__dirname, '..', 'src', 'mcp_server.js'), 'utf8');
  assert.ok(index.includes("'/api/models/trust'"));
  assert.ok(index.includes("'/api/models/trust/canary'"));
  assert.ok(mcp.includes("require('./model_trust').tools()"));
  assert.ok(mcp.includes("require('./model_canary').tools()"));
  assert.ok(mcp.includes("name.startsWith('model_trust')"));
});
