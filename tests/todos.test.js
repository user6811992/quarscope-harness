const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Point storage at a temp dir before the module reads config.
process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-todos-'));
const todos = require('../src/todos');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('todos are normalized and filtered on write', () => {
  const list = todos.save('s1', [
    { content: '  read the binary  ', status: 'in_progress' },
    { content: 'decode frames', status: 'nonsense' },
    { content: '', status: 'completed' },
  ]);
  assert.deepStrictEqual(list, [
    { content: 'read the binary', status: 'in_progress' },
    { content: 'decode frames', status: 'pending' },
  ]);
});

test('todos are isolated per session and survive a reload', () => {
  todos.save('s2', [{ content: 'second plan', status: 'pending' }]);
  assert.strictEqual(todos.get('s1').length, 2);
  assert.strictEqual(todos.get('s2')[0].content, 'second plan');
  // Reading the file back through a fresh require path proves persistence.
  const raw = JSON.parse(fs.readFileSync(path.join(process.env.QUARSCOPE_DATA_DIR, 'todos.json'), 'utf8'));
  assert.strictEqual(raw.s1.todos.length, 2);
});

test('the tool result renders the checklist with a progress count', () => {
  const r = todos.handle('s3', { todos: [
    { content: 'collect facts', status: 'completed' },
    { content: 'map OPC tags', status: 'in_progress' },
    { content: 'write PROTOCOL.md', status: 'pending' },
  ] });
  assert.strictEqual(r.ok, true);
  assert.match(r.output, /\[x\] 1\. collect facts/);
  assert.match(r.output, /\[>\] 2\. map OPC tags/);
  assert.match(r.output, /\[ \] 3\. write PROTOCOL\.md/);
  assert.match(r.output, /\(1\/3 done\)/);
});

test('the agent exposes todo_write and keys it by session', () => {
  const src = read('src/agent/run.js');
  assert.match(src, /sessionId = 'default'/);
  assert.match(src, /require\('\.\.\/todos'\)\.TOOL_DEF/);
  assert.match(src, /name === 'todo_write'/);
  // A delegated agent must not write without the parent's approval.
  assert.doesNotMatch(src, /autoApprove: true/);
  assert.match(src, /autoApprove: subProfile\.autoApprove === false \? false : autoApprove,/);
});

test('the web UI renders the plan and reloads it after a run', () => {
  const app = read('public/app.js');
  assert.match(app, /\/api\/todos\?sessionId=/);
  assert.match(app, /class="todo-list"/);
  assert.match(app, /data\.name === 'todo_write'\) loadTodos\(\)/);
  assert.match(read('src/index.js'), /'\/api\/todos'/);
});
