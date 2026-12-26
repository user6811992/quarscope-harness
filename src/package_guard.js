// src/package_guard.js
// Advisory supply-chain policy check for install commands: static policy check
// for `npm install` / `pip install` / `cargo add`, plus a post-install audit helper.
// Never executes anything itself; callers must apply the returned decision.
const fs = require('fs');
const path = require('path');
const { auditProject } = require('./dependency_audit');
const BUILTIN_DENY = [
  'event-stream',        // historical supply-chain incident
  'flatmap-stream',
  'crossenv',
  'd3.js',
  'ffmpeg.js',
  'gatsby-plugin-feed',
  'eslint-scope-3.7.2',
  'http-proxy-middleware@0.18', // compromised release
  'ua-parser-js@0.7.29',
  'coa@2.0.3',
  'rc@1.2.8',
];
const SUSPICIOUS_NAME = /(^|[-_.])(test|malware|backdoor|hack|payload)([-_.]|$)/i;
const TYPOSQUAT_TARGETS = ['react', 'express', 'lodash', 'axios', 'chalk', 'debug', 'typescript', 'webpack', 'eslint', 'prettier', 'vite', 'next', 'vue', 'angular', 'moment', 'request', 'socket.io'];

// Damerau-Levenshtein (adjacent transposition costs 1) — catches `experss`.
function levenshtein(a, b) {
  const m = a.length; const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const d = Array.from({ length: m + 1 }, (_, i) => { const row = new Array(n + 1).fill(0); row[0] = i; return row; });
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[m][n];
}

function parseNpmLike(tokens, out) {
  // Remove global flags (tokens starting with -) before parsing package args
  const filtered = tokens.split(/\s+/).filter((tok) => !tok.startsWith('-'));
  for (const tok of filtered) {
    const name = tok.startsWith('@') ? tok.split('@').slice(0, 2).join('@') : tok.split('@')[0];
    const version = tok.includes('@') && !tok.startsWith('@') ? tok.split('@')[1] : (tok.startsWith('@') ? tok.split('@')[2] : null);
    if (name) out.push({ manager: 'npm', name, version: version || null, raw: tok });
  }
}

function parsePackages(command) {
  const cmd = String(command || '');
  const out = [];
  // The leading boundary matters: without it, "pnpm add" matches as "npm add".
  const npm = /(?:^|[\s;&|])npm\s+(?:i|install|add)\s+([^&|;]+)/i.exec(cmd);
  if (npm) parseNpmLike(npm[1], out);
  const alt = /(?:^|[\s;&|])(?:yarn|pnpm|bun)\s+(?:add|install|i)\s+([^&|;]+)/i.exec(cmd);
  if (alt) parseNpmLike(alt[1], out);
  // npx/bunx and <pm> exec/dlx download and run a package too.
  const npx = /(?:^|[\s;&|])(?:npx|bunx)\s+([^&|;]+)/i.exec(cmd);
  if (npx) parseNpmLike(npx[1], out);
  const dlx = /(?:^|[\s;&|])(?:npm|pnpm|yarn)\s+(?:exec|dlx)\s+([^&|;]+)/i.exec(cmd);
  if (dlx) parseNpmLike(dlx[1], out);
  const pip = /(?:^|[\s;&|])(?:pip3?|uv\s+pip)\s+install\s+([^&|;]+)/i.exec(cmd);
  if (pip) {
    for (const tok of pip[1].split(/\s+/)) {
      if (!tok || tok.startsWith('-')) continue;
      const parts = tok.split(/(==|>=|<=|~=)/);
      out.push({
        manager: 'pip',
        name: parts[0],
        version: parts[2] || null,
        operator: parts[1] || null,
        raw: tok,
      });
    }
  }
  const cargo = /cargo\s+add\s+([^&|;]+)/i.exec(cmd);
  if (cargo) {
    for (const tok of cargo[1].split(/\s+/)) {
      if (!tok || tok.startsWith('-')) continue;
      out.push({ manager: 'cargo', name: tok.split('@')[0], version: tok.includes('@') ? tok.split('@')[1] : null, raw: tok });
    }
  }
  return out;
}

function isPluralOf(candidate, target) {
  // `requests` is a real package; only treat a trailing -s as a typo when the
  // singular form is an exact target and the candidate is otherwise identical.
  return candidate.length === target.length + 1 && candidate.endsWith('s') && candidate.slice(0, -1) === target;
}

function isPinnedVersion(pkg) {
  const manager = pkg.manager || 'npm';
  if (manager === 'pip') {
    return pkg.operator === '==' && /^\d+(?:\.\d+)*(?:[a-zA-Z0-9.+*-]*)$/.test(String(pkg.version || ''));
  }
  if (manager === 'npm') {
    const v = String(pkg.version || '').trim();
    if (!v) return false;
    if (/^(latest|next|beta|canary|rc|dev|exp)$/i.test(v)) return false;
    if (/^[<>=~^]/.test(v)) return false;
    return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(v);
  }
  // Cargo version requirements are out of scope for this heuristic; preserve
  // the prior behavior of allowing any non-empty version string.
  return Boolean(pkg.version);
}

function checkPackage(pkg) {
  const reasons = [];
  const name = String(pkg.name || '');
  const lower = name.toLowerCase();
  if (BUILTIN_DENY.some((d) => lower === d.split('@')[0] || (d.includes('@') && lower + '@' + (pkg.version || '') === d))) reasons.push('known malicious/compromised package');
  if (SUSPICIOUS_NAME.test(lower)) reasons.push('package name matches a suspicious pattern');
  for (const target of TYPOSQUAT_TARGETS) {
    if (lower !== target && !isPluralOf(lower, target) && levenshtein(lower, target) === 1) reasons.push('possible typosquat of "' + target + '"');
  }
  if (/^[a-z0-9]{1,2}$/.test(lower)) reasons.push('single/double-character package name (high squatting risk)');
  if (!isPinnedVersion(pkg)) reasons.push('unpinned version (supply-chain drift risk)');
  return { package: pkg, allowed: reasons.length === 0, reasons };
}

function checkCommand(command, opts) {
  opts = opts || {};
  const segments = String(command || '').split(/\s*(?:&&|\|\||[;|])\s*/);
  const pkgs = [];
  for (const segment of segments) {
    for (const pkg of parsePackages(segment)) pkgs.push(pkg);
  }
  const results = pkgs.map(checkPackage);
  const denied = results.filter((r) => !r.allowed);
  // Pinned names can still be pulled from an attacker registry or config file.
  const INSTALL = /(?:^|[\s;&|])(?:npm|yarn|pnpm|bun|pip3?|uv|cargo)\b[^\n]*\b(?:install|add|i|ci)\b/i;
  const REDIRECT = /(?:^|\s)(?:--registry|--index-url|--extra-index-url|--userconfig|--globalconfig|--prefix|--target|-i)(?:=|\s)/i;
  const redirected = segments.filter((s) => INSTALL.test(s) && REDIRECT.test(s));
  // `npm install` / `npm ci` with no package arguments install from whatever
  // manifest/lockfile happens to be present - no pinned review possible.
  const bareInstall = segments.filter((seg) => {
    const m = /(?:^|[\s;&|])(?:npm|yarn|pnpm|bun)\s+(?:install|i|ci)\b(.*)$/i.exec(seg);
    if (!m) return false;
    return !m[1].split(/\s+/).some((tok) => tok && !tok.startsWith('-'));
  });
  return {
    command,
    packages: results,
    decision: (denied.length || redirected.length || bareInstall.length) ? 'deny' : (results.length ? 'allow' : 'not-an-install'),
    reasons: denied.flatMap((d) => d.reasons)
      .concat(redirected.map((s) => 'install redirects registry/config: ' + s.trim().slice(0, 120)))
      .concat(bareInstall.map((s) => 'install has no pinned package arguments: ' + s.trim().slice(0, 120))),
    opts: { strict: Boolean(opts.strict) },
  };
}

// Post-install audit: delegate to the dependency auditor, which uses npm audit
// / OSV for npm, Cargo, pip and pyproject lockfiles. Never runs installs.
async function auditLockfile(lockPath, opts) {
  const resolved = path.resolve(lockPath);
  let root = path.dirname(resolved);
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(root, 'package.json')) ||
        fs.existsSync(path.join(root, 'Cargo.lock')) ||
        fs.existsSync(path.join(root, 'requirements.txt')) ||
        fs.existsSync(path.join(root, 'pyproject.toml'))) break;
    const parent = path.dirname(root);
    if (parent === root) break;
    root = parent;
  }
  const r = await auditProject(root, opts);
  return Object.assign({}, r, { lockPath: resolved, root });
}

module.exports = { BUILTIN_DENY, parsePackages, checkPackage, checkCommand, auditLockfile, levenshtein };
