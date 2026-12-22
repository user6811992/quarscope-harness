// src/gguf_preflight.js
// Narrow offline screen for local GGUF files. Reads the header, the
// tokenizer.chat_template string and the tensor table — never raw token
// tables, never executes model content. A GGUF sitting on disk does nothing
// by itself; this warns about payloads that a vulnerable Python/Jinja loader
// or an auto-approving agent could execute. Static scanning cannot detect
// behavioral backdoors in the weights.
const fs = require('fs');
const crypto = require('crypto');
const { shardFiles } = require('./model_fit');

const TEMPLATE_RULES = [
  { kind: 'ssti', re: /__class__|__subclasses__|__globals__|__builtins__|__import__/gi, detail: 'Jinja/Python sandbox-escape primitive' },
  { kind: 'code-exec', re: /\b(?:eval|exec|compile|os\.system|subprocess|popen)\s*\(/gi, detail: 'code-execution primitive in chat template' },
  { kind: 'shell-download', re: /(?:\b(?:powershell|cmd\.exe|base64\s+-d|curl|wget)\b|\/bin\/sh\b)/gi, detail: 'shell or download command in chat template' },
  { kind: 'remote-url', re: /\b(?:https?|ftp):\/\/\d{1,3}(?:\.\d{1,3}){3}\b/gi, detail: 'raw-IP URL in chat template' },
  { kind: 'hidden-chars', re: /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, detail: 'invisible control/format characters in chat template' },
];
const NOTE = 'Static screen only: a clean result cannot prove the weights are harmless.';

// GGUF v1 uses 32-bit counts/string lengths; v2/v3 use 64-bit. Values other
// than chat_template are skipped by seeking, so large token/merge arrays
// cannot truncate the read or flood memory. Unknown types stop the parse —
// anything already read is still reported.
function parseHeader(filePath, fileSize) {
  const fd = fs.openSync(filePath, 'r');
  let pos = 0;
  try {
    const need = (n) => { if (n < 0 || pos + n > fileSize) throw new Error('truncated GGUF header'); };
    // Buffered reads keep large token/merge arrays fast: length prefixes are
    // interleaved with string bytes, so each needs a read, but from memory.
    const CHUNK = 256 * 1024;
    let buf = Buffer.alloc(0);
    let bufStart = 0;
    let bufLen = 0;
    const fill = (n) => {
      const want = Math.min(Math.max(CHUNK, n), fileSize - pos);
      buf = Buffer.alloc(want);
      bufLen = 0;
      let read = 0;
      while (read < want) {
        const got = fs.readSync(fd, buf, read, want - read, pos);
        if (!got) throw new Error('truncated GGUF header');
        read += got;
      }
      bufStart = pos;
      bufLen = read;
    };
    const take = (n) => {
      need(n);
      if (pos < bufStart || pos + n > bufStart + bufLen) fill(n);
      const off = pos - bufStart;
      pos += n;
      return buf.subarray(off, off + n);
    };
    const skip = (n) => { need(n); pos += n; };
    const u32 = () => take(4).readUInt32LE(0);
    const u64 = () => {
      const v = take(8).readBigUInt64LE(0);
      return v > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(v);
    };
    const str = (v1) => {
      const n = v1 ? u32() : u64();
      // Bound before allocating: a crafted length prefix must not force a
      // buffer as large as the file.
      if (n > 16 * 1024 * 1024) throw new Error('implausible GGUF string length ' + n);
      return take(n).toString('utf8');
    };
    const skipStr = (v1) => skip(v1 ? u32() : u64());
    const skipValue = (type, v1, depth) => {
      switch (type) {
        case 0: case 1: case 7: skip(1); break;
        case 2: case 3: skip(2); break;
        case 4: case 5: case 6: skip(4); break;
        case 8: skipStr(v1); break;
        case 9: {
          if (depth > 1) throw new Error('nested GGUF array');
          const elementType = u32();
          const count = v1 ? u32() : u64();
          if (count > 10000000) throw new Error('GGUF array too large');
          for (let i = 0; i < count; i += 1) skipValue(elementType, v1, depth + 1);
          break;
        }
        case 10: case 11: case 12: skip(8); break;
        default: throw new Error('unknown GGUF value type ' + type);
      }
    };

    if (take(4).toString('ascii') !== 'GGUF') throw new Error('not a GGUF file');
    const version = u32();
    if (![1, 2, 3].includes(version)) throw new Error('unsupported GGUF version ' + version);
    const v1 = version === 1;
    const tensorCount = v1 ? u32() : u64();
    const kvCount = v1 ? u32() : u64();
    const meta = {};
    let truncated = null;
    try {
      for (let i = 0; i < kvCount; i += 1) {
        const key = str(v1);
        const type = u32();
        if (key === 'tokenizer.chat_template' && type === 8) meta[key] = str(v1);
        else skipValue(type, v1, 0);
      }
    } catch (e) { truncated = e.message; }
    let badOffsets = 0;
    try {
      for (let i = 0; i < tensorCount; i += 1) {
        skipStr(v1); // tensor name — not scanned, same reason as token tables
        const dims = u32();
        if (dims > 8) throw new Error('implausible tensor dimension count');
        skip(dims * 8);
        u32(); // ggml type
        const offset = v1 ? u32() : u64();
        if (offset >= fileSize) badOffsets += 1;
      }
    } catch (e) { truncated = truncated || e.message; }
    return { version, tensorCount, kvCount, meta, truncated, badOffsets };
  } finally { fs.closeSync(fd); }
}

function scanTemplate(template) {
  const findings = [];
  for (const rule of TEMPLATE_RULES) {
    const matches = template.match(rule.re) || [];
    const seen = new Set();
    for (const match of matches) {
      const key = match.slice(0, 80);
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({ kind: rule.kind, match: key, detail: rule.detail });
    }
  }
  return findings;
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

// Split models are hashed in shard order so the combined digest matches the
// bytes/shards reported by the header scan; per-shard digests are kept too.
async function hashShards(files) {
  const combined = crypto.createHash('sha256');
  const perShard = [];
  for (const file of files) {
    const hash = crypto.createHash('sha256');
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(file);
      stream.on('data', (chunk) => { hash.update(chunk); combined.update(chunk); });
      stream.on('error', reject);
      stream.on('end', resolve);
    });
    perShard.push(hash.digest('hex'));
  }
  return { sha256: combined.digest('hex'), sha256Shards: perShard };
}

async function scan(filePath, opts) {
  opts = opts || {};
  const result = { ok: false, model: filePath, warnings: [], findings: [], note: NOTE, checkedAt: new Date().toISOString() };
  try {
    if (!filePath || !fs.existsSync(filePath)) throw new Error('file not found');
    const st = fs.statSync(filePath);
    if (!st.isFile()) throw new Error('not a regular file');
    const shards = shardFiles(filePath);
    result.shards = shards.length;
    result.bytes = shards.reduce((sum, p) => sum + fs.statSync(p).size, 0);
    if (opts.expectedSha256) {
      const hashed = await hashShards(shards);
      if (hashed.sha256 !== String(opts.expectedSha256).toLowerCase()) {
        result.warnings.push('provenance hash mismatch (expected ' + opts.expectedSha256 + ')');
      }
      result.sha256 = hashed.sha256;
      result.sha256Shards = hashed.sha256Shards;
    }
    if (opts.allowUntrusted || process.env.QUARSCOPE_ALLOW_UNTRUSTED_MODEL === '1') {
      return { ...result, ok: true, skipped: true, hasChatTemplate: false };
    }
    const parsed = parseHeader(filePath, st.size);
    result.version = parsed.version;
    result.tensorCount = parsed.tensorCount;
    const template = parsed.meta['tokenizer.chat_template'];
    result.hasChatTemplate = typeof template === 'string';
    if (result.hasChatTemplate) result.findings = scanTemplate(template);
    if (parsed.truncated) result.warnings.push('GGUF header could not be fully parsed: ' + parsed.truncated);
    if (parsed.badOffsets) result.warnings.push(parsed.badOffsets + ' tensor offset(s) outside the file');
    for (const f of result.findings) result.warnings.push(f.kind + ': ' + f.detail + ' ("' + f.match + '")');
    result.ok = true;
  } catch (e) {
    result.error = String(e.message || e);
    result.warnings.push('preflight could not read model: ' + result.error);
  }
  return result;
}

function tools() {
  return [
    { name: 'model_preflight_scan', description: 'Offline GGUF header/chat_template safety screen (warn only, never blocks).', inputSchema: { type: 'object', properties: { model: { type: 'string' }, expectedSha256: { type: 'string' }, allowUntrusted: { type: 'boolean' } }, required: ['model'] } },
  ];
}
function dispatch(name, args) {
  args = args || {};
  if (name === 'model_preflight_scan') return scan(args.model, args);
  throw new Error('unknown gguf_preflight tool: ' + name);
}
module.exports = { scan, scanTemplate, parseHeader, hashFile, hashShards, tools, dispatch, NOTE };
