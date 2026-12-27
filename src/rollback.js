// src/rollback.js
// Action rollback: snapshot files before destructive tools, restore on demand.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');

const MAX_TREE_FILES = 10000;
const MAX_TREE_BYTES = 250 * 1024 * 1024;
const ID_RE = /^rb_\d+_[a-z0-9]+$/;

function dir() { return path.join(DATA_DIR, 'rollback'); }
function treePath(id) { return path.join(dir(), id + '.d'); }
// Bind restore targets to the snapshot's own tree directory when present.
// A tampered snapshot JSON cannot redirect a restore to an arbitrary path
// outside the tree's parent (the directory that was snapshotted).
function isAllowedRestorePath(r) {
  const target = path.resolve(r.path);
  const dirs = [];
  // rootDir is written by snapshotFile() and pins the restore to the directory
  // that was actually snapshotted; a tampered JSON cannot redirect elsewhere.
  if (typeof r.rootDir === 'string' && path.isAbsolute(r.rootDir)) dirs.push(path.resolve(r.rootDir));
  const tree = typeof r.tree === 'string' ? r.tree : treePath(String(r.id || ''));
  if (r.tree || r.kind === 'dir') dirs.push(path.dirname(path.resolve(tree)));
  return dirs.some((base) => require('./core/security').isInside(base, target));
}

function validRecord(r) {
  if (!r || typeof r !== 'object') return false;
  if (!['file', 'dir', 'symlink'].includes(r.kind || 'file')) return false;
  if (typeof r.path !== 'string' || !path.isAbsolute(r.path) || !isAllowedRestorePath(r)) return false;
  if (r.link != null && typeof r.link !== 'string') return false;
  if (r.content != null && typeof r.content !== 'string') return false;
  return true;
}
function removePath(p) {
  let st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory() && !st.isSymbolicLink()) fs.rmSync(p, { recursive: true, force: true });
  else fs.unlinkSync(p);
}
function removeSnapshot(id) {
  try { fs.unlinkSync(path.join(dir(), id + '.json')); } catch (e) {}
  try { fs.rmSync(treePath(id), { recursive: true, force: true }); } catch (e) {}
}
function treeStats(full, stats) {
  for (const e of fs.readdirSync(full, { withFileTypes: true })) {
    if (e.isSymbolicLink()) continue;
    const p = path.join(full, e.name);
    if (e.isDirectory()) treeStats(p, stats);
    else {
      stats.files += 1;
      try { stats.bytes += fs.statSync(p).size; } catch (err) {}
    }
    if (stats.files > MAX_TREE_FILES || stats.bytes > MAX_TREE_BYTES) {
      throw new Error('directory too large to snapshot for undo (limit ' + MAX_TREE_FILES + ' files / ' + (MAX_TREE_BYTES / 1024 / 1024) + ' MB)');
    }
  }
}
function snapshotFile(filePath, projectRoot) {
  const full = path.isAbsolute(filePath) ? filePath : path.join(projectRoot || process.cwd(), filePath);
  const id = 'rb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  const exists = fs.existsSync(full);
  const rec = { id, path: full, rootDir: path.dirname(full), at: new Date().toISOString(), existed: exists, kind: 'file', content: null };
  if (exists) {
    let st;
    try { st = fs.lstatSync(full); } catch (e) { st = null; }
    if (st && st.isSymbolicLink()) {
      rec.kind = 'symlink';
      try { rec.link = fs.readlinkSync(full); } catch (e) { rec.link = null; }
      rec.linkAbs = rec.link ? path.resolve(path.dirname(full), rec.link) : null;
      try { rec.targetIsDir = fs.statSync(full).isDirectory(); } catch (e) { rec.targetIsDir = false; }
    } else if (st && st.isDirectory()) {
      const stats = { files: 0, bytes: 0 };
      treeStats(full, stats);
      rec.kind = 'dir';
      rec.files = stats.files;
      rec.bytes = stats.bytes;
      const tree = treePath(id);
      fs.mkdirSync(dir(), { recursive: true });
      fs.cpSync(full, tree, { recursive: true, dereference: false, force: true });
      rec.tree = tree;
    } else {
      const MAX_SNAPSHOT_BYTES = 100 * 1024 * 1024;
      try {
        const st = fs.statSync(full);
        if (st.size > MAX_SNAPSHOT_BYTES) throw new Error('file too large to snapshot for undo (' + st.size + ' bytes; limit ' + (MAX_SNAPSHOT_BYTES / 1024 / 1024) + ' MB)');
        rec.content = fs.readFileSync(full).toString('base64');
      } catch (e) {
        if (/too large/.test(String(e.message))) throw e;
      }
    }
  }
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(path.join(dir(), id + '.json'), JSON.stringify(rec));
  prune();
  return id;
}
function get(id) {
  // Ids come from the API; only accept the generated format so a crafted id
  // cannot read (or later delete) files outside the rollback directory.
  if (!ID_RE.test(String(id || ''))) return null;
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir(), id + '.json'), 'utf8'));
    return validRecord(r) ? r : null;
  } catch (e) { return null; }
}
function restore(id) {
  const r = get(id);
  if (!r) return { ok: false, error: 'no snapshot: ' + id };
  try {
    if (r.kind === 'symlink') {
      if (!r.linkAbs && !r.link) return { ok: false, error: 'symlink snapshot missing target: ' + id };
      removePath(r.path);
      fs.mkdirSync(path.dirname(r.path), { recursive: true });
      const type = r.targetIsDir ? (process.platform === 'win32' ? 'junction' : 'dir') : 'file';
      fs.symlinkSync(r.linkAbs || r.link, r.path, type);
    } else if (r.kind === 'dir') {
      if (!r.tree || !fs.existsSync(r.tree)) return { ok: false, error: 'directory snapshot missing: ' + id };
      removePath(r.path);
      fs.mkdirSync(path.dirname(r.path), { recursive: true });
      fs.cpSync(r.tree, r.path, { recursive: true, dereference: false, force: true });
    } else if (r.existed) {
      removePath(r.path);
      fs.writeFileSync(r.path, Buffer.from(r.content || '', 'base64'));
    } else {
      removePath(r.path);
    }
    // Consume the snapshot only after a successful restore: a second undo after
    // new edits would clobber them, but a failed restore must stay retryable.
    removeSnapshot(id);
    return { ok: true, path: r.path, kind: r.kind || 'file' };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
function list() {
  try { return fs.readdirSync(dir()).filter((f) => f.endsWith('.json')).map((f) => { const r = get(f.slice(0, -5)); return r ? { id: r.id, path: r.path, at: r.at, existed: r.existed, kind: r.kind || 'file' } : null; }).filter(Boolean); } catch (e) { return []; }
}
function prune(keep) {
  // Snapshots hold full file contents, so a long session must not grow forever.
  keep = keep || 100;
  try {
    const files = fs.readdirSync(dir()).filter((f) => f.endsWith('.json'))
      .map((f) => ({ f, t: fs.statSync(path.join(dir(), f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const old of files.slice(keep)) removeSnapshot(old.f.slice(0, -5));
  } catch (e) {}
}

module.exports = { snapshotFile, get, restore, list, prune };
