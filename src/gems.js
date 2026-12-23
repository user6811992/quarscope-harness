// src/gems.js
// Distill sessions into portable, redacted "Gems" that work across harnesses.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');
const db = require('./storage/db');
const pii = require('./pii');

function dir() { return path.join(DATA_DIR, 'gems'); }
function distill(sessionId, name) {
  const s = db.getSession(sessionId);
  if (!s) return null;
  const redacted = (s.messages || []).map((m) => {
    const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
    return { role: m.role, content: pii.redact(text).text };
  });
  const gem = {
    format: 'quarscope-gem-v1',
    name: name || ('gem_' + Date.now()),
    created: new Date().toISOString(),
    sourceSession: sessionId,
    messages: redacted,
    redacted: true,
  };
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(path.join(dir(), gem.name + '.json'), JSON.stringify(gem, null, 2));
  return gem;
}
function list() {
  try { return fs.readdirSync(dir()).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir(), f), 'utf8'))); } catch (e) { return []; }
}
function importGem(obj) {
  // Validate name to prevent path traversal outside gems directory
  const name = String(obj.name || '').trim().replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!name) throw Object.assign(new Error('gem name required'), { status: 400 });
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(path.join(dir(), name + '.json'), JSON.stringify(obj, null, 2));
  return { ok: true, name };
}

module.exports = { distill, list, importGem };
