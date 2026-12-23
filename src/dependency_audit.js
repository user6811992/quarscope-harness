// src/dependency_audit.js
// Read-only dependency audit. npm uses `npm audit --package-lock-only`;
// pip pinned requirements and Cargo.lock use OSV. This module never installs or
// modifies a project.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const security = require('./core/security');

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

// The audited project is untrusted: do not hand npm the harness's credentials.
const ENV_ALLOW = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'LANG', 'LC_ALL', 'SHELL', 'TERM', 'PWD', 'USER', 'USERNAME', 'LOGNAME']);
function auditEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (ENV_ALLOW.has(k.toUpperCase())) env[k] = v;
  }
  return Object.assign(env, {
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'true',
  });
}

// On Windows npm is a .cmd shim, so `cmd /c npm` used to be required - but cmd
// resolves `npm` from the project cwd first, letting a committed npm.cmd run.
// Resolve the real npm CLI script from the node installation or from absolute
// PATH entries that are outside the project, and run it with node directly.
function findNpmCli(projectRoot) {
  const root = path.resolve(projectRoot || '.');
  const candidates = [path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')];
  for (const d of String(process.env.PATH || '').split(path.delimiter)) {
    if (!d || !path.isAbsolute(d)) continue;
    candidates.push(path.join(d, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  }
  for (const c of candidates) {
    try {
      if (!fs.statSync(c).isFile()) continue;
      const real = security.realpathLoose(c);
      if (security.isInside(root, real)) continue;
      return real;
    } catch (e) { /* keep looking */ }
  }
  return null;
}

const SEVERITIES = ['low', 'moderate', 'high', 'critical'];

function parseNpmAuditJson(input) {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch (e) { return { ok: false, error: 'invalid npm audit JSON: ' + e.message }; }
  }
  if (!data || typeof data !== 'object') return { ok: false, error: 'unexpected npm audit payload' };

  const vulnerabilities = [];
  if (data.vulnerabilities && typeof data.vulnerabilities === 'object') {
    for (const [name, v] of Object.entries(data.vulnerabilities)) {
      if (!v || typeof v !== 'object') continue;
      const via = Array.isArray(v.via) ? v.via : [];
      vulnerabilities.push({
        name,
        severity: v.severity || 'unknown',
        isDirect: Boolean(v.isDirect),
        range: v.range,
        fixAvailable: v.fixAvailable,
        url: v.url || (via[0] && (via[0].url || via[0].title)) || null,
        via: via.map((x) => (typeof x === 'string' ? { title: x } : {
          title: x.title || x.name || 'advisory',
          url: x.url || null,
          severity: x.severity || null,
        })),
      });
    }
  } else if (data.advisories && typeof data.advisories === 'object') {
    const seen = new Set();
    for (const [id, a] of Object.entries(data.advisories)) {
      if (!a || typeof a !== 'object') continue;
      const name = a.module || a.name;
      if (!name || seen.has(name)) continue;
      seen.add(name);
      vulnerabilities.push({
        name,
        severity: a.severity || 'unknown',
        isDirect: false,
        range: a.vulnerable_versions,
        fixAvailable: a.patched_versions ? '>=' + a.patched_versions : 'unknown',
        url: a.url || null,
        via: [{ title: a.title || ('advisory ' + id), url: a.url || null }],
      });
    }
  }

  const counts = { low: 0, moderate: 0, high: 0, critical: 0, unknown: 0 };
  for (const v of vulnerabilities) counts[v.severity] = (counts[v.severity] || 0) + 1;
  return {
    ok: true,
    ecosystem: 'npm',
    vulnerabilities,
    counts,
    total: vulnerabilities.length,
    metadata: data.metadata || null,
  };
}

function runNpm(args, opts) {
  return new Promise((resolve, reject) => {
    let cmd = npmCmd;
    let argv = args;
    if (process.platform === 'win32') {
      const cli = findNpmCli(opts.root);
      if (!cli) return reject(new Error('npm CLI not found outside the project directory'));
      cmd = process.execPath;
      argv = [cli, ...args];
    }
    const child = spawn(cmd, argv, {
      cwd: opts.root,
      timeout: opts.timeout,
      env: auditEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ stdout, stderr, code }));
  });
}

function auditNpmProject(projectRoot, opts) {
  opts = opts || {};
  const root = path.resolve(projectRoot || process.cwd());
  if (!fs.existsSync(path.join(root, 'package.json'))) {
    return Promise.resolve({ ok: false, error: 'no package.json in ' + root });
  }
  const hasLock = fs.existsSync(path.join(root, 'package-lock.json')) || fs.existsSync(path.join(root, 'npm-shrinkwrap.json'));
  const args = ['audit', '--json'];
  if (hasLock && opts.packageLockOnly !== false) args.push('--package-lock-only');

  return runNpm(args, { root, timeout: opts.timeout || 120000 }).then(({ stdout, stderr, code }) => {
    const parsed = parseNpmAuditJson(stdout);
    if (!parsed.ok) {
      return { ok: false, error: stderr || stdout || 'npm audit failed', ecosystem: 'npm', root };
    }
    return Object.assign({}, parsed, {
      ok: true,
      root,
      exitCode: code,
      stderr: String(stderr || '').slice(0, 2000),
    });
  }, (e) => ({ ok: false, error: String(e.message || e), ecosystem: 'npm', root }));
}


const OSV_URL = 'https://api.osv.dev/v1/querybatch';

function parseRequirements(text) {
  const pinned = [];
  const skipped = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line) continue;
    if (line.startsWith('-')) {
      skipped.push({ raw: line, reason: 'pip option/included file not parsed' });
      continue;
    }
    const main = line.split(';')[0].trim();
    const m = /^([A-Za-z0-9._-]+)\s*(?:\[[^\]]*\])?\s*(?:===|==)\s*([^\s;]+)$/.exec(main);
    if (m) {
      pinned.push({ name: m[1], version: m[2], raw: line });
      continue;
    }
    skipped.push({ raw: line, reason: 'range/unpinned or unsupported specifier; OSV needs an exact version' });
  }
  return { pinned, skipped };
}

function parseCargoLock(text) {
  const packages = [];
  for (const block of String(text || '').split(/\[\[package\]\]/).slice(1)) {
    const name = /^\s*name\s*=\s*"([^"]*)"/m.exec(block);
    const version = /^\s*version\s*=\s*"([^"]*)"/m.exec(block);
    if (name && version) packages.push({ name: name[1], version: version[1] });
  }
  return packages;
}

async function osvQuery(packages, opts) {
  opts = opts || {};
  const results = [];
  for (let i = 0; i < packages.length; i += 200) {
    const chunk = packages.slice(i, i + 200);
    const body = {
      queries: chunk.map((p) => ({ package: { name: p.name, ecosystem: p.ecosystem }, version: p.version })),
    };
    const res = await fetch(OSV_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeout || 30000),
    });
    if (!res.ok) throw new Error('OSV query failed HTTP ' + res.status);
    const data = await res.json();
    const chunkResults = data.results || [];
    chunk.forEach((p, idx) => {
      const r = chunkResults[idx];
      results.push({ package: p, vulns: r && r.vulns ? r.vulns : [] });
    });
    if (data.next_page_token) throw new Error('OSV pagination is not supported; split the lockfile or query fewer packages');
  }
  return results;
}

function osvSeverity(v) {
  const s = v && v.database_specific && v.database_specific.severity;
  if (!s) return 'unknown';
  const t = String(s).toLowerCase();
  return ['low', 'moderate', 'high', 'critical'].includes(t) ? t : 'unknown';
}

async function auditPackages(packages, opts) {
  opts = opts || {};
  if (!packages.length) return { ok: false, error: 'no packages to audit' };
  const byEcosystem = new Map();
  for (const p of packages) {
    if (!byEcosystem.has(p.ecosystem)) byEcosystem.set(p.ecosystem, []);
    byEcosystem.get(p.ecosystem).push(p);
  }
  const vulnerabilities = [];
  const ecosystems = [];
  for (const [ecosystem, group] of byEcosystem) {
    ecosystems.push(ecosystem);
    const results = await osvQuery(group, opts);
    for (const { package: p, vulns } of results) {
      for (const v of vulns) {
        const fixed = new Set();
        for (const a of v.affected || []) {
          if (a.package && a.package.name && a.package.name.toLowerCase() !== p.name.toLowerCase()) continue;
          for (const r of a.ranges || []) {
            for (const e of r.events || []) if (e.fixed) fixed.add(e.fixed);
          }
        }
        vulnerabilities.push({
          package: p.name,
          version: p.version,
          ecosystem,
          id: v.id,
          aliases: v.aliases || [],
          summary: v.summary || '',
          fixed: Array.from(fixed),
          url: (v.references && v.references[0] && v.references[0].url) || ('https://osv.dev/vulnerability/' + v.id),
          severity: osvSeverity(v),
        });
      }
    }
  }
  const counts = { low: 0, moderate: 0, high: 0, critical: 0, unknown: 0 };
  for (const v of vulnerabilities) counts[v.severity] = (counts[v.severity] || 0) + 1;
  return {
    ok: true,
    ecosystem: ecosystems.join(','),
    packages: packages.length,
    vulnerabilities,
    counts,
    total: vulnerabilities.length,
    source: 'osv',
  };
}



function parseTomlPackages(text) {
  const packages = [];
  for (const block of String(text || '').split(/\[\[package\]\]/).slice(1)) {
    const name = /^\s*name\s*=\s*"([^"]*)"/m.exec(block);
    const version = /^\s*version\s*=\s*"([^"]*)"/m.exec(block);
    if (name && version) packages.push({ name: name[1], version: version[1] });
  }
  return packages;
}

function extractTomlStrings(body) {
  const out = [];
  let quote = null;
  let escaped = false;
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      if (escaped) { cur += ch; escaped = false; }
      else if (ch === '\\') escaped = true;
      else if (ch === quote) { out.push(cur); cur = ''; quote = null; }
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch; cur = '';
    } else if (ch === '#' ) {
      while (i < body.length && body[i] !== '\n') i++;
    } else if (ch === ',' || /\s/.test(ch)) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function extractTomlArray(text, key) {
  const re = new RegExp('^\\s*' + key + '\\s*=\\s*', 'm');
  const m = re.exec(text);
  if (!m) return null;
  const start = m.index + m[0].length;
  if (text[start] !== '[') return null;
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return extractTomlStrings(text.slice(start + 1, i));
    }
  }
  return null;
}


function parsePyprojectDependencies(text) {
  const lines = String(text || '').split(/\r?\n/);
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*\[project\]\s*$/.test(lines[i])) { start = i; continue; }
    if (start >= 0 && /^\s*\[[^\]]*\]\s*$/.test(lines[i])) { end = i; break; }
  }
  if (start < 0) return { pinned: [], skipped: [] };
  const section = lines.slice(start, end).join('\n');
  const deps = extractTomlArray(section, 'dependencies');
  if (!deps) return { pinned: [], skipped: [] };
  return parseRequirements(deps.join('\n'));
}

async function auditPipProject(root, opts) {
  const lockFile = ['poetry.lock', 'uv.lock'].find((f) => fs.existsSync(path.join(root, f)));
  if (lockFile) {
    const packages = parseTomlPackages(fs.readFileSync(path.join(root, lockFile), 'utf8'));
    if (!packages.length) return { ok: false, ecosystem: 'pip', error: 'no packages parsed from ' + lockFile };
    const r = await auditPackages(packages.map((p) => ({ name: p.name, version: p.version, ecosystem: 'PyPI' })), opts);
    if (!r.ok) return r;
    return Object.assign({}, r, { root, sourceFile: lockFile });
  }

  if (fs.existsSync(path.join(root, 'pyproject.toml'))) {
    const { pinned, skipped } = parsePyprojectDependencies(fs.readFileSync(path.join(root, 'pyproject.toml'), 'utf8'));
    if (!pinned.length) {
      return { ok: false, ecosystem: 'pip', error: 'no pinned dependencies found in pyproject.toml' + (skipped.length ? '; skipped: ' + skipped.length : ''), skipped };
    }
    const r = await auditPackages(pinned.map((p) => ({ name: p.name, version: p.version, ecosystem: 'PyPI' })), opts);
    if (!r.ok) return r;
    return Object.assign({}, r, { root, sourceFile: 'pyproject.toml', skipped });
  }

  const reqFiles = fs.existsSync(path.join(root, 'requirements.txt'))
    ? ['requirements.txt']
    : fs.readdirSync(root).filter((f) => /^requirements.*\.txt$/i.test(f)).sort();
  if (!reqFiles.length) {
    return { ok: false, ecosystem: 'pip', error: 'no requirements.txt or supported pip lockfile/pyproject found in ' + root };
  }
  const file = reqFiles[0];
  const { pinned, skipped } = parseRequirements(fs.readFileSync(path.join(root, file), 'utf8'));
  if (!pinned.length) {
    return { ok: false, ecosystem: 'pip', error: 'no pinned requirements found in ' + file + (skipped.length ? '; skipped: ' + skipped.length : ''), skipped };
  }
  const r = await auditPackages(pinned.map((p) => ({ name: p.name, version: p.version, ecosystem: 'PyPI' })), opts);
  if (!r.ok) return r;
  return Object.assign({}, r, { root, sourceFile: file, skipped });
}

async function auditCargoProject(root, opts) {
  const file = path.join(root, 'Cargo.lock');
  if (!fs.existsSync(file)) return { ok: false, ecosystem: 'cargo', error: 'no Cargo.lock in ' + root };
  const packages = parseCargoLock(fs.readFileSync(file, 'utf8'));
  if (!packages.length) return { ok: false, ecosystem: 'cargo', error: 'no packages parsed from Cargo.lock' };
  const r = await auditPackages(packages.map((p) => ({ name: p.name, version: p.version, ecosystem: 'crates.io' })), opts);
  if (!r.ok) return r;
  return Object.assign({}, r, { root, sourceFile: 'Cargo.lock' });
}

function auditProject(projectRoot, opts) {
  opts = opts || {};
  const root = path.resolve(projectRoot || process.cwd());
  const hasPackageJson = fs.existsSync(path.join(root, 'package.json'));
  const hasNpmLock = fs.existsSync(path.join(root, 'package-lock.json')) || fs.existsSync(path.join(root, 'npm-shrinkwrap.json'));
  if (hasPackageJson && hasNpmLock) return auditNpmProject(root, opts);
  if (fs.existsSync(path.join(root, 'Cargo.lock'))) return auditCargoProject(root, opts);
  if (fs.existsSync(path.join(root, 'requirements.txt')) ||
      fs.readdirSync(root).some((f) => /^requirements.*\.txt$/i.test(f)) ||
      fs.existsSync(path.join(root, 'pyproject.toml')) ||
      fs.existsSync(path.join(root, 'poetry.lock')) ||
      fs.existsSync(path.join(root, 'uv.lock'))) {
    return auditPipProject(root, opts);
  }
  return Promise.resolve({ ok: false, error: 'no supported lockfile (npm, Cargo.lock, or requirements.txt) found in ' + root });
}

module.exports = { SEVERITIES, parseNpmAuditJson, auditNpmProject, parseRequirements, parseCargoLock, parseTomlPackages, parsePyprojectDependencies, extractTomlArray, extractTomlStrings, auditPackages, auditPipProject, auditCargoProject, auditProject };