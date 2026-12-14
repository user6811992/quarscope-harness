const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'src', 'index.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');

test('approval UX: modes, session approvals and project init are wired', () => {
  assert.match(index, /parsed\.approvalMode/);
  assert.match(index, /const readOnly =/);
  assert.match(index, /sessionApprovals/);
  assert.match(index, /remember === 'tool'/);
  assert.match(index, /\/api\/project\/init/);
  assert.match(app, /Allow this exact call for session/);
  assert.match(app, /value=\$\{approvalMode\}/);
  assert.match(app, /Project scaffold/);
});
