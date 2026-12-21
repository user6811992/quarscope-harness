// Opt-in dependency-audit gate for coding tools. Disabled by default; when
// enabled, a supported lockfile is audited before run_command/run_python and
// executions are denied if a finding reaches the threshold. Audit failures are
// denied (fail closed), while a project with no supported lockfile is skipped.
const fs = require('fs');
const path = require('path');
const audit = require('./dependency_audit');

const RANK = { none: 0, low: 1, moderate: 2, high: 3, critical: 4 };

function truthyEnv(name) {
  return ['1', 'true', 'yes', 'on'].includes(String(process.env[name] || '').toLowerCase());
}

function isEnabled(opts) {
  if (opts && opts.enforce === false) return false;
  if (opts && opts.enforce === true) return true;
  return truthyEnv('QUARSCOPE_AUDIT_ENFORCE');
}

function failOn(opts) {
  const value = (opts && opts.failOn) || process.env.QUARSCOPE_AUDIT_FAIL_ON || 'high';
  return String(value).toLowerCase();
}

function isValidFailOn(value) {
  return value === 'any' || Object.prototype.hasOwnProperty.call(RANK, value);
}

function hasSupportedProject(root) {
  if (fs.existsSync(path.join(root, 'package-lock.json')) || fs.existsSync(path.join(root, 'npm-shrinkwrap.json'))) {
    return fs.existsSync(path.join(root, 'package.json'));
  }
  if (fs.existsSync(path.join(root, 'Cargo.lock'))) return true;
  if (fs.existsSync(path.join(root, 'requirements.txt')) ||
      fs.readdirSync(root).some((f) => /^requirements.*\.txt$/i.test(f))) return true;
  if (fs.existsSync(path.join(root, 'pyproject.toml')) ||
      fs.existsSync(path.join(root, 'poetry.lock')) ||
      fs.existsSync(path.join(root, 'uv.lock'))) return true;
  return false;
}

function hasSupportedProjectSafe(root) {
  try {
    return hasSupportedProject(root);
  } catch (e) {
    return false;
  }
}

function isBlocking(result, threshold) {
  if (!result || !result.ok) return true;
  if (threshold === 'any') return result.total > 0;
  const rank = RANK[threshold];
  if (!rank) return false;
  return result.vulnerabilities.some((v) => (RANK[v.severity] || 0) >= rank);
}

function describeFinding(v) {
  const name = v.package || v.name || '(unknown package)';
  const version = v.version || v.range || '';
  return `${v.severity || 'unknown'} ${name}${version ? '@' + version : ''}${v.id ? ' ' + v.id : ''}`;
}

async function checkProject(projectRoot, opts) {
  opts = opts || {};
  if (!isEnabled(opts)) return { enabled: false, ok: true, skipped: true };

  const root = path.resolve(projectRoot || process.cwd());
  if (!fs.existsSync(root)) return { enabled: true, ok: false, root, error: 'project root does not exist: ' + root };
  const threshold = failOn(opts);
  if (!isValidFailOn(threshold)) {
    return { enabled: true, ok: false, root, failOn: threshold, error: 'invalid QUARSCOPE_AUDIT_FAIL_ON value: ' + threshold };
  }
  if (!hasSupportedProjectSafe(root)) {
    return { enabled: true, ok: true, skipped: true, root, reason: 'no supported lockfile' };
  }

  const auditProject = opts.auditProject || audit.auditProject;
  let result;
  try {
    result = await auditProject(root, { timeout: opts.timeout || 120000 });
  } catch (e) {
    result = { ok: false, error: e && e.message ? e.message : String(e) };
  }
  if (!result.ok) {
    return { enabled: true, ok: false, root, failOn: threshold, error: result.error || 'audit failed' };
  }
  const rank = RANK[threshold];
  const blocking = result.vulnerabilities.filter((v) => threshold === 'any' || (RANK[v.severity] || 0) >= rank);
  return {
    enabled: true,
    ok: blocking.length === 0,
    root,
    failOn: threshold,
    audit: result,
    blocking,
  };
}

module.exports = { RANK, isEnabled, failOn, hasSupportedProject, isBlocking, checkProject, describeFinding };