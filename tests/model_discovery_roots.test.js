const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const md = require('../src/model_discovery');

test('model_discovery: normalizes quotes, whitespace and file paths to folders', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-roots-'));
  const file = path.join(dir, 'model.safetensors');
  try {
    fs.writeFileSync(file, 'ST');
    assert.deepEqual(md.normalizeRoots(` "${file}" `), [dir]);
    assert.deepEqual(md.normalizeRoots(dir), [dir]);
    const found = md.scan(md.normalizeRoots(file), 10);
    assert.equal(found.length, 1);
    assert.equal(found[0].name, 'model.safetensors');
    // Nested roots must not duplicate results.
    const sub = path.join(dir, 'nested');
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, 'second.safetensors'), 'ST');
    assert.equal(md.scan([dir, sub], 10).length, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('model_discovery: blank scan includes fixed drives on Windows', { skip: process.platform !== 'win32' }, () => {
  assert.deepEqual(md.normalizeRoots('C:'), ['C:\\']);
  const roots = md.getDefaultRoots('llamacpp');
  assert.ok(roots.includes('C:\\'));
});

test('model_discovery: groups shards and flags adapters', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-shards-'));
  try {
    for (let i = 1; i <= 3; i++) fs.writeFileSync(path.join(dir, `model-0000${i}-of-00003.safetensors`), '0123456789');
    fs.writeFileSync(path.join(dir, 'adapter_model.safetensors'), '01234');
    const found = md.scan([dir], 10);
    assert.equal(found.length, 2);
    const model = found.find((f) => f.name.includes('00001'));
    assert.equal(model.shards, 3);
    assert.equal(model.sizeBytes, 30);
    assert.equal(model.path, path.join(dir, 'model-00001-of-00003.safetensors'));
    assert.equal(found.find((f) => f.name === 'adapter_model.safetensors').adapter, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
