// src/core/security.js
// Path safety + process spawning helpers. All file ops must go through safePath.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function normKey(p) {
  return process.platform === 'win32' ? String(p).toLowerCase() : String(p);
}

// Resolve symlinks and NTFS junctions, including a final link whose target does
// not exist yet. Missing components are appended lexically after the last real one.
function realpathLoose(target, depth) {
  depth = depth || 0;
  const resolved = path.resolve(String(target == null ? '.' : target));
  if (depth > 40) return resolved;
  try {
    const real = fs.realpathSync.native ? fs.realpathSync.native(resolved) : fs.realpathSync(resolved);
    return real.startsWith('\\\\?\\') ? real.slice(4) : real;
  } catch (e) { /* path (or a component) is missing or a broken link */ }

  const root = path.parse(resolved).root;
  const parts = resolved.slice(root.length).split(path.sep).filter(Boolean);
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    const candidate = path.join(current, parts[i]);
    let st;
    try { st = fs.lstatSync(candidate); } catch (e) {
      // Canonicalize the last existing ancestor before appending the missing
      // tail. Windows 8.3 aliases (RUNNER~1) otherwise look like a different path.
      try {
        const real = fs.realpathSync.native ? fs.realpathSync.native(current) : fs.realpathSync(current);
        const norm = real.startsWith('\\\\?\\') ? real.slice(4) : real;
        return path.join(norm, ...parts.slice(i));
      } catch (e2) {
        return path.join(current, ...parts.slice(i));
      }
    }
    if (st.isSymbolicLink()) {
      let link;
      try { link = fs.readlinkSync(candidate); } catch (e) { return path.join(current, ...parts.slice(i)); }
      const next = path.isAbsolute(link) ? link : path.resolve(path.dirname(candidate), link);
      const real = realpathLoose(next, depth + 1);
      return i < parts.length - 1 ? path.join(real, ...parts.slice(i + 1)) : real;
    }
    current = candidate;
  }
  return current;
}

function isInside(root, target) {
  const rel = path.relative(normKey(root), normKey(target));
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function safePath(root, rel, opts) {
  const allowRoot = !opts || opts.allowRoot !== false;
  const rootResolved = path.resolve(root);
  const requested = path.resolve(rootResolved, rel || '.');
  if (!isInside(rootResolved, requested)) {
    throw new Error('path traversal blocked: ' + rel);
  }
  const realRoot = realpathLoose(rootResolved);
  let finalIsLink = false;
  try { finalIsLink = fs.lstatSync(requested).isSymbolicLink(); } catch (e) { /* missing final component */ }
  if (opts && opts.allowFinalSymlink && finalIsLink) {
    // Unlinking a link only removes the link, never its target. Validate the
    // parent instead of following the final target outside the root.
    if (!allowRoot && normKey(requested) === normKey(rootResolved)) {
      throw new Error('path must not be the project root');
    }
    const parentReal = realpathLoose(path.dirname(requested));
    if (!isInside(realRoot, parentReal)) {
      throw new Error('path traversal blocked (link parent outside root): ' + rel);
    }
    return requested;
  }
  const realTarget = realpathLoose(requested);
  if (!isInside(realRoot, realTarget)) {
    throw new Error('path traversal blocked (link target outside root): ' + rel);
  }
  if (!allowRoot && normKey(realTarget) === normKey(realRoot)) {
    throw new Error('path must not be the project root');
  }
  if (opts && opts.rejectFinalSymlink) {
    try {
      if (fs.lstatSync(requested).isSymbolicLink()) throw new Error('refusing to write through a symlink: ' + rel);
    } catch (e) {
      if (!e || e.code !== 'ENOENT') throw e;
    }
  }
  return requested;
}

function runProcess(cmd, args, opts) {
  opts = opts || {};
  const cwd = opts.cwd || process.cwd();
  const timeout = opts.timeout || 60000;
  const shell = !!opts.shell;
  const env = opts.env || process.env;
  return new Promise((resolve) => {
    let stdout = '', stderr = '';
    let killed = false;
    const proc = spawn(cmd, args || [], { cwd, shell, windowsHide: true, env });
    const timer = setTimeout(() => { killed = true; try { proc.kill('SIGKILL'); } catch (e) {} }, timeout);
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, output: 'spawn error: ' + (e.message || e), stdout, stderr }); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (killed) return resolve({ ok: false, output: 'timeout after ' + timeout + 'ms', stdout, stderr });
      const ok = code === 0;
      resolve({ ok, code, output: (stdout || '') + (stderr ? '\n' + stderr : ''), stdout, stderr });
    });
  });
}

function isDangerousCmd(cmd) {
  if (typeof cmd !== 'string') return true;
  const bad = [/\brm\s+-rf\b/i, /\bdel\s+\/[sqf]/i, /\bformat\b/i, /\bmkfs\b/i, /:\(\)\s*\{/, /\bshutdown\b/i, /\breboot\b/i];
  return bad.some((r) => r.test(cmd));
}

module.exports = { safePath, realpathLoose, isInside, runProcess, isDangerousCmd };
