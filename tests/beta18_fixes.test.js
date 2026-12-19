const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');

test('beta18: ToolTimeline renders result previews for successful tools, not only errors', () => {
  assert.match(app, /t\.ok === false[\s\S]{0,120}tool-error[\s\S]{0,160}tool-result/);
  assert.match(css, /\.tool-result\s*\{/);
});

test('beta18: split-chat resizer is hidden while pane 2 is a fixed overlay (<=1100px)', () => {
  const m = css.match(/@media \(max-width: 1100px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m, '1100px media block present');
  assert.match(m[1], /\.resizer-pane2\s*\{\s*display:\s*none;\s*\}/);
});
