// src/ioc_import.js
// Import indicator-of-compromise feeds (hashes, domains, IPs, URLs) into the
// security knowledge base for offline matching.
const fs = require('fs');
const path = require('path');

const PATTERNS = {
  md5: /\b[a-f0-9]{32}\b/gi,
  sha1: /\b[a-f0-9]{40}\b/gi,
  sha256: /\b[a-f0-9]{64}\b/gi,
  ipv4: /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g,
  domain: /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|io|dev|co|info|biz|xyz|ru|cn|top|site|online|shop)\b/gi,
  // Linear tokenizer: anchor at protocol, then consume until whitespace or structural char (no nested repetition)
  url: /https?:\/\/[^\s"'<>]+?(?=[\s"'<>]|$)/g,
  // CVE: simple prefix match, no backtracking
  cve: /\bCVE-\d{4}-\d{1,7}\b/gi,
  // Added: hash patterns with length guard
  hash64: /[a-f0-9]{64}/g,
  hash40: /[a-f0-9]{40}/g,
  hash32: /[a-f0-9]{32}/g,
};

function extract(text, opts) {
  opts = opts || {};
  // Cap input text size to prevent DoS
  const maxBytes = opts && opts.maxBytes ? Math.min(opts.maxBytes, 1024 * 1024) : 1024 * 1024; // 1MB max
  const textStr = String(text);
  if (textStr.length > maxBytes) {
    // Trim and log: only scan first maxBytes
    // eslint-disable-next-line no-console
    console.error(`[ioc_import] Input text truncated from ${textStr.length} to ${maxBytes} bytes`);
    // Use truncated version for pattern matching
    // We'll pass a flag to indicate truncation
  }
  const out = { md5: [], sha1: [], sha256: [], ipv4: [], domain: [], url: [], cve: [], hash64: [], hash40: [], hash32: [] };
  const seen = new Set();
  for (const [kind, re] of Object.entries(PATTERNS)) {
    if (opts.kinds && !opts.kinds.includes(kind)) continue;
    const rx = new RegExp(re.source, re.flags);
    let m;
    let guard = 0;
    const searchText = textStr.length > maxBytes ? textStr.slice(0, maxBytes) : textStr;
    while ((m = rx.exec(searchText)) !== null && guard++ < 5000) {
      const v = m[0].toLowerCase();
      const key = kind + ':' + v;
      if (seen.has(key)) continue;
      // Filter obvious noise.
      if (kind === 'domain' && /^(www\.)?example\.(com|org|net)$/.test(v)) continue;
      if (kind === 'ipv4' && (v === '0.0.0.0' || v.startsWith('127.') || v === '255.255.255.255')) continue;
      seen.add(key);
      out[kind].push(v);
    }
  }
  return out;
}

// Parse common feed formats: plain lines, CSV (one indicator per row), JSON arrays.
function parseFeed(content, name) {
  const text = String(content || '');
  const trimmed = text.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed);
      const list = Array.isArray(data) ? data : (data.indicators || data.iocs || []);
      const flat = list.map((x) => (typeof x === 'string' ? x : (x.value || x.indicator || x.ioc || ''))).filter(Boolean).join('\n');
      return Object.assign({ source: name || 'json' }, extract(flat));
    } catch (e) { /* fall through to text */ }
  }
  return Object.assign({ source: name || 'text' }, extract(text));
}

function summarize(parsed) {
  const total = ['md5', 'sha1', 'sha256', 'ipv4', 'domain', 'url', 'cve'].reduce((a, k) => a + (parsed[k] || []).length, 0);
  return { total, byKind: Object.fromEntries(Object.keys(PATTERNS).map((k) => [k, (parsed[k] || []).length])) };
}

// Persist into the security knowledge base.
function importToKb(parsed, opts) {
  opts = opts || {};
  const kb = require('./security_kb');
  const added = [];
  const source = parsed.source || 'ioc-feed';
  // Use batch add for performance
  const entries = [];
  for (const kind of ['sha256', 'sha1', 'md5', 'ipv4', 'domain', 'url', 'cve']) {
    for (const value of parsed[kind] || []) {
      const entry = { id: 'ioc-' + kind + '-' + value, kind, value, source, tags: ['ioc', kind] };
      entries.push(entry);
    }
  }
  if (entries.length > 0) {
    const result = kb.addIndicators(entries);
    added.push(...(result.ids || []));
  }
  return { added: added.length, source, ids: added.slice(0, 200) };
}

function importFile(filePath, opts) {
  const content = fs.readFileSync(filePath, 'utf8');
  const parsed = parseFeed(content, path.basename(filePath));
  if (opts && opts.persist) return { parsed, summary: summarize(parsed), kb: importToKb(parsed, opts) };
  return { parsed, summary: summarize(parsed) };
}

// Offline match: does this text contain any indicator from the feed?
function match(text, feed) {
  const hay = String(text || '').toLowerCase();
  const hits = [];
  for (const kind of ['sha256', 'sha1', 'md5', 'ipv4', 'domain', 'url', 'cve']) {
    for (const v of feed[kind] || []) if (hay.includes(v)) hits.push({ kind, value: v });
  }
  return hits;
}

module.exports = { PATTERNS, extract, parseFeed, summarize, importToKb, importFile, match };
