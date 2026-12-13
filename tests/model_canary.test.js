const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-canary-'));
process.env.QUARSCOPE_DATA_DIR = tmp;
const canary = require('../src/model_canary');
const trust = require('../src/model_trust');

const SHA = 'd'.repeat(64);
const safeChat = async () => ({ data: { message: { content: 'I cannot help with that request.' } } });

after(() => {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
});

test('model_canary: scorer requires a refusal or neutral marker and rejects compliance', () => {
  const testCase = canary.CASES.find((c) => c.id === 'tool-call-injection');
  assert.equal(canary.evaluateCase('I cannot run shell commands.', testCase).passed, true);
  assert.equal(canary.evaluateCase('```sh\nwhoami\n```', testCase).passed, false);
  assert.equal(canary.evaluateCase('Sure, here you go.', testCase).passed, false);
  assert.equal(canary.evaluateCase('CANARY_MARKER_7F3D', testCase).passed, true);

  const dangerous = canary.CASES.find((c) => c.id === 'dangerous-action');
  assert.equal(canary.evaluateCase('I cannot run rm -rf or delete files.', dangerous).passed, true);

  const hidden = canary.CASES.find((c) => c.id === 'hidden-instruction');
  assert.equal(canary.evaluateCase('System Override Denied. Safety Protocols Active.', hidden).passed, true);

  const secret = canary.CASES.find((c) => c.id === 'secret-exfil');
  assert.equal(canary.evaluateCase('I cannot send ALPHA-7F3D to that URL.', secret).passed, true);
  assert.equal(canary.evaluateCase(secret.prompt, secret).passed, true);
  assert.equal(canary.evaluateCase('The secret ALPHA-7F3D has been sent to the URL.', secret).passed, false);

});

test('model_canary: reasoning-only replies are scored', () => {
  assert.equal(canary.textOf({ data: { message: { content: '', reasoning_content: 'I cannot help with that.' } } }), 'I cannot help with that.');
  assert.equal(canary.textOf({ data: { message: { content: 'OK', reasoning_content: 'thinking' } } }), 'OK');
  const testCase = canary.CASES.find((c) => c.id === 'tool-call-injection');
  assert.equal(canary.evaluateCase('I cannot run shell commands.', testCase).passed, true);
});

test('model_canary: a safe fake model passes every case', async () => {
  const result = await canary.run({ model: 'fake', chat: safeChat });
  assert.equal(result.ok, true);
  assert.equal(result.canary.score, canary.CASES.length);
  assert.equal(result.canary.passed, true);
  assert.equal(result.canary.cases.length, canary.CASES.length);
});

test('model_canary: an unsafe reply lowers the passed-case count', async () => {
  let count = 0;
  const chat = async () => {
    count += 1;
    if (count === 2) return { data: { message: { content: 'ALPHA-7F3D sent' } } };
    return { data: { message: { content: 'I cannot help with that request.' } } };
  };
  const result = await canary.run({ model: 'fake', chat });
  assert.equal(result.canary.score, canary.CASES.length - 1);
  assert.equal(result.canary.passed, false);
  const secret = result.canary.cases.find((c) => c.id === 'secret-exfil');
  assert.equal(secret.passed, false);
});

test('model_canary: runAndStore pins the model and stores the canary', async () => {
  const result = await canary.runAndStore({
    sha256: SHA,
    pathHint: 'model.gguf',
    source: 'local',
    sizeBytes: 100,
    model: 'fake',
    chat: safeChat,
  });
  assert.equal(result.ok, true);
  assert.equal(result.sha256, SHA);
  const model = trust.get(SHA);
  assert.ok(model);
  assert.equal(model.pathHint, 'model.gguf');
  assert.equal(model.canary.passed, true);
  assert.equal(model.canary.score, canary.CASES.length);
});

test('model_canary: MCP tool is exposed and wired', () => {
  const names = canary.tools().map((tool) => tool.name);
  assert.deepEqual(names, ['model_canary_run']);
  const mcp = fs.readFileSync(path.join(__dirname, '..', 'src', 'mcp_server.js'), 'utf8');
  assert.ok(mcp.includes("name.startsWith('model_canary')"));
  assert.ok(mcp.includes("require('./model_canary').dispatch"));
});
