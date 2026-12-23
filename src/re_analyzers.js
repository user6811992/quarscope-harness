// src/re_analyzers.js
// Optional external analyzer adapters for QuarScope RE (Wave 3B).
// User-installed binaries only: no bundled tools, no network calls, explicit
// confirmation required, fixed argument templates (no shell), output/time caps.
const fs = require('fs');
const os = require('os');
const path = require('path');
const security = require('./core/security');
const { spawnSync } = require('child_process');

const ADAPTERS = {
  yara: {
    name: 'yara',
    description: 'YARA/YARA-X rule scan (user-supplied local rule file)',
    binEnv: 'QUARSCOPE_YARA_BIN',
    candidates: ['yara-x', 'yr', 'yara'],
    requiresRules: true,
    allowStatus1: true,
    args: (sample, opts) => [opts.rules, sample],
    parse: (out) => out.trim(),
  },
  die: {
    name: 'die',
    description: 'Detect It Easy (diec) file identification in JSON',
    binEnv: 'QUARSCOPE_DIE_BIN',
    candidates: ['diec', 'die'],
    args: (sample) => ['-j', sample],
    parse: (out) => { try { return JSON.parse(out); } catch (e) { return out.trim(); } },
  },
  capa: {
    name: 'capa',
    description: 'Mandiant capa capability matching in JSON',
    binEnv: 'QUARSCOPE_CAPA_BIN',
    candidates: ['capa'],
    args: (sample) => ['-j', sample],
    parse: (out) => { try { return JSON.parse(out); } catch (e) { return out.trim(); } },
  },
  olevba: {
    name: 'olevba',
    description: 'oletools olevba macro scan for Office/OLE files',
    binEnv: 'QUARSCOPE_OLEVBA_BIN',
    candidates: ['olevba'],
    args: (sample) => [sample],
    parse: (out) => out.trim(),
  },
};

function adapterInfo(name) { return ADAPTERS[name] || null; }

// Analyzer binaries are user-installed and possibly untrusted, so drop every
// variable that commonly carries a credential (not just *TOKEN/*API_KEY).
const SECRET_ENV_RE = /(TOKEN|SECRET|PASSWORD|PASSWD|PASS$|API_?KEY|_KEY($|_)|CREDENTIAL|PRIVATE|AUTH|SESSION|COOKIE|VAULT|NETRC|KUBECONFIG)/i;

function safeEnv() {
  const out = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (SECRET_ENV_RE.test(k)) continue;
    out[k] = v;
  }
  out.NO_COLOR = '1';
  return out;
}

function resolveBinary(adapter, opts, deps) {
  opts = opts || {};
  const envPath = opts.binary || (adapter.binEnv ? process.env[adapter.binEnv] : '');
  if (envPath) {
    try { if (fs.statSync(envPath).isFile()) return path.resolve(envPath); } catch (e) {}
    return null;
  }
  const which = process.platform === 'win32' ? 'where' : 'which';
  const spawn = (deps && deps.spawnSync) || spawnSync;
  // `where` searches the working directory before PATH on Windows, so run it
  // from the temp dir and reject any hit inside the (untrusted) project cwd.
  const projectRoot = path.resolve(process.cwd());
  const searchDir = os.tmpdir();
  for (const c of adapter.candidates) {
    try {
      const r = spawn(which, [c], { encoding: 'utf8', timeout: 3000, windowsHide: true, shell: false, cwd: searchDir });
      if (!r || r.status !== 0) continue;
      const lines = String(r.stdout || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      for (const line of lines) {
        let st;
        try { st = fs.statSync(line); } catch (e) { continue; }
        if (!st.isFile()) continue;
        const real = security.realpathLoose(line);
        if (security.isInside(projectRoot, real)) continue;
        return real;
      }
    } catch (e) {}
  }
  return null;
}

function listAdapters(deps) {
  const out = [];
  for (const a of Object.values(ADAPTERS)) {
    const bin = resolveBinary(a, {}, deps);
    out.push({
      name: a.name, description: a.description, available: !!bin, requiresRules: !!a.requiresRules,
      env: a.binEnv, candidates: a.candidates.slice(), binary: bin ? path.basename(bin) : null,
    });
  }
  return out;
}

function sanitizeDeep(value, replacements, depth) {
  if (depth > 8) return '[truncated]';
  if (typeof value === 'string') {
    let s = value;
    for (const [from, to] of replacements) if (from && from.length > 1) s = s.split(from).join(to);
    return s.length > 8000 ? s.slice(0, 8000) + ' ... [truncated]' : s;
  }
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => sanitizeDeep(v, replacements, depth + 1));
  if (value && typeof value === 'object') {
    const o = {};
    let n = 0;
    for (const [k, v] of Object.entries(value)) {
      if (n++ >= 200) break;
      o[k] = sanitizeDeep(v, replacements, depth + 1);
    }
    return o;
  }
  return value;
}

function runAdapter(name, samplePath, opts, deps) {
  opts = opts || {};
  const adapter = adapterInfo(name);
  if (!adapter) return { ok: false, started: false, code: 'UNKNOWN_ANALYZER', error: 'unknown analyzer: ' + name };
  if (opts.confirmed !== true) {
    return { ok: false, started: false, code: 'CONFIRMATION_REQUIRED', error: 'explicit confirmation required (confirmed: true)' };
  }
  if (!samplePath || typeof samplePath !== 'string') return { ok: false, started: false, code: 'SAMPLE_REQUIRED', error: 'sample path is required' };
  const absSample = path.resolve(samplePath);
  let st;
  try { st = fs.statSync(absSample); } catch (e) { return { ok: false, started: false, code: 'SAMPLE_NOT_FOUND', error: 'sample not found' }; }
  if (!st.isFile()) return { ok: false, started: false, code: 'SAMPLE_NOT_FOUND', error: 'sample is not a file' };
  let rulesAbs = null;
  if (adapter.requiresRules) {
    if (!opts.rules || typeof opts.rules !== 'string') {
      return { ok: false, started: false, code: 'RULES_REQUIRED', error: 'local rules file is required for ' + name };
    }
    rulesAbs = path.resolve(opts.rules);
    try { if (!fs.statSync(rulesAbs).isFile()) throw new Error('not a file'); }
    catch (e) { return { ok: false, started: false, code: 'RULES_NOT_FOUND', error: 'rules file not found' }; }
  }
  const binary = resolveBinary(adapter, opts, deps);
  if (!binary) {
    return {
      ok: false, started: false, code: 'ANALYZER_NOT_FOUND',
      error: 'analyzer binary not found for ' + name + '; install it yourself or set ' + adapter.binEnv,
    };
  }
  const args = adapter.args(absSample, { rules: rulesAbs }).map(String);
  const spawn = (deps && deps.spawnSync) || spawnSync;
  const ranAt = new Date().toISOString();
  let result;
  try {
    result = spawn(binary, args, {
      encoding: 'utf8', timeout: Math.max(1000, Math.min(Number(opts.timeoutMs) || 30000, 300000)),
      maxBuffer: Math.max(64 * 1024, Math.min(Number(opts.maxOutputBytes) || 2 * 1024 * 1024, 8 * 1024 * 1024)),
      windowsHide: true, shell: false, env: safeEnv(),
    });
  } catch (e) {
    result = { error: e, status: null, stdout: '', stderr: '' };
  }
  if (!result) result = { error: new Error('no spawn result'), status: null, stdout: '', stderr: '' };
  const replacements = [
    [absSample, opts.sampleDisplay || path.basename(absSample)],
    [absSample.replace(/\\/g, '/'), opts.sampleDisplay || path.basename(absSample)],
    [rulesAbs || '', rulesAbs ? path.basename(rulesAbs) : ''],
    [binary, path.basename(binary)],
  ];
  let output = null;
  let error = null;
  if (result.error) error = String(sanitizeDeep(String(result.error.message || result.error), replacements, 0));
  else {
    try { output = sanitizeDeep(adapter.parse(String(result.stdout || '')), replacements, 0); }
    catch (e) { output = String(result.stdout || '').slice(0, 4000); }
  }
  const exitCode = result.status == null ? null : result.status;
  const ok = Boolean(!result.error && (exitCode === 0 || (adapter.allowStatus1 === true && exitCode === 1)));
  if (!ok && !error) error = 'analyzer exited with code ' + exitCode;
  return {
    ok, started: true, analyzer: name, ranAt, exitCode,
    command: adapter.name,
    rulesName: rulesAbs ? path.basename(rulesAbs) : null,
    output: ok ? output : (output == null ? null : output),
    stderr: sanitizeDeep(String(result.stderr || '').slice(0, 1000), replacements, 0),
    error,
    disclosure: { analyzer: name, localBinary: true, network: 'none', sampleSent: false },
  };
}

module.exports = { ADAPTERS, listAdapters, runAdapter, resolveBinary, sanitizeDeep };
