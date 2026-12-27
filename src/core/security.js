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

function safePathInRoot(rootResolved, requested, rel, allowRoot, opts) {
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

function safePath(root, rel, opts) {
  const allowRoot = !opts || opts.allowRoot !== false;
  const rootResolved = path.resolve(root);
  const requested = path.resolve(rootResolved, rel || '.');
  const roots = [rootResolved];
  if (opts && Array.isArray(opts.extraRoots)) {
    for (const extra of opts.extraRoots) {
      if (typeof extra === 'string' && extra.trim()) roots.push(path.resolve(extra));
    }
  }
  let firstError = null;
  for (const candidateRoot of roots) {
    if (!isInside(candidateRoot, requested)) continue;
    try {
      return safePathInRoot(candidateRoot, requested, rel, allowRoot, opts);
    } catch (e) {
      if (!firstError) firstError = e;
    }
  }
  throw firstError || new Error('path traversal blocked: ' + rel);
}

function runProcess(cmd, args, opts) {
  opts = opts || {};
  const cwd = opts.cwd || process.cwd();
  const timeout = opts.timeout || 60000;
  const shell = !!opts.shell;
  const env = opts.env || process.env;
  const signal = opts.signal || null;
  const useGroup = process.platform !== 'win32' && !!signal;
  return new Promise((resolve) => {
    const maxOutputBytes = Math.max(1024, Math.min(Number(opts.maxOutputBytes) || 1024 * 1024, 64 * 1024 * 1024));
    let stdout = '', stderr = '', outputBytes = 0;
    let killed = false, aborted = false, outputTruncated = false, settled = false;
    let timer = null;
    const proc = spawn(cmd, args || [], { cwd, shell, windowsHide: true, env, detached: useGroup });
    const killTree = () => {
      if (process.platform === 'win32') {
        try {
          require('child_process').spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 3000 });
        } catch (e) {}
        try { proc.kill('SIGKILL'); } catch (e) {}
        return;
      }
      try {
        if (useGroup) process.kill(-proc.pid, 'SIGKILL');
        else proc.kill('SIGKILL');
      } catch (e) {
        try { proc.kill('SIGKILL'); } catch (e2) {}
      }
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => {
      aborted = true;
      killTree();
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    const collect = (d, stream) => {
      if (outputTruncated) return;
      if (outputBytes + d.length > maxOutputBytes) {
        const remaining = Math.max(0, maxOutputBytes - outputBytes);
        if (remaining > 0 && stream === 'stdout') stdout += d.subarray(0, remaining).toString();
        outputBytes = maxOutputBytes;
        outputTruncated = true;
        killed = true;
        killTree();
        return;
      }
      outputBytes += d.length;
      if (stream === 'stdout') stdout += d.toString();
      else stderr += d.toString();
    };
    proc.stdout.on('data', (d) => collect(d, 'stdout'));
    proc.stderr.on('data', (d) => collect(d, 'stderr'));
    proc.on('error', (e) => finish({ ok: false, output: 'spawn error: ' + (e.message || e), stdout, stderr, outputTruncated }));
    proc.on('close', (code) => {
      if (outputTruncated) return finish({ ok: false, outputTruncated: true, output: (stdout || '') + (stderr ? '\n' + stderr : '') + '\n[output truncated at ' + maxOutputBytes + ' bytes]', stdout, stderr });
      if (aborted) return finish({ ok: false, aborted: true, output: 'aborted by user', stdout, stderr });
      if (killed) return finish({ ok: false, output: 'timeout after ' + timeout + 'ms', stdout, stderr });
      const ok = code === 0;
      finish({ ok, code, output: (stdout || '') + (stderr ? '\n' + stderr : ''), stdout, stderr });
    });
    timer = setTimeout(() => { killed = true; killTree(); }, timeout);
  });
}

function sameFileIdentity(a, b) {
  if (!a || !b) return false;
  if (a.dev !== b.dev) return false;
  if (a.ino && b.ino) return a.ino === b.ino;
  return a.size === b.size && a.mtimeMs === b.mtimeMs && a.birthtimeMs === b.birthtimeMs;
}

// Read through an opened handle and verify it is the same file the path
// validation saw: closes the check-then-use swap window (POSIX by dev+ino,
// Windows by size/time identity).
function readFileVerified(target, encoding) {
  const pre = fs.statSync(target);
  const fd = fs.openSync(target, 'r');
  try {
    const post = fs.fstatSync(fd);
    if (!sameFileIdentity(pre, post)) throw new Error('file changed during path validation');
    return fs.readFileSync(fd, encoding);
  } finally { fs.closeSync(fd); }
}

function writeFileVerified(target, content, encoding) {
  let fd;
  let created = false;
  try { fd = fs.openSync(target, 'r+'); }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    fd = fs.openSync(target, 'wx'); // exclusive: fails if anything appeared in between
    created = true;
  }
  try {
    if (!created) {
      const pre = fs.statSync(target);
      const post = fs.fstatSync(fd);
      if (!sameFileIdentity(pre, post)) throw new Error('file changed during path validation');
    }
    fs.ftruncateSync(fd, 0);
    fs.writeFileSync(fd, String(content), { encoding: encoding || 'utf8' });
  } finally { fs.closeSync(fd); }
}

function insideRoots(real, roots) {
  if (!Array.isArray(roots) || roots.length === 0) return true;
  return roots.some((r) => isInside(realpathLoose(path.resolve(String(r))), real));
}

// Open a path and prove the OPENED handle is the file that was validated:
// - POSIX: the kernel's own view of the handle (/proc/self/fd, /dev/fd) is
//   authoritative, so a swap at any point before or after the check fails.
// - Windows: no fd-path equivalent exists, so the handle identity must match
//   the validated path (dev+ino, or size/time when ino is 0) and the roots are
//   re-checked. This narrows the window to two adjacent syscalls.
function openVerifiedInside(target, roots, flags) {
  const resolved = path.resolve(String(target));
  const real = realpathLoose(resolved);
  if (!insideRoots(real, roots)) {
    const err = new Error('path is outside the allowed roots: ' + target);
    err.code = 'OUTSIDE_ROOTS';
    throw err;
  }
  const fd = fs.openSync(real, flags || 'r');
  try {
    const st = fs.fstatSync(fd);
    let actual = null;
    if (process.platform !== 'win32') {
      for (const link of ['/proc/self/fd/' + fd, '/dev/fd/' + fd]) {
        try { actual = fs.readlinkSync(link); break; } catch (e) {}
      }
      if (actual) actual = actual.replace(/ \(deleted\)$/, '');
    }
    if (actual) {
      if (!insideRoots(realpathLoose(actual), roots)) throw new Error('path changed after validation (opened ' + actual + ')');
    } else {
      const post = fs.statSync(real);
      if (!sameFileIdentity(post, st)) throw new Error('file changed during path validation');
      if (!insideRoots(realpathLoose(real), roots)) throw new Error('path changed after validation');
    }
    return { fd, stat: st, real };
  } catch (e) {
    try { fs.closeSync(fd); } catch (e2) {}
    throw e;
  }
}

function readFileInside(target, roots, encoding) {
  const { fd } = openVerifiedInside(target, roots, 'r');
  try { return fs.readFileSync(fd, encoding); } finally { fs.closeSync(fd); }
}

function writeFileInside(target, roots, content, encoding) {
  let fd;
  try {
    fd = openVerifiedInside(target, roots, 'r+').fd;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    // Creating a new file: 'wx' refuses anything that appeared in between.
    const real = realpathLoose(path.resolve(String(target)));
    if (!insideRoots(real, roots)) throw new Error('path is outside the allowed roots: ' + target);
    fd = fs.openSync(real, 'wx');
  }
  try {
    fs.ftruncateSync(fd, 0);
    fs.writeFileSync(fd, String(content), { encoding: encoding || 'utf8' });
  } finally { fs.closeSync(fd); }
}

function copyFileInside(src, roots, dest) {
  const { fd } = openVerifiedInside(src, roots, 'r');
  const out = fs.openSync(dest, 'w');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let pos = 0;
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, pos)) > 0) {
      fs.writeSync(out, buf, 0, n);
      pos += n;
    }
  } finally {
    try { fs.closeSync(out); } catch (e) {}
    fs.closeSync(fd);
  }
}

function isDangerousCmd(cmd) {
  if (typeof cmd !== 'string') return true;
  const bad = [
    /\brm\s+(?:-[a-z]*r[a-z]*\s+)+/i, // rm -r, rm -rf, rm -fr
    /\bdel\s+\/[sqf]/i,
    /\brmdir\b/i,
    /\brd\s+(?:\/s\b|\/q\b)/i,
    /\berase\s+/i,
    /(?:^|[;&|]\s*)format(?:\.com)?\s+(?:[a-z]:|\/)/i,
    /\bmkfs\b/i,
    /:\(\)\s*\{/,
    /\bshutdown\b/i,
    /\breboot\b/i,
    /\bremove-item\b/i,
    /\bfind\b[^\n]*\s-delete\b/i,
    /\bchmod\s+(?:-R\s+)?(?:[0-7]*777|a\+rwx|w\+x)\b/i,
    /\bgit\s+(?:reset\s+--hard|clean\s+-[a-z]*f|checkout\s+--\s|restore\s+--worktree)\b/i,
    /\bdocker\s+(?:rm|container\s+rm|image\s+prune|system\s+prune|volume\s+prune)\b/i,
    /(?:curl|wget|iwr|invoke-webrequest)[^|\n]*\|\s*(?:bash|sh|pwsh|powershell|iex)\b/i,
  ];
  return bad.some((r) => r.test(cmd));
}

module.exports = { safePath, realpathLoose, isInside, runProcess, isDangerousCmd, sameFileIdentity, readFileVerified, writeFileVerified, insideRoots, openVerifiedInside, readFileInside, writeFileInside, copyFileInside };
