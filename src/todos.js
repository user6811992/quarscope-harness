// src/todos.js
// Session-scoped checklist: unlike chat text it survives compaction and reloads.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');

const STATUSES = new Set(['pending', 'in_progress', 'completed']);
const MARKS = { pending: '[ ]', in_progress: '[>]', completed: '[x]' };

function file() { return path.join(DATA_DIR, 'todos.json'); }
function readAll() {
  try { return JSON.parse(fs.readFileSync(file(), 'utf8')) || {}; } catch (e) { return {}; }
}
function get(sessionId) {
  const entry = readAll()[sessionId || 'default'];
  return entry && Array.isArray(entry.todos) ? entry.todos : [];
}
function normalize(list) {
  return (Array.isArray(list) ? list : []).slice(0, 20).map((t) => ({
    content: String((t && t.content) || '').trim().slice(0, 200),
    status: STATUSES.has(t && t.status) ? t.status : 'pending',
  })).filter((t) => t.content);
}
function format(todos) {
  if (!todos.length) return '(no todos)';
  const done = todos.filter((t) => t.status === 'completed').length;
  return todos.map((t, i) => `${MARKS[t.status]} ${i + 1}. ${t.content}`).join('\n') + `\n(${done}/${todos.length} done)`;
}
function save(sessionId, todos) {
  const all = readAll();
  const sid = sessionId || 'default';
  const list = normalize(todos);
  all[sid] = { todos: list, updated: new Date().toISOString() };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = file() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2));
  fs.renameSync(tmp, file()); // atomic: a crash mid-write cannot truncate the list
  return list;
}
function handle(sessionId, args) {
  return { ok: true, output: format(save(sessionId, args && args.todos)) };
}

const TOOL_DEF = {
  type: 'function',
  function: {
    name: 'todo_write',
    description: 'Set or update the plan for this session as a checklist. Use for tasks that need 3+ steps or several tool calls. Always send the full list. The list survives context compaction, so re-read it before deciding what to do next.',
    parameters: {
      type: 'object',
      properties: {
        todos: {
          type: 'array',
          maxItems: 20,
          items: {
            type: 'object',
            properties: {
              content: { type: 'string' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
            },
            required: ['content', 'status'],
          },
        },
      },
      required: ['todos'],
    },
  },
};

module.exports = { TOOL_DEF, get, save, handle, format, normalize };
