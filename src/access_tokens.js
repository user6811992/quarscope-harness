// src/access_tokens.js
// Personal access tokens + scoped stream actions (deer-flow "API Access").
// Only a SHA-256 hash and a short prefix are persisted; the token itself is
// returned once by mint() and never stored or listed.
const crypto = require('crypto');
const db = require('./storage/db');
const { hashToken } = require('./token_hash');

function mint(name, scopes) {
  const token = 'pat_' + crypto.randomBytes(32).toString('hex');
  const id = 'pat_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
  try {
    db.get().prepare('INSERT INTO access_tokens (id, token_hash, token_prefix, name, scopes, created) VALUES (?,?,?,?,?,?)').run(
      id, hashToken(token), token.slice(0, 8), name || '', JSON.stringify(scopes || ['read']), new Date().toISOString()
    );
  } catch (e) {
    return { ok: false, error: 'could not store token: ' + (e && e.message ? e.message : e) };
  }
  return { id, token, name, scopes: scopes || ['read'] };
}

function verify(token) {
  if (typeof token !== 'string' || !token) return { ok: false };
  try {
    const r = db.get().prepare('SELECT id, name, scopes, token_prefix, created FROM access_tokens WHERE token_hash = ?').get(hashToken(token));
    if (!r) return { ok: false };
    return { ok: true, id: r.id, name: r.name, scopes: JSON.parse(r.scopes || '[]'), token_prefix: r.token_prefix, created: r.created };
  } catch (e) { return { ok: false }; }
}

function list() {
  try {
    return db.get().prepare('SELECT id, name, scopes, created, token_prefix FROM access_tokens').all()
      .map((r) => Object.assign({}, r, { scopes: JSON.parse(r.scopes || '[]') }));
  } catch (e) { return []; }
}

function revoke(id) {
  try { db.get().prepare('DELETE FROM access_tokens WHERE id = ?').run(id); return { ok: true }; }
  catch (e) { return { ok: false }; }
}

function hasScope(token, scope) {
  const v = verify(token);
  return v.ok && (v.scopes.includes('*') || v.scopes.includes(scope));
}

module.exports = { mint, verify, list, revoke, hasScope, hashToken };