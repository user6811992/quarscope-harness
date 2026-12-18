// src/cited_memory.js
// Cited Markdown memory (Wave 3D, GBrain-style): flat Markdown with explicit
// source citations and an ingest gate. Every stored claim must carry at least
// one citation; no embeddings, vector DB, or network calls.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('./core/config');

const HEADER = '# QuarScope cited memory\n\nFlat Markdown memory: every claim keeps its cited sources. No embeddings or network.\n';

function memoryFile(opts) {
  return (opts && opts.file) || process.env.QUARSCOPE_CITED_MEMORY_FILE || path.join(DATA_DIR, 'cited-memory.md');
}
function cleanLine(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 500);
}
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }

function validateEntry(entry) {
  const errors = [];
  if (!entry || typeof entry !== 'object') return { ok: false, errors: ['entry object required'] };
  const claim = cleanLine(entry.claim, 2000);
  if (!claim) errors.push('claim is required');
  const citations = Array.isArray(entry.citations) ? entry.citations : [];
  if (!citations.length) errors.push('at least one citation is required');
  if (citations.length > 10) errors.push('too many citations (max 10)');
  const normalized = [];
  for (const c of citations.slice(0, 10)) {
    if (!c || typeof c !== 'object') { errors.push('citation must be an object'); continue; }
    const source = cleanLine(c.source, 300);
    if (!source) { errors.push('citation.source is required'); continue; }
    const quote = cleanLine(c.quote, 500);
    const url = c.url && /^https?:\/\//i.test(String(c.url)) ? String(c.url).slice(0, 500) : '';
    const sha = c.sha256 && /^[a-f0-9]{64}$/i.test(String(c.sha256)) ? String(c.sha256).toLowerCase() : '';
    normalized.push({ source, quote, url, sha256: sha });
  }
  const tags = (Array.isArray(entry.tags) ? entry.tags : []).map((t) => cleanLine(t, 40).toLowerCase()).filter(Boolean).slice(0, 12);
  return { ok: errors.length === 0, errors, entry: { claim, citations: normalized, tags } };
}

function renderEntry(entry, id) {
  const lines = ['<!-- entry:' + id + ' -->', '## ' + entry.claim.slice(0, 120), '', '- **Claim:** ' + entry.claim];
  for (const c of entry.citations) {
    let line = '- **Citation:** ' + c.source;
    if (c.quote) line += ' — "' + c.quote.replace(/"/g, '\\"') + '"';
    if (c.url) line += ' — ' + c.url;
    if (c.sha256) line += ' — sha256 `' + c.sha256 + '`';
    lines.push(line);
  }
  if (entry.tags.length) lines.push('- **Tags:** ' + entry.tags.join(', '));
  lines.push('');
  return lines.join('\n') + '\n';
}

function load(opts) {
  const file = memoryFile(opts);
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { return HEADER; }
}

function parse(markdown) {
  const entries = [];
  const text = String(markdown || '');
  const re = /<!-- entry:([a-z0-9_]+) -->\r?\n([\s\S]*?)(?=\r?\n<!-- entry:|\s*$)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const id = m[1];
    const block = m[2];
    const claim = (/^- \*\*Claim:\*\*\s*(.+)$/m.exec(block) || [])[1] || '';
    const citations = [];
    for (const cm of block.matchAll(/^- \*\*Citation:\*\*\s*([^\n]+)$/gm)) {
      const raw = cm[1];
      const parts = raw.split(' — ');
      const source = parts[0] || '';
      const quoteM = (/"(.*?)(?:\\"|")/.exec(parts[1] || '') || [])[1] || '';
      const url = (parts.find((p) => /^https?:\/\//i.test(p)) || '');
      const sha = (/sha256 `([a-f0-9]{64})`/i.exec(raw) || [])[1] || '';
      citations.push({ source: cleanLine(source, 300), quote: cleanLine(quoteM, 500), url, sha256: sha });
    }
    const tags = ((/^- \*\*Tags:\*\*\s*(.+)$/m.exec(block) || [])[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
    entries.push({ id, claim: cleanLine(claim, 2000), citations, tags });
  }
  return entries;
}

function add(entry, opts) {
  const v = validateEntry(entry);
  if (!v.ok) return { ok: false, code: 'INGEST_REJECTED', errors: v.errors };
  const key = JSON.stringify({ claim: v.entry.claim, citations: v.entry.citations });
  const id = 'mem_' + sha256(key).slice(0, 10);
  const file = memoryFile(opts);
  const existing = parse(load(opts));
  if (existing.some((e) => e.id === id)) return { ok: true, duplicate: true, id, file, entry: v.entry };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, HEADER);
  fs.appendFileSync(file, renderEntry(v.entry, id));
  return { ok: true, duplicate: false, id, file, entry: v.entry };
}

function search(query, opts) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  return parse(load(opts)).filter((e) => {
    const hay = [e.claim, e.tags.join(' '), ...e.citations.map((c) => c.source + ' ' + c.quote)].join(' ').toLowerCase();
    return terms.every((t) => hay.includes(t));
  }).slice(0, opts && opts.limit ? opts.limit : 20);
}

function audit(opts) {
  const entries = parse(load(opts));
  const uncited = entries.filter((e) => !e.citations.length || !e.citations.every((c) => c.source));
  const duplicateIds = entries.map((e) => e.id).filter((id, i, a) => a.indexOf(id) !== i);
  return {
    ok: uncited.length === 0 && duplicateIds.length === 0,
    total: entries.length,
    uncited: uncited.map((e) => e.id),
    duplicateIds: [...new Set(duplicateIds)],
  };
}

module.exports = { memoryFile, validateEntry, renderEntry, parse, load, add, search, audit, HEADER };
