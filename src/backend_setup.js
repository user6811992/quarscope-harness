// src/backend_setup.js
// Opt-in backend installation/startup. Nothing is downloaded or launched unless
// the caller explicitly confirms. Works offline for already-installed backends.
const { spawnSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { DEFAULT_URLS, isSupportedBackend, normalizeBackendType, getUrl, getType } = require('./backends');
const { DATA_DIR } = require('./core/config');
const BACKEND_DIR = () => path.join(DATA_DIR, 'backends', 'llama.cpp');
const RELEASES_API = 'https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=15';

const SPECS = {
  llamacpp: {
    binary: 'llama-server', health: '/v1/models', docs: 'https://github.com/ggml-org/llama.cpp/releases', install: null,
    // Official MIT-licensed prebuilt binaries, not vendored source.
    download: {
      win32: ['win-vulkan-x64', 'win-cpu-x64'],
      linux: ['ubuntu-vulkan-x64', 'ubuntu-x64'],
      darwin: ['macos-arm64', 'macos-x64'],
    },
    start: { cmd: 'llama-server', args: ['--host', '127.0.0.1', '--port', '8080'] },
  },
  lmstudio: { binary: 'lms', health: '/v1/models', docs: 'https://lmstudio.ai/download', install: null, start: null },
  openai: { binary: null, health: '/v1/models', docs: 'Remote API â€” set BACKEND_API_KEY and BACKEND_URL', install: null, start: null },
  router: { binary: null, health: '/api/tags', docs: 'Comma-separated BACKEND_URL list', install: null, start: null },
  inproc: { binary: null, health: '', docs: 'In-process ggml binding (feature-gated)', install: null, start: null },
};

function spec(type) {
  const t = normalizeBackendType(type);
  if (!isSupportedBackend(t)) return { ok: false, error: 'unsupported backend: ' + type };
  return { ok: true, type: t, ...(SPECS[t] || { binary: null, health: '/api/tags', docs: '', install: null, start: null }) };
}

// An installer can add a binary to the user PATH after this process started,
// so also check the known per-user install locations.
function knownPaths(name) {
  const local = process.env.LOCALAPPDATA || '';
  if (name === 'ollama' && local) return [path.join(local, 'Programs', 'Ollama', 'ollama.exe')];
  if (name === 'llama-server') {
    const exe = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
    return [path.join(BACKEND_DIR(), exe), ...(local ? [path.join(local, 'Programs', 'llama.cpp', exe)] : [])];
  }
  return [];
}
function binaryPath(name) {
  if (!name) return null;
  const tool = process.platform === 'win32' ? 'where' : 'which';
  const r = spawnSync(tool, [name], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  if (r.status === 0) return String(r.stdout || '').split(/\r?\n/)[0].trim() || name;
  return knownPaths(name).find((p) => fs.existsSync(p)) || null;
}
function hasBinary(name) { return !!binaryPath(name); }

// Only children spawned by this process are harness-owned; healthy external
// backends are reused but never stopped on shutdown.
const ownedChildren = new Map();
function ownedKey(type, url) { return normalizeBackendType(type) + '\n' + String(url || '').replace(/\/$/, ''); }
function isHarnessOwned(type, url) { return ownedChildren.has(ownedKey(type, url)); }
function trackOwned(type, url, child) {
  if (!child) return child;
  const key = ownedKey(type, url);
  ownedChildren.set(key, { child, type: normalizeBackendType(type), url: String(url || '').replace(/\/$/, ''), startedAt: Date.now() });
  const untrack = () => { const cur = ownedChildren.get(key); if (cur && cur.child === child) ownedChildren.delete(key); };
  if (typeof child.once === 'function') { child.once('exit', untrack); child.once('error', untrack); }
  if (typeof child.unref === 'function') child.unref();
  return child;
}
function childExited(child) { return !child || child.exitCode != null || child.signalCode != null; }
async function stopChild(record, timeoutMs) {
  const child = record && record.child;
  if (childExited(child)) return;
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) {} finish(); }, timeoutMs);
    if (typeof child.once === 'function') { child.once('exit', finish); child.once('error', finish); }
    try { child.kill('SIGTERM'); } catch (e) { finish(); }
  });
}
async function stopOwned(type, url, timeoutMs = 5000) {
  const key = ownedKey(type, url);
  const rec = ownedChildren.get(key);
  if (!rec) return;
  ownedChildren.delete(key);
  await stopChild(rec, timeoutMs);
}
async function stopOwnedChildren(timeoutMs = 5000) {
  const records = [...ownedChildren.values()];
  ownedChildren.clear();
  await Promise.all(records.map((rec) => stopChild(rec, timeoutMs)));
}
function stopOwnedChildrenSync() {
  const records = [...ownedChildren.values()];
  ownedChildren.clear();
  for (const rec of records) { try { if (rec && rec.child) rec.child.kill('SIGTERM'); } catch (e) {} }
}
function startOwned(type, url, command, args, options) {
  const child = spawn(command, args || [], { detached: true, stdio: 'ignore', windowsHide: true, ...(options || {}) });
  return trackOwned(type, url, child);
}
function backendUrl(type, url) {
  const t = normalizeBackendType(type);
  if (url) return String(url).replace(/\/$/, '');
  if (getType() === t && getUrl()) return String(getUrl()).replace(/\/$/, '');
  return String(DEFAULT_URLS[t] || getUrl() || '').replace(/\/$/, '');
}

// Model policy: quarantine models with a failed canary, and optionally enforce
// an explicit SHA-256 allowlist. Applies only to local GGUF llama.cpp launches;
// other backends and non-GGUF paths are unaffected.
const SHA_RE = /^[a-f0-9]{64}$/i;
function parseAllowlist(opts) {
  opts = opts || {};
  const raw = [];
  if (opts.modelAllowlist != null) {
    if (Array.isArray(opts.modelAllowlist)) raw.push(...opts.modelAllowlist);
    else raw.push(opts.modelAllowlist);
  }
  if (process.env.QUARSCOPE_MODEL_ALLOWLIST) raw.push(process.env.QUARSCOPE_MODEL_ALLOWLIST);
  const hashes = new Set();
  let active = false;
  for (const value of raw) {
    const sha = String(value == null ? '' : value).trim().toLowerCase();
    if (!sha) continue;
    active = true;
    if (SHA_RE.test(sha)) hashes.add(sha);
  }
  return { active, hashes };
}
async function modelPolicy(type, opts) {
  opts = opts || {};
  const policy = {
    applies: false, sha256: null, trusted: false, canary: null,
    quarantined: false, allowlisted: false, allowlistActive: false,
  };
  const t = normalizeBackendType(type);
  const model = opts.model ? String(opts.model) : '';
  if (t !== 'llamacpp' || !/\.gguf$/i.test(model) || !fs.existsSync(model)) return policy;
  policy.applies = true;
  const allow = parseAllowlist(opts);
  policy.allowlistActive = allow.active;
  try {
    const shards = require('./model_fit').shardFiles(path.resolve(model));
    policy.sha256 = (await require('./gguf_preflight').hashShards(shards)).sha256;
    const record = require('./model_trust').get(policy.sha256);
    if (record) {
      policy.trusted = record.trusted === true;
      policy.canary = record.canary || null;
    }
    policy.quarantined = !!(policy.canary && policy.canary.passed === false);
    policy.allowlisted = !allow.active || (!!policy.sha256 && allow.hashes.has(policy.sha256));
  } catch (e) {
    policy.error = String(e.message || e);
    // Fail closed if an allowlist is configured; otherwise leave the model usable.
    policy.allowlisted = !allow.active;
  }
  return policy;
}

async function resolveAsset(patterns) {
  const res = await fetch(RELEASES_API, { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'quarscope-harness', Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error('llama.cpp release lookup failed: HTTP ' + res.status);
  const releases = await res.json();
  for (const rel of (Array.isArray(releases) ? releases : [])) {
    if (!/^b\d+$/.test(rel.tag_name || '')) continue;
    for (const pattern of patterns) {
      const prefix = `llama-${rel.tag_name}-bin-${pattern}.`;
      const asset = (rel.assets || []).find((a) => a.name.startsWith(prefix) && (a.name.endsWith('.zip') || a.name.endsWith('.tar.gz')));
      if (asset) return { tag: rel.tag_name, name: asset.name, url: asset.browser_download_url, digest: asset.digest || null };
    }
  }
  throw new Error('no prebuilt asset for ' + patterns.join(' / '));
}

async function downloadBackend(opts) {
  const patterns = SPECS.llamacpp.download[process.platform];
  if (!patterns) throw new Error('no prebuilt llama.cpp package for ' + process.platform);
  const asset = await resolveAsset(patterns);
  const dir = BACKEND_DIR();
  fs.mkdirSync(dir, { recursive: true });
  const res = await fetch(asset.url, { signal: AbortSignal.timeout((opts && opts.downloadTimeoutMs) || 600000) });
  if (!res.ok) throw new Error('download failed: HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1024 * 1024) throw new Error('download too small to be a llama.cpp binary');
  // GitHub publishes a sha256 digest for release assets; verify it before the
  // archive is extracted and its binaries executed.
  if (asset.digest && /^sha256:[0-9a-f]{64}$/i.test(asset.digest)) {
    const actual = require('crypto').createHash('sha256').update(buf).digest('hex');
    if (actual !== asset.digest.slice(7).toLowerCase()) throw new Error('downloaded asset digest mismatch (expected ' + asset.digest + ')');
  } else {
    console.error('[backend] warning: no asset digest published; cannot verify the download');
  }
  const archive = path.join(dir, asset.name);
  fs.writeFileSync(archive, buf);
  const tar = spawnSync('tar', ['-xf', asset.name], { cwd: dir, encoding: 'utf8', timeout: 120000, windowsHide: true });
  fs.rmSync(archive, { force: true });
  if (tar.status !== 0) throw new Error('extract failed: ' + String(tar.stderr || '').slice(-500));
  if (!fs.existsSync(knownPaths('llama-server')[0])) throw new Error('llama-server not found after extraction');
  return { tag: asset.tag, asset: asset.name, bytes: buf.length };
}

async function healthy(type, url, timeoutMs) {
  const s = spec(type);
  if (!s.ok || !s.health || !url || url.startsWith('inproc://')) return false;
  try {
    const r = await fetch(url.replace(/\/$/, '') + s.health, { signal: AbortSignal.timeout(timeoutMs || 1500) });
    return r.ok;
  } catch (e) { return false; }
}

async function status(type) {
  const s = spec(type);
  if (!s.ok) return s;
  const url = backendUrl(s.type);
  const installed = hasBinary(s.binary);
  const running = await healthy(s.type, url, 2000);
  return { ok: true, type: s.type, installed, running, binary: s.binary, url, docs: s.docs,
    canInstall: !!(s.install && s.install[process.platform]) || !!(s.download && s.download[process.platform]),
    canStart: !!(s.start && installed), harnessOwned: isHarnessOwned(s.type, url) };
}

async function plan(type) {
  const s = spec(type);
  if (!s.ok) return s;
  const st = await status(type);
  const step = s.install && s.install[process.platform]
    ? { command: s.install[process.platform].cmd, args: s.install[process.platform].args }
    : null;
  return { ok: true, type: s.type, status: st, install: step, download: s.download && s.download[process.platform], start: s.start, docs: s.docs,
    note: step || s.download ? 'Install and start require explicit confirmation; offline mode blocks install. llama.cpp uses official MIT-licensed prebuilt binaries (no source vendored).' : 'No universal installer â€” follow the docs link, then use Start.' };
}

function launchArgs(s, opts) {
  const args = s.start.args.slice();
  // A caller-supplied URL must decide the listen port; otherwise ensure()
  // waits on one port while the child listens on the hardcoded default.
  const requested = opts && opts.url ? String(opts.url) : '';
  const port = requested.match(/:(\d+)(?:\/|$)/);
  if (port) {
    const flag = args.indexOf('--port');
    if (flag !== -1) args[flag + 1] = port[1];
  }
  if (s.type === 'llamacpp') {
    if (!opts.model) return null;
    args.unshift('-m', String(opts.model));
    if (opts.context) args.push('-c', String(opts.context));
    if (opts.threads) args.push('-t', String(opts.threads));
    if (opts.gpuLayers !== undefined) args.push('-ngl', String(opts.gpuLayers));
    if (opts.device) args.push('-dev', String(opts.device));
  }
  return args;
}

async function ensure(type, opts) {
  opts = opts || {};
  const s = spec(type);
  if (!s.ok) return s;
  if (opts.confirmed !== true) return { ok: false, error: 'explicit confirmation required (confirmed: true)' };
  const offline = process.env.QUARSCOPE_OFFLINE === 'true';
  const url = backendUrl(s.type, opts.url);
  let output = '';
  let installed = hasBinary(s.binary);

  // Fail closed before any install/start: a failed canary quarantines the
  // model even if it is marked trusted or the untrusted override is set.
  // An active allowlist requires a matching SHA-256. Static preflight stays
  // warn-only; an unknown canary is not a quarantine.
  const policy = await modelPolicy(s.type, opts);
  if (policy.quarantined) {
    return { ok: false, error: 'model quarantined: latest canary did not pass all cases',
      code: 'MODEL_QUARANTINED', modelPolicy: policy, type: s.type, url };
  }
  if (policy.allowlistActive && !policy.allowlisted) {
    return { ok: false, error: 'model not allowlisted: sha256 is not in QUARSCOPE_MODEL_ALLOWLIST',
      code: 'MODEL_NOT_ALLOWLISTED', modelPolicy: policy, type: s.type, url };
  }

  if (opts.install) {
    if (offline) return { ok: false, error: 'install disabled in offline mode' };
    if (!installed) {
      if (s.install && s.install[process.platform]) {
        const ins = s.install[process.platform];
        const r = spawnSync(ins.cmd, ins.args, { encoding: 'utf8', timeout: (opts.timeoutMs || 600000), windowsHide: true });
        output = String(r.stdout || '') + String(r.stderr || '');
        if (r.status !== 0) return { ok: false, error: 'install failed (exit ' + r.status + ')', output: output.slice(-2000) };
      } else if (s.download && s.download[process.platform]) {
        try { output = JSON.stringify(await downloadBackend(opts)); }
        catch (e) { return { ok: false, error: String(e.message || e), docs: s.docs }; }
      } else return { ok: false, error: 'no universal installer for ' + s.type + '; see docs: ' + s.docs };
      installed = hasBinary(s.binary);
    }
  }

  let started = false;
  let preflight = null;
  if (s.type === 'llamacpp' && opts.model && /\.gguf$/i.test(String(opts.model))) {
    try {
      preflight = await require('./gguf_preflight').scan(opts.model, { allowUntrusted: opts.allowUntrusted });
      if (preflight.warnings.length) console.warn('[quarscope] model preflight:', preflight.warnings.join('; '));
    } catch (e) { preflight = { ok: false, warnings: ['preflight unavailable: ' + String(e.message || e)], findings: [] }; }
  }
  const alreadyRunning = await healthy(s.type, url, 1000);
  if (opts.start && s.start && installed && !alreadyRunning) {
    const args = launchArgs(s, opts);
    if (!args) return { ok: false, error: 'a GGUF model path is required to start llama.cpp (pass "model")', installed, docs: s.docs, preflight };
    await stopOwned(s.type, url, opts.stopTimeoutMs || 5000);
    startOwned(s.type, url, binaryPath(s.binary) || s.start.cmd, args);
    started = true;
  }

  const deadline = Date.now() + (opts.waitMs || 15000);
  let running = await healthy(s.type, url, 1500);
  while (!running && Date.now() < deadline) {
    await new Promise((res) => setTimeout(res, 500));
    running = await healthy(s.type, url, 1500);
  }
  return { ok: running, type: s.type, installed, running, started, url, output: output.slice(-2000),
    harnessOwned: isHarnessOwned(s.type, url), preflight, modelPolicy: policy,
    error: running ? null : 'backend did not become healthy at ' + url };
}

async function ensureFromProfile(profile, opts) {
  opts = opts || {};
  const type = profile && profile.backendType;
  const s = spec(type);
  if (!s.ok) return s;
  if (s.type !== 'llamacpp') return { ok: false, skipped: true, reason: 'auto-restart supports llamacpp only' };
  if (!profile.model) return { ok: false, skipped: true, reason: 'no model path in hardware profile' };
  const profileUrl = profile.host && profile.port ? `http://${profile.host}:${profile.port}` : undefined;
  return ensure(s.type, {
    confirmed: true, install: false, start: true,
    model: profile.model, context: profile.context, threads: profile.threads,
    gpuLayers: profile.gpuLayers, device: profile.device,
    url: opts.url || profileUrl,
    waitMs: opts.waitMs || 20000,
    stopTimeoutMs: opts.stopTimeoutMs,
  });
}

function tools() {
  return [
    { name: 'backend_status', description: 'Check whether a backend is installed and reachable.', inputSchema: { type: 'object', properties: { type: { type: 'string' } }, required: ['type'] } },
    { name: 'backend_plan', description: 'Plan an opt-in backend install/start.', inputSchema: { type: 'object', properties: { type: { type: 'string' } }, required: ['type'] } },
    { name: 'backend_ensure', description: 'Install/start a backend with explicit confirmation.', inputSchema: { type: 'object', properties: { type: { type: 'string' }, install: { type: 'boolean' }, start: { type: 'boolean' }, confirmed: { type: 'boolean' }, model: { type: 'string' }, context: { type: 'number' }, threads: { type: 'number' }, gpuLayers: { type: 'number' }, device: { type: 'string' } }, required: ['type','confirmed'] } },
  ];
}
async function dispatch(name, args) {
  args = args || {};
  if (name === 'backend_status') return status(args.type);
  if (name === 'backend_plan') return plan(args.type);
  if (name === 'backend_ensure') return ensure(args.type, args);
  throw new Error('unknown backend_setup tool: ' + name);
}
module.exports = { SPECS, BACKEND_DIR, resolveAsset, downloadBackend, spec, knownPaths, binaryPath, hasBinary, healthy, launchArgs, status, plan, ensure, ensureFromProfile, tools, dispatch, isHarnessOwned, trackOwned, startOwned, stopOwned, stopOwnedChildren, stopOwnedChildrenSync, modelPolicy };

