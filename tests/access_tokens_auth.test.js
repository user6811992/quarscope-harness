const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const db = require('../src/storage/db');
const tokens = require('../src/access_tokens');

function columns() {
  return db.get().prepare("SELECT name FROM pragma_table_info('access_tokens')").all().map((r) => r.name);
}

test('access tokens are stored hashed, listed without secrets, and revoked', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-pat-hash-'));
  db.open(path.join(dir, 'harness.db'));
  t.after(() => { try { db.close(); } catch (e) {} fs.rmSync(dir, { recursive: true, force: true }); });

  const m = tokens.mint('read-write', ['read', 'execute']);
  assert.ok(m && m.token, 'mint should return the token once');
  assert.match(m.token, /^pat_/);

  const cols = columns();
  assert.ok(!cols.includes('token'), 'plaintext token column must be gone');
  assert.ok(cols.includes('token_hash'));
  assert.ok(cols.includes('token_prefix'));

  const row = db.get().prepare('SELECT token_hash, token_prefix FROM access_tokens').get();
  assert.equal(row.token_prefix, m.token.slice(0, 8));
  assert.notEqual(row.token_hash, m.token);
  assert.equal(row.token_hash.length, 64);

  const v = tokens.verify(m.token);
  assert.equal(v.ok, true);
  assert.equal(v.id, m.id);
  assert.equal(v.name, 'read-write');
  assert.deepEqual(v.scopes, ['read', 'execute']);
  assert.equal(v.token_prefix, m.token.slice(0, 8));
  assert.equal(tokens.verify(m.token + 'x').ok, false);

  const listed = tokens.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].token_prefix, m.token.slice(0, 8));
  assert.ok(!('token' in listed[0]), 'list must not expose token');
  assert.ok(!('token_hash' in listed[0]), 'list must not expose hash');
  assert.ok(!JSON.stringify(listed).includes(m.token), 'list output must not contain the token');

  assert.equal(tokens.hasScope(m.token, 'execute'), true);
  assert.equal(tokens.hasScope(m.token, 'admin'), false);
  assert.equal(tokens.revoke(m.id).ok, true);
  assert.equal(tokens.verify(m.token).ok, false);
});

test('legacy plaintext tokens migrate to hashes and keep working', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-pat-migrate-'));
  const file = path.join(dir, 'legacy.db');
  t.after(() => { try { db.close(); } catch (e) {} fs.rmSync(dir, { recursive: true, force: true }); });

  let raw;
  try { raw = new (require('node:sqlite').DatabaseSync)(file); }
  catch (e) { raw = new (require('better-sqlite3'))(file); }
  raw.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY);
    INSERT INTO schema_version VALUES (26);
    CREATE TABLE access_tokens (id TEXT PRIMARY KEY, token TEXT, name TEXT, scopes TEXT, created TEXT);
    INSERT INTO access_tokens VALUES ('pat_old', 'pat_legacy_secret', 'old', '["read"]', '2026-01-01T00:00:00.000Z');
  `);
  raw.close();

  db.open(file);
  assert.equal(tokens.verify('pat_legacy_secret').ok, true);
  const row = db.get().prepare('SELECT token_hash, token_prefix FROM access_tokens WHERE id = ?').get('pat_old');
  assert.ok(row);
  assert.notEqual(row.token_hash, 'pat_legacy_secret');
  assert.equal(row.token_prefix, 'pat_legacy_secret'.slice(0, 8));
  assert.ok(!columns().includes('token'));

  const m = tokens.mint('new', ['read']);
  assert.equal(tokens.verify(m.token).ok, true);
  assert.equal(tokens.verify('pat_legacy_secret').ok, true);
  assert.equal(tokens.list().length, 2);
  db.close();
});