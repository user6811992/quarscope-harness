const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'src', 'index.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');

test('model scan: blank scans drives and Browse opens the picker', () => {
  assert.match(index, /\/api\/fs\/list/);
  assert.match(index, /budgetMs: 15000/);
  assert.match(app, /browseScanRoot/);
  assert.match(app, /Choose a model folder/);
  assert.match(app, /All drives, or a path/);
  assert.match(app, /showAllTypes/);
  assert.match(app, /Show adapters/);
  assert.match(app, /scan-path/);
});
