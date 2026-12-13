#!/usr/bin/env node
// scripts/model-info.js
// Print the GGUF metadata that matters for tuning: architecture, context,
// expert counts, quantization, MTP. Usage: node scripts/model-info.js <model.gguf>
const fs = require('fs');

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error('usage: node scripts/model-info.js <model.gguf>');
  process.exit(2);
}

const fd = fs.openSync(file, 'r');
let pos = 0;
const buf = Buffer.alloc(1024 * 1024);
let start = 0;
let end = 0;
function fill(n) {
  if (end - start >= n) return;
  if (start > 0) { buf.copy(buf, 0, start, end); end -= start; start = 0; }
  while (end < n) {
    const got = fs.readSync(fd, buf, end, buf.length - end, pos);
    if (got <= 0) throw new Error('unexpected end of file');
    pos += got;
    end += got;
  }
}
function bytes(n) { fill(n); const out = buf.subarray(start, start + n); start += n; return out; }
function u8() { return bytes(1)[0]; }
function u32() { return bytes(4).readUInt32LE(0); }
function u64() { return Number(bytes(8).readBigUInt64LE(0)); }
function str() { return bytes(u64()).toString('utf8'); }
function skipValue(type) {
  switch (type) {
    case 0: case 1: case 7: bytes(1); break;
    case 2: case 3: bytes(2); break;
    case 4: case 5: case 6: bytes(4); break;
    case 10: case 11: case 12: bytes(8); break;
    case 8: { let n = u64(); while (n > 0) { const take = Math.min(n, buf.length); bytes(take); n -= take; } break; }
    case 9: {
      const t = u32();
      const n = u64();
      for (let i = 0; i < n; i++) skipValue(t);
      break;
    }
    default: throw new Error('unknown GGUF value type ' + type);
  }
}
function readValue(type) {
  switch (type) {
    case 4: return u32();
    case 5: return u32() | 0;
    case 6: return bytes(4).readFloatLE(0);
    case 7: return !!u8();
    case 8: return str();
    case 10: return u64();
    case 11: return Number(bytes(8).readBigInt64LE(0));
    case 12: return bytes(8).readDoubleLE(0);
    default: return null;
  }
}
const WANT = /^(general\.(architecture|name|file_type|quantization_version)|.*\.(context_length|expert_count|expert_used_count|block_count|embedding_length|feed_forward_length|expert_feed_forward_length))$/;
try {
  const magic = u32();
  const version = u32();
  const tensors = u64();
  const kv = u64();
  if (magic !== 0x46554747) throw new Error('not a GGUF file');
  const out = {};
  for (let i = 0; i < kv; i++) {
    const key = str();
    const type = u32();
    if (WANT.test(key)) {
      if (type === 9) { skipValue(type); continue; }
      out[key] = readValue(type);
    } else {
      skipValue(type);
    }
  }
  console.log(JSON.stringify({ file, version, tensors, metadata: out }, null, 2));
} catch (e) {
  console.error(e.stack || e);
  process.exitCode = 1;
} finally {
  fs.closeSync(fd);
}
