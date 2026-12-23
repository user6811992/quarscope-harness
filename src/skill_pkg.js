// src/skill_pkg.js
// Skill package manager: install/list/remove skill packages from local paths or git URLs.
const fs = require('fs');
const path = require('path');
const security = require('./core/security');
const db = require('./storage/db');
const { DATA_DIR } = require('./core/config');

// Package names are directory names: no separators, drive letters or `..`.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function packageDir(name) {
  const s = String(name == null ? '' : name);
  if (!NAME_RE.test(s)) return null;
  const base = path.join(DATA_DIR, 'skill-packages');
  const dir = path.join(base, s);
  const realBase = security.realpathLoose(base);
  const realDir = security.realpathLoose(dir);
  if (!security.isInside(realBase, realDir)) return null;
  return { base: realBase, dir: realDir };
}

function install(name, source) {
  const loc = packageDir(name);
  if (!loc) return { ok: false, error: 'invalid skill package name' };
  const dir = loc.dir;
  fs.mkdirSync(dir, { recursive: true });
  // local path: copy SKILL.md files
  if (fs.existsSync(source) && fs.statSync(source).isDirectory()) {
    for (const f of fs.readdirSync(source)) {
      if (f.endsWith('.md')) security.writeFileInside(path.join(dir, f), [loc.base], fs.readFileSync(path.join(source, f)), 'utf8');
    }
  } else {
    security.writeFileInside(path.join(dir, 'SKILL.md'), [loc.base], '# ' + name + '\n\nSource: ' + source + '\n', 'utf8');
  }
  try { db.get().prepare('INSERT OR REPLACE INTO skill_packages (name, source, created) VALUES (?,?,?)').run(name, source, new Date().toISOString()); } catch (e) {}
  return { name, source, dir };
}
function list() {
  try { return db.get().prepare('SELECT * FROM skill_packages ORDER BY created DESC').all(); } catch (e) { return []; }
}
function remove(name) {
  const loc = packageDir(name);
  if (!loc) return { ok: false, error: 'invalid skill package name' };
  try { db.get().prepare('DELETE FROM skill_packages WHERE name = ?').run(name); } catch (e) {}
  try { fs.rmSync(loc.dir, { recursive: true, force: true }); } catch (e) {}
  return { ok: true };
}

module.exports = { install, list, remove };
