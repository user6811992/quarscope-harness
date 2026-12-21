// src/dependency_audit.js
// Read-only dependency audit. npm uses `npm audit --package-lock-only`;
// pip pinned requirements and Cargo.lock use OSV. This module never installs or
// modifies a project.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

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
    const child = spawn(process.platform === 'win32' ? 'cmd' : npmCmd, process.platform === 'win32' ? ['/c', 'npm', ...args] : args, {
      cwd: opts.root,
      timeout: opts.timeout,
      env: Object.assign({}, process.env, {
        npm_config_update_notifier: 'false',
        npm_config_fund: 'false',
        npm_config_audit: 'true',
      }),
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
  return s ? String(s).toLowerCase() : 'unknown';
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

async function auditPipProject(root, opts) {
  const reqFiles = fs.existsSync(path.join(root, 'requirements.txt'))
    ? ['requirements.txt']
    : fs.readdirSync(root).filter((f) => /^requirements.*\.txt$/i.test(f)).sort();
  if (!reqFiles.length) {
    return { ok: false, ecosystem: 'pip', error: 'no requirements.txt found; pyproject/poetry/uv lock parsing is not wired yet' };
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

module.exports = { SEVERITIES, parseNpmAuditJson, auditNpmProject, parseRequirements, parseCargoLock, auditPackages, auditPipProject, auditCargoProject, auditProject };