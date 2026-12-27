// src/model_discovery.js
// Discover local model files (GGUF, safetensors, LM Studio) + HuggingFace pull.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const ROOTS_BY_BACKEND = {
  lmstudio: [
    path.join(os.homedir(), '.cache', 'lm-studio'),
    path.join(os.homedir(), 'LM Studio'),
    path.join(os.homedir(), '.lmstudio'),
  ],
  llamacpp: [
    path.join(os.homedir(), 'models'),
    path.join(os.homedir(), 'llama.cpp', 'models'),
  ],
  vllm: [],
  openai: [],
  generic: [
    path.join(os.homedir(), 'models'),
    path.join(os.homedir(), 'Downloads'),
  ],
};

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'appdata', 'windows', 'windows.old',
  'program files', 'program files (x86)', 'programdata', '$recycle.bin',
  'system volume information', 'recovery', 'perflogs',
  'documents and settings', 'all users', 'default user', 'application data', 'local settings',
]);

function windowsDrives() {
  if (process.platform !== 'win32') return [];
  const drives = [];
  for (let c = 67; c <= 90; c++) {
    const root = String.fromCharCode(c) + ':\\';
    try { if (fs.statSync(root).isDirectory()) drives.push(root); } catch (e) {}
  }
  return drives;
}

function dedupeRoots(roots) {
  const list = [...new Set(roots.map((r) => path.resolve(r)))];
  const key = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  return list.filter((r) => !list.some((other) => other !== r &&
    key(r).startsWith(key(other.endsWith(path.sep) ? other : other + path.sep))));
}

function normalizeRoots(value) {
  if (value == null || value === '') return undefined;
  const list = Array.isArray(value) ? value : String(value).split(',');
  const out = [];
  for (const raw of list) {
    let cleaned = String(raw == null ? '' : raw).trim().replace(/^["']|["']$/g, '');
    if (!cleaned) continue;
    if (/^[a-zA-Z]:$/.test(cleaned)) cleaned += '\\';
    try {
      out.push(fs.statSync(cleaned).isFile() ? path.dirname(cleaned) : cleaned);
    } catch (e) {
      out.push(cleaned);
    }
  }
  return out;
}

function getDefaultRoots(backend) {
  const roots = [...(ROOTS_BY_BACKEND[backend] || ROOTS_BY_BACKEND.generic)];
  roots.push(path.join(os.homedir(), 'models'));
  roots.push(...windowsDrives());
  return dedupeRoots(roots);
}

// Detect which backend is active
function detectBackend() {
  const envType = process.env.BACKEND_TYPE || '';
  if (envType && ROOTS_BY_BACKEND[envType]) return envType;
  return 'generic';
}

const MIN_GGUF_BYTES = 50 * 1024 * 1024;

function isAdapterPath(filePath, name) {
  return /(^|[\\/])adapters([\\/]|$)/i.test(filePath) || /adapter|lora/i.test(name);
}

function groupParts(files) {
  const groups = new Map();
  for (const f of files) {
    const m = f.name.match(/^(.*)-(\d{5})-of-(\d{5})\.(gguf|safetensors)$/i);
    const key = m ? path.join(path.dirname(f.path), m[1] + '.' + m[4].toLowerCase()) : f.path;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ file: f, index: m ? Number(m[2]) : 1 });
  }
  const out = [];
  for (const parts of groups.values()) {
    parts.sort((a, b) => a.index - b.index);
    const base = Object.assign({}, parts[0].file);
    if (parts.length > 1) {
      base.sizeBytes = parts.reduce((sum, p) => sum + (p.file.sizeBytes || 0), 0);
      base.sizeGB = +(base.sizeBytes / 1024 ** 3).toFixed(2);
      base.shards = parts.length;
      base.path = parts[0].file.path;
      base.name = parts[0].file.name;
      base.adapter = parts.some((p) => p.file.adapter);
    }
    out.push(base);
  }
  return out;
}

function scan(roots, maxFiles, backend, opts) {
  // If no roots provided, use backend-specific defaults
  if (!roots || (Array.isArray(roots) && roots.length === 0)) {
    roots = getDefaultRoots(backend || detectBackend());
  }
  const limit = maxFiles || 500;
  const deadline = Date.now() + ((opts && opts.budgetMs) || 15000);
  const found = [];
  const seen = new Set();
  const extensions = /\.(gguf|bin|safetensors)$/i;
  function walk(dir, depth) {
    if (depth > 8 || found.length >= limit || Date.now() > deadline) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (found.length >= limit || Date.now() > deadline) return;
      if (e.isSymbolicLink()) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name.toLowerCase())) continue;
        walk(p, depth + 1);
      } else if (extensions.test(e.name)) {
        if (seen.has(p)) continue;
        let size = 0;
        try { size = fs.statSync(p).size; } catch (err) {}
        const ext = path.extname(e.name).slice(1).toLowerCase();
        // `.bin` is used by many non-model artefacts; require a model-sized file.
        const MIN_BIN_BYTES = 50 * 1024 * 1024;
        if (ext === 'bin' && size < MIN_BIN_BYTES) continue;
        // Skip tiny GGUF vocab/test files when scanning whole drives.
        if (ext === 'gguf' && size < MIN_GGUF_BYTES) continue;
        seen.add(p);
        found.push({ path: p, name: e.name, sizeGB: +(size / 1024 ** 3).toFixed(2), sizeBytes: size, type: ext, adapter: isAdapterPath(p, e.name) });
      }
    }
  }
  for (const r of roots) {
    if (found.length >= limit || Date.now() > deadline) break;
    walk(r, 0);
  }

  return groupParts(found);
}

function encodeRepoPath(repo) {
  return String(repo).split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

function encodeFilePath(filename) {
  return String(filename).split('/').map(encodeURIComponent).join('/');
}

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', resolve);
  });
  return hash.digest('hex');
}

async function fetchHfJson(url, token, opts) {
  opts = opts || {};
  const timeoutMs = Math.max(1000, Math.min(Number(opts.timeoutMs) || Number(opts.metadataTimeoutMs) || 15000, 120000));
  const res = await fetch(url, {
    headers: { Accept: 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  const text = await require('./http_utils').readCapped(res, 2 * 1024 * 1024);
  try { return JSON.parse(text); } catch (e) { return null; }
}

function sha256Candidate(value) {
  const s = String(value || '').trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(s) ? s : null;
}

function expectedShaFromItem(item) {
  if (!item) return null;
  const candidates = [
    item.lfs && item.lfs.oid,
    item.lfs && item.lfs.sha256,
    item.sha256,
    item.oid,
  ];
  for (const c of candidates) {
    const sha = sha256Candidate(c);
    if (sha) return sha;
  }
  return null;
}

function safeRepoFilename(filename) {
  const raw = String(filename || '').trim();
  if (!raw || raw.includes('\0') || path.isAbsolute(raw) || /^[a-zA-Z]:/.test(raw) || raw.startsWith('\\\\')) {
    throw new Error('invalid filename: ' + filename);
  }
  const parts = raw.split(/[\\/]+/).filter(Boolean);
  if (!parts.length || parts.some((p) => p === '.' || p === '..')) {
    throw new Error('invalid filename: ' + filename);
  }
  return parts.join(path.sep);
}

function resolveDownloadDest(filename, opts) {
  const relFile = safeRepoFilename(filename);
  let baseDir;
  let dest;
  if (opts.dest) {
    const resolved = path.resolve(String(opts.dest));
    let isDir = false;
    try { isDir = fs.statSync(resolved).isDirectory(); } catch (e) {}
    if (isDir) {
      baseDir = resolved;
      dest = path.resolve(baseDir, relFile);
    } else {
      dest = resolved;
      baseDir = path.dirname(dest);
    }
  } else {
    baseDir = path.join(os.homedir(), 'models');
    dest = path.resolve(baseDir, relFile);
  }
  if (!(dest === baseDir || dest.startsWith(baseDir + path.sep))) {
    throw new Error('download destination escapes the destination directory: ' + filename);
  }
  return dest;
}

async function downloadHuggingFace(repo, filename, opts) {
  opts = opts || {};
  repo = String(repo || '').trim();
  filename = String(filename || '').trim();
  if (!repo || !filename) throw new Error('usage: downloadHuggingFace <repo> <filename> [dest]');
  const token = opts.token || process.env.HF_TOKEN || '';
  const hfBase = opts.hfBase || 'https://huggingface.co';
  const apiBase = opts.apiBase || 'https://huggingface.co/api/models';
  const encodedRepo = encodeRepoPath(repo);
  const relFile = safeRepoFilename(filename);
  // Percent-encode every URL path segment so #, ?, %, and spaces cannot
  // change the requested object or leak into the query/fragment.
  const encodedFile = relFile.split(path.sep).map(encodeURIComponent).join('/');
  const metadataUrl = opts.metadataUrl || `${apiBase}/${encodedRepo}/tree/main/${encodedFile}`;
  const downloadUrl = opts.downloadUrl || `${hfBase}/${encodedRepo}/resolve/main/${encodedFile}`;

  // Metadata is optional: some files/repos are not LFS or the API is unavailable.
  let expectedSize = null;
  let expectedSha = null;
  try {
    const meta = await fetchHfJson(metadataUrl, token, opts);
    const item = Array.isArray(meta) ? meta[0] : meta;
    if (item) {
      expectedSize = Number(item.size || (item.lfs && item.lfs.size) || 0) || null;
      expectedSha = expectedShaFromItem(item);
    }
  } catch (e) { /* fall through to size-only verification */ }

  const dest = resolveDownloadDest(filename, opts);
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });

  let existing = 0;
  try { existing = (await fs.promises.stat(dest)).size; } catch (e) {}
  if (existing > 0 && !opts.force) {
    if (expectedSize && existing === expectedSize) {
      const sha = await sha256File(dest);
      if (!expectedSha || sha === expectedSha) {
        return { ok: true, path: dest, bytes: existing, sha256: sha, repo, filename, skipped: true, resumed: false };
      }
      throw new Error('existing file has the expected size but a different SHA256; use --force to replace it');
    }
  }
  let start = existing > 0 && !opts.force ? existing : 0;
  if (expectedSize && start > expectedSize) throw new Error('partial file is larger than the remote file');
  const maxBytes = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : (expectedSize || Number(process.env.QUARSCOPE_MODEL_DOWNLOAD_MAX_BYTES) || 200 * 1024 * 1024 * 1024);
  const idleTimeoutMs = Math.max(5000, Math.min(Number(opts.idleTimeoutMs) || 60000, 600000));
  const totalTimeoutMs = Math.max(1000, Math.min(Number(opts.timeoutMs) || Number(process.env.QUARSCOPE_MODEL_DOWNLOAD_TIMEOUT_MS) || 3600000, 86400000));

  const tmp = `${dest}.part-${process.pid}-${Date.now()}`;
  const headers = { Accept: '*/*' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (start > 0) headers.Range = `bytes=${start}-`;
  const downloadStart = Date.now();
  const controller = new AbortController();
  let idleTimer = null;
  let idleAborted = false;
  let totalTimer = null;
  const armIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleAborted = true;
      controller.abort(new Error('download idle timeout after ' + idleTimeoutMs + 'ms'));
    }, idleTimeoutMs);
    if (idleTimer.unref) idleTimer.unref();
  };
  armIdleTimer();
  totalTimer = setTimeout(() => controller.abort(new Error('download timed out after ' + totalTimeoutMs + 'ms')), totalTimeoutMs);
  if (totalTimer.unref) totalTimer.unref();
  let res;
  try {
    res = await fetch(downloadUrl, { headers, redirect: 'follow', signal: controller.signal });
  } catch (e) {
    if (idleTimer) clearTimeout(idleTimer);
    if (totalTimer) clearTimeout(totalTimer);
    await fs.promises.rm(tmp, { force: true });
    if (idleAborted) throw new Error('download idle timeout after ' + idleTimeoutMs + 'ms');
    throw e;
  }
  if (res.status === 416) {
    if (expectedSize && existing === expectedSize) {
      const sha = await sha256File(dest);
      if (!expectedSha || sha === expectedSha) {
        return { ok: true, path: dest, bytes: existing, sha256: sha, repo, filename, skipped: true, resumed: false };
      }
    }
    await fs.promises.rm(tmp, { force: true });
    throw new Error('HTTP 416: the partial file does not match the remote file');
  }
  if (!res.ok || !res.body) {
    await fs.promises.rm(tmp, { force: true });
    throw new Error('download HTTP ' + res.status);
  }
  let rangeTotal = null;
  if (res.status === 206) {
    const cr = String(res.headers.get('content-range') || '').trim();
    const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(cr);
    if (!m) throw new Error('invalid Content-Range on resume response');
    const rangeStart = Number(m[1]);
    if (rangeStart !== start) throw new Error('Content-Range start ' + rangeStart + ' does not match requested offset ' + start);
    if (m[3] !== '*') {
      rangeTotal = Number(m[3]);
      if (expectedSize && rangeTotal !== expectedSize) throw new Error('remote size changed during resume (expected ' + expectedSize + ', got ' + rangeTotal + ')');
    }
  }
  let restartedFromRangeIgnore = false;
  if (res.status === 200 && start > 0) {
    // Server ignored Range; restart cleanly.
    start = 0;
    restartedFromRangeIgnore = true;
    await fs.promises.rm(tmp, { force: true });
  }
  const remaining = Number(res.headers.get('content-length') || 0);
  const total = rangeTotal != null ? rangeTotal : (res.status === 206 ? start + remaining : remaining);
  let write;
  if (start > 0) {
    // Resume into a temp copy so the final rename stays atomic.
    await fs.promises.copyFile(dest, tmp);
    write = fs.createWriteStream(tmp, { flags: 'a' });
  } else {
    write = fs.createWriteStream(tmp, { flags: 'w' });
  }
  let received = start;
  let lastReport = 0;
  let lastChunkAt = Date.now();
  const onProgress = opts.onProgress || (() => {});
  const counter = new Transform({
    transform(chunk, _enc, cb) {
      const now = Date.now();
      if (controller.signal.aborted) return cb(idleAborted ? new Error('download idle timeout after ' + idleTimeoutMs + 'ms') : new Error('download timed out after ' + totalTimeoutMs + 'ms'));
      lastChunkAt = now;
      armIdleTimer();
      received += chunk.length;
      if (received > maxBytes) return cb(new Error('download exceeds maxBytes cap of ' + maxBytes + ' bytes'));
      if (now - lastReport >= 250 || (total && received >= total)) {
        lastReport = now;
        const elapsed = Math.max(0.001, (now - downloadStart) / 1000);
        const speed = received / elapsed;
        const percent = total ? Math.min(100, Math.round((received / total) * 100)) : null;
        onProgress({
          received,
          total,
          percent,
          speedBytesPerSec: Math.round(speed),
          etaSec: total && total > received ? Math.max(0, Math.round((total - received) / speed)) : null,
        });
      }
      cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body), counter, write);
  } catch (e) {
    if (idleTimer) clearTimeout(idleTimer);
    if (totalTimer) clearTimeout(totalTimer);
    await fs.promises.rm(tmp, { force: true });
    if (idleAborted) throw new Error('download idle timeout after ' + idleTimeoutMs + 'ms');
    throw e;
  }
  if (idleTimer) clearTimeout(idleTimer);
  if (totalTimer) clearTimeout(totalTimer);
  const stat = await fs.promises.stat(tmp);
  if (expectedSize && stat.size !== expectedSize) {
    await fs.promises.rm(tmp, { force: true });
    throw new Error(`size mismatch: expected ${expectedSize} bytes, got ${stat.size}`);
  }
  const sha = await sha256File(tmp);
  if (expectedSha && sha !== expectedSha) {
    await fs.promises.rm(tmp, { force: true });
    throw new Error('SHA256 mismatch: expected ' + expectedSha + ', got ' + sha);
  }
  if (fs.existsSync(dest)) {
    if (!opts.force && start === 0 && existing > 0 && !restartedFromRangeIgnore) {
      await fs.promises.rm(tmp, { force: true });
      throw new Error('destination appeared while downloading; use --force to replace it');
    }
    await fs.promises.rm(dest);
  }
  await fs.promises.rename(tmp, dest);
  return { ok: true, path: dest, bytes: stat.size, sha256: sha, repo, filename, skipped: false, resumed: start > 0 };
}

function huggingFacePull(repo, filename) {
  const url = 'https://huggingface.co/' + repo + '/resolve/main/' + (filename || '');
  return { ok: true, url, note: 'use downloadHuggingFace() for a resumable, verified download' };
}

module.exports = { ROOTS: [], getDefaultRoots, normalizeRoots, scan, huggingFacePull, downloadHuggingFace };
