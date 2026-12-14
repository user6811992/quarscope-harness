const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Rollback stores under DATA_DIR, resolved at require time.
process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-rb-'));
const rb = require('../src/rollback');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-proj-'));
const file = (name) => path.join(root, name);

test('an overwritten file is restored byte for byte', () => {
  fs.writeFileSync(file('notes.txt'), 'original\n');
  const id = rb.snapshotFile('notes.txt', root);
  fs.writeFileSync(file('notes.txt'), 'destroyed\n');
  const r = rb.restore(id);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(fs.readFileSync(file('notes.txt'), 'utf8'), 'original\n');
  // Consumed: a stale Undo button cannot restore old content over new edits.
  assert.strictEqual(rb.get(id), null);
  assert.strictEqual(rb.restore(id).ok, false);
});

test('undoing a newly created file removes it', () => {
  const id = rb.snapshotFile('new.txt', root);
  fs.writeFileSync(file('new.txt'), 'created by the agent\n');
  rb.restore(id);
  assert.strictEqual(fs.existsSync(file('new.txt')), false);
});

test('snapshots are listed and bounded', () => {
  for (let i = 0; i < 110; i++) rb.snapshotFile('notes.txt', root);
  const all = rb.list();
  assert.ok(all.length <= 100, 'expected prune to keep 100, got ' + all.length);
  assert.ok(all.every((r) => r.path === file('notes.txt')));
});
