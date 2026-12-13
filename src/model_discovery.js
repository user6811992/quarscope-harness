// src/model_discovery.js
// Discover local model files (GGUF, safetensors, LM Studio) + HuggingFace pull.
const fs = require('fs');
const path = require('path');
const os = require('os');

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

function huggingFacePull(repo, filename) {
  const url = 'https://huggingface.co/' + repo + '/resolve/main/' + (filename || '');
  return { ok: true, url, note: 'streaming download not implemented; open URL or use huggingface-cli' };
}

module.exports = { ROOTS: [], getDefaultRoots, normalizeRoots, scan, huggingFacePull };
