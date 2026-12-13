const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const md = require('../src/model_discovery');

test('model_discovery: normalizes quotes, whitespace and file paths to folders', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-roots-'));
  const file = path.join(dir, 'model.gguf');
  try {
    fs.writeFileSync(file, 'GGUF');
    assert.deepEqual(md.normalizeRoots(` "${file}" `), [dir]);
    assert.deepEqual(md.normalizeRoots(dir), [dir]);
    const found = md.scan(md.normalizeRoots(file), 10);
    assert.equal(found.length, 1);
    assert.equal(found[0].name, 'model.gguf');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
