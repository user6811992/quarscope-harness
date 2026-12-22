// src/backup.js
// Backup/restore for the local SQLite state (sessions, memories, code_symbols, traces, evals).
const fs = require('fs');
const path = require('path');
const db = require('./storage/db');

const TABLES = ['sessions', 'memories', 'code_symbols', 'traces', 'evals'];

function quoteIdent(name) {
  return '"' + String(name).replace(/"/g, '""') + '"';
}

function exportState() {
  const conn = db.get();
  const out = {};
  for (const t of TABLES) {
    try { out[t] = conn.prepare('SELECT * FROM ' + quoteIdent(t)).all(); }
    catch (e) { out[t] = []; }
  }
  // Sanitized endpoint metadata (no keys) travels with the backup, as the
  // README documents. importState only consumes the table map, so this extra
  // field is informational.
  let endpoints = [];
  try { endpoints = require('./endpoints').list(); } catch (e) { endpoints = []; }
  return { ok: true, tables: TABLES, data: out, endpoints };
}

function importState(data) {
  if (!data || typeof data !== 'object') throw new Error('data object required');
  const keys = Object.keys(data);
  const unknown = keys.filter((k) => !TABLES.includes(k));
  if (unknown.length > 0) throw new Error('unknown tables: ' + unknown.join(', '));
  const present = keys.filter((k) => TABLES.includes(k));
  if (present.length === 0) throw new Error('at least one known table required');

  const conn = db.get();

  // Validate rows AND columns against the real schema before touching the
  // database. Column names become SQL identifiers below, so anything not in
  // the schema must be rejected here (never trust request keys as identifiers).
  const schema = new Map();
  for (const t of present) {
    const info = conn.prepare('PRAGMA table_info(' + quoteIdent(t) + ')').all();
    schema.set(t, new Set(info.map((c) => c.name)));
  }
  for (const t of present) {
    const rows = data[t];
    if (!Array.isArray(rows)) throw new Error(t + ' must be an array');
    for (const r of rows) {
      if (r === null || typeof r !== 'object' || Array.isArray(r)) throw new Error(t + ' contains a non-object row');
      for (const c of Object.keys(r)) {
        if (!schema.get(t).has(c)) throw new Error(t + ' has unknown column: ' + c);
      }
    }
    if (rows.length > 0) {
      const cols = Object.keys(rows[0]);
      if (cols.length === 0) throw new Error(t + ' row has no columns');
      for (const r of rows) {
        for (const c of cols) {
          if (!(c in r)) throw new Error(t + ' row missing column ' + c);
        }
      }
    }
  }

  // Transactional import: delete + insert per present table, rollback on failure.
  const run = () => {
    for (const t of present) {
      const rows = data[t];
      conn.prepare('DELETE FROM ' + quoteIdent(t)).run();
      if (rows.length === 0) continue;
      const cols = Object.keys(rows[0]);
      const placeholders = cols.map(() => '?').join(',');
      const sql = 'INSERT INTO ' + quoteIdent(t) + ' (' + cols.map(quoteIdent).join(',') + ') VALUES (' + placeholders + ')';
      const stmt = conn.prepare(sql);
      for (const r of rows) {
        stmt.run(...cols.map((c) => r[c]));
      }
    }
  };

  if (typeof conn.transaction === 'function') {
    conn.transaction(run)();
  } else if (typeof conn.exec === 'function') {
    conn.exec('BEGIN');
    try { run(); conn.exec('COMMIT'); }
    catch (e) { try { conn.exec('ROLLBACK'); } catch (_) {} throw e; }
  } else {
    run();
  }
  return true;
}

function backup(file) {
  const { DATA_DIR } = require('./core/config');
  const out = file || path.join(DATA_DIR, 'backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  const state = exportState();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(state, null, 2));
  return { ok: true, file: out, tables: state.tables, endpoints: (state.endpoints || []).length };
}

function restore(file) {
  if (!file) return { ok: false, error: 'backup file required' };
  let state;
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return { ok: false, error: 'could not read backup: ' + String(e.message || e) }; }
  const data = state && state.data ? state.data : state;
  try { importState(data); } catch (e) { return { ok: false, error: String(e.message || e) }; }
  return { ok: true, file };
}

module.exports = { backup, restore, TABLES, exportState, importState };
