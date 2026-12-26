const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
if (!process.env.QUARSCOPE_DATA_DIR) process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-usage-'));

test('runAgent stamps messages and records per-step usage', async () => {
  const backends = require('../src/backends');
  const { runAgent } = require('../src/agent/run');
  const orig = backends.backendChat;
  let call = 0;
  backends.backendChat = async () => {
    call += 1;
    if (call === 1) {
      return {
        data: {
          message: {
            content: '',
            tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'README.md' }) } }],
          },
          prompt_eval_count: 10,
          eval_count: 5,
        },
      };
    }
    return {
      data: { message: { content: 'done' }, prompt_eval_count: 20, eval_count: 7 },
    };
  };
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-usage-run-'));
  try {
    const res = await runAgent({
      model: 'test',
      messages: [{ role: 'user', content: 'hi' }],
      projectRoot: project,
      autoApprove: true,
      maxIterations: 2,
    });
    assert.equal(res.final.final, 'done');
    assert.equal(res.usage.steps.length, 2);
    assert.equal(res.usage.steps[0].prompt, 10);
    assert.equal(res.usage.steps[0].generated, 5);
    assert.equal(res.usage.steps[1].generated, 7);
    assert.equal(res.usage.total, 42);

    const user = res.messages.find((m) => m.role === 'user');
    const assistant = res.messages[res.messages.length - 1];
    assert.ok(user.timestamp);
    assert.ok(assistant.timestamp);
    assert.equal(assistant.usage.total, 42);
    assert.equal(assistant.usage.steps.length, 2);
    assert.ok(!res.messages.some((m) => m.role === 'assistant' && m.tool_calls));
  } finally {
    backends.backendChat = orig;
    fs.rmSync(project, { recursive: true, force: true });
  }
});