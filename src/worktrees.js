// src/worktrees.js
// Pipeline worktrees live under data/worktrees. Branches are kept; these helpers
// list, prune clean checkouts, and merge a passing branch on request.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { DATA_DIR } = require('./core/config');

function root() { return path.join(DATA_DIR, 'worktrees'); }
function git(cwd, args) {
  return execFileSync('git', ['-C', cwd].concat(args), { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}
function inspect(dir) {
  const dot = path.join(dir, '.git');
  if (!fs.existsSync(dot)) return null;
  let content = '';
  try { content = fs.readFileSync(dot, 'utf8').trim(); } catch (e) { return null; }
  const m = /^gitdir:\s*(.+)$/.exec(content);
  if (!m) return null;
  const normalized = m[1].replace(/\\/g, '/');
  const marker = '/.git/worktrees/';
  const idx = normalized.lastIndexOf(marker);
  const repo = idx >= 0 ? normalized.slice(0, idx) : null;
  if (!repo || !fs.existsSync(repo)) return null;
  let branch = null;
  let dirty = false;
  try { branch = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(); } catch (e) {}
  try { dirty = git(dir, ['status', '--porcelain']).trim().length > 0; } catch (e) {}
  return { path: dir, repo, branch, dirty };
}
function list() {
  let entries = [];
  try { entries = fs.readdirSync(root(), { withFileTypes: true }); } catch (e) { return []; }
  return entries.filter((e) => e.isDirectory()).map((e) => inspect(path.join(root(), e.name))).filter(Boolean);
}
function remove(dir, force) {
  const base = path.resolve(root());
  const target = path.resolve(dir);
  if (!target.startsWith(base + path.sep)) return { ok: false, error: 'not a pipeline worktree' };
  const info = inspect(target);
  if (!info) {
    try { fs.rmSync(target, { recursive: true, force: true }); return { ok: true, removed: true }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
  }
  if (info.dirty && !force) return { ok: false, error: 'uncommitted changes; commit or discard them first' };
  try {
    git(info.repo, ['worktree', 'remove', '--force', target]);
    try { git(info.repo, ['worktree', 'prune']); } catch (e) {}
    return { ok: true, removed: true, branch: info.branch };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
function prune() {
  const removed = [];
  const kept = [];
  for (const w of list()) {
    if (w.dirty) { kept.push(w); continue; }
    const r = remove(w.path, false);
    if (r.ok) removed.push(w); else kept.push(w);
  }
  return { removed: removed.length, kept: kept.length, dirty: kept.map((w) => ({ path: w.path, branch: w.branch })) };
}
function merge(repo, branch, expectedCommit) {
  if (!/^pipeline\//.test(String(branch || ''))) {
    const err = new Error('refusing to merge non-pipeline branch: ' + branch);
    err.status = 400;
    throw err;
  }
  // The validated commit, not whatever the branch points at now. A commit
  // added after validation would otherwise be merged unreviewed.
  if (expectedCommit) {
    const head = git(repo, ['rev-parse', branch]).trim();
    if (!head.startsWith(String(expectedCommit))) {
      const err = new Error('branch head ' + head.slice(0, 12) + ' is not the validated commit ' + expectedCommit + '; re-run the pipeline');
      err.status = 409;
      throw err;
    }
  }
  if (git(repo, ['status', '--porcelain']).trim()) {
    const err = new Error('working tree has uncommitted changes; commit or stash them first');
    err.status = 409;
    throw err;
  }
  try {
    git(repo, ['-c', 'user.name=QuarScope', '-c', 'user.email=pipeline@quarscope.local', 'merge', '--no-ff', branch, '-m', 'Merge ' + branch]);
  } catch (e) {
    try { git(repo, ['merge', '--abort']); } catch (e2) {}
    const err = new Error('merge failed: ' + String(e.message || e).split('\n')[0]);
    err.status = 409;
    throw err;
  }
  return git(repo, ['rev-parse', '--short', 'HEAD']).trim();
}

function branches(repo) {
  const read = (args) => {
    try { return git(repo, args).split(/\r?\n/).map((x) => x.trim()).filter(Boolean); } catch (e) { return []; }
  };
  const merged = new Set(read(['branch', '--merged', 'HEAD', '--format=%(refname:short)']));
  return read(['branch', '--format=%(refname:short)']).filter((b) => b.startsWith('pipeline/')).map((b) => ({ branch: b, merged: merged.has(b) }));
}
function pruneBranches(repo) {
  const deleted = [];
  const kept = [];
  for (const b of branches(repo)) {
    if (!b.merged) { kept.push(b.branch); continue; }
    try { git(repo, ['branch', '-d', b.branch]); deleted.push(b.branch); } catch (e) { kept.push(b.branch); }
  }
  return { deleted, kept };
}

module.exports = { list, remove, prune, merge, inspect, branches, pruneBranches };
