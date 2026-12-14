const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'src', 'index.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');
const { VERSION, REPO_URL, COFFEE_URL } = require('../src/version');

test('about panel exposes version, repo and a topbar badge', () => {
  assert.equal(VERSION, require('../package.json').version);
  assert.match(REPO_URL, /^https:\/\/github\.com\//);
  assert.equal(COFFEE_URL, 'https://buymeacoffee.com/quarscope');
  assert.match(index, /info\.repo/);
  assert.match(index, /info\.coffee/);
  assert.match(app, /function AboutPanel/);
  assert.match(app, /version-badge/);
  assert.match(app, /Buy me a coffee/);
  assert.match(app, /label: 'About'/);
  assert.match(css, /\.topbar \.version-badge/);
});
