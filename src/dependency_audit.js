// src/dependency_audit.js
// Read-only dependency audit. npm is implemented through `npm audit
// --package-lock-only`; pip/cargo lockfiles are reported as unsupported until
// their auditors are wired in. This module never installs or modifies a project.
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

function auditProject(projectRoot, opts) {
  opts = opts || {};
  const root = path.resolve(projectRoot || process.cwd());
  const hasPackageJson = fs.existsSync(path.join(root, 'package.json'));
  const hasNpmLock = fs.existsSync(path.join(root, 'package-lock.json')) || fs.existsSync(path.join(root, 'npm-shrinkwrap.json'));
  if (hasPackageJson && hasNpmLock) return auditNpmProject(root, opts);
  if (fs.existsSync(path.join(root, 'poetry.lock')) ||
      fs.existsSync(path.join(root, 'pyproject.toml')) ||
      fs.existsSync(path.join(root, 'requirements.txt'))) {
    return Promise.resolve({ ok: false, ecosystem: 'pip', error: 'pip lockfile/requirements audit is not wired yet; use pip-audit/OSV next' });
  }
  if (fs.existsSync(path.join(root, 'Cargo.lock'))) {
    return Promise.resolve({ ok: false, ecosystem: 'cargo', error: 'cargo audit is not wired yet' });
  }
  return Promise.resolve({ ok: false, error: 'no supported lockfile (npm package-lock/npm-shrinkwrap) found in ' + root });
}

module.exports = { SEVERITIES, parseNpmAuditJson, auditNpmProject, auditProject };