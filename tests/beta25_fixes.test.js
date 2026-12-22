const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');
const doc = fs.readFileSync(path.join(root, 'docs', 'WINDOWS-TEST-SCRIPT.md'), 'utf8');

test('beta25: dock resizer is hidden where the dock is pinned to 300px (<=1200px)', () => {
  const m = css.match(/@media \(max-width: 1200px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m, '1200px media block present');
  assert.match(m[1], /\.dock\s*\{\s*width:\s*300px;\s*flex-basis:\s*300px;\s*\}/);
  assert.match(m[1], /\.resizer-dock\s*\{\s*display:\s*none;\s*\}/);
  assert.equal(/@media \(max-width: 1000px\)[^\n]*\.resizer-dock/.test(css), false, 'dock resizer no longer hidden only at 1000px');
});

test('beta25: Windows acceptance script matches resizer breakpoints and tarball skip', () => {
  assert.match(doc, /At a window wider than 1200 px/);
  assert.match(doc, /right dock at ≤1200 px/);
  assert.match(doc, /split chat at ≤1100 px/);
  assert.match(doc, /navigation at ≤900 px/);
  assert.equal(doc.includes('split dividers hide at ≤900 px'), false);
  assert.match(doc, /repo-only test also skips by design/);
});
