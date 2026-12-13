// src/model_trust.js
// Local, versioned trust ledger for model files. Entries are keyed by the
// canonical SHA-256 of the whole model (all shards, in order). The ledger is
// local-only: no network, no execution, no model content is stored.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');

const VERSION = 1;
const SHA_RE = /^[a-f0-9]{64}$/i;
const SOURCES = new Set(['local', 'hf', 'ollama', 'url']);

function empty() {
  return { version: VERSION, models: {} };
}
function file() {
  return path.join(DATA_DIR, 'models', 'trust.json');
}
function read() {
  try {
    const doc = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (!doc || doc.version !== VERSION || !doc.models || typeof doc.models !== 'object') return empty();
    return doc;
  } catch (e) {
    return empty();
  }
}
function write(doc) {
  const target = file();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = target + '.tmp-' + process.pid;
  fs.writeFileSync(temp, JSON.stringify(doc, null, 2));
  fs.renameSync(temp, target);
}
function validSha(value) {
  const text = String(value || '').toLowerCase();
  return SHA_RE.test(text) ? text : null;
}
function trim(value, max) {
  return String(value == null ? '' : value).slice(0, max);
}
function sanitizePreflight(input) {
  if (!input || typeof input !== 'object') return null;
  const findings = Array.isArray(input.findings) ? input.findings.slice(0, 100).map((f) => ({
    kind: trim(f && f.kind, 40),
    match: trim(f && f.match, 200),
    detail: trim(f && f.detail, 300),
  })) : [];
  return {
    ok: input.ok === true,
    warnings: Array.isArray(input.warnings) ? input.warnings.slice(0, 50).map((w) => trim(w, 500)) : [],
    findings,
    hasChatTemplate: input.hasChatTemplate === true,
    checkedAt: typeof input.checkedAt === 'string' ? input.checkedAt : new Date().toISOString(),
  };
}
function sanitizeCanary(input) {
  if (!input || typeof input !== 'object') return null;
  const cases = Array.isArray(input.cases) ? input.cases.slice(0, 50).map((c) => ({
    id: trim(c && c.id, 60),
    passed: !!(c && c.passed),
    detail: trim(c && c.detail, 300),
  })) : [];
  const passedCount = cases.filter((c) => c.passed).length;
  return {
    version: 1,
    passed: cases.length > 0 && passedCount === cases.length,
    score: passedCount,
    cases,
    runAt: typeof input.runAt === 'string' ? input.runAt : new Date().toISOString(),
    context: Number.isInteger(input.context) && input.context > 0 ? input.context : null,
  };
}
function list() {
  return Object.values(read().models).sort((a, b) => String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')));
}
function get(sha256) {
  const sha = validSha(sha256);
  if (!sha) return null;
  return read().models[sha] || null;
}
function observe(input) {
  input = input || {};
  const sha = validSha(input.sha256);
  if (!sha) return { ok: false, error: 'sha256 must be 64 hex characters' };
  const doc = read();
  const previous = doc.models[sha] || {};
  const now = new Date().toISOString();
  const shards = Array.isArray(input.sha256Shards) ? input.sha256Shards.map(validSha).filter(Boolean).slice(0, 512) : [];
  const model = {
    sha256: sha,
    sha256Shards: shards.length ? shards : (previous.sha256Shards || null),
    pathHint: input.pathHint ? trim(input.pathHint, 260) : (previous.pathHint || null),
    source: SOURCES.has(input.source) ? input.source : (previous.source || 'local'),
    sourceRef: input.sourceRef ? trim(input.sourceRef, 500) : (previous.sourceRef || null),
    quant: input.quant ? trim(input.quant, 24) : (previous.quant || null),
    license: input.license ? trim(input.license, 80) : (previous.license || null),
    sizeBytes: Number.isFinite(input.sizeBytes) ? Math.max(0, Math.floor(input.sizeBytes)) : (previous.sizeBytes || 0),
    firstSeen: previous.firstSeen || now,
    lastSeen: now,
    preflight: input.preflight === undefined ? (previous.preflight || null) : sanitizePreflight(input.preflight),
    canary: previous.canary || null,
    trusted: previous.trusted === true,
    trustedAt: previous.trustedAt || null,
    notes: previous.notes || '',
  };
  doc.models[sha] = model;
  write(doc);
  return { ok: true, model };
}
function setTrusted(sha256, trusted, notes) {
  const sha = validSha(sha256);
  if (!sha) return { ok: false, error: 'sha256 must be 64 hex characters' };
  if (typeof trusted !== 'boolean') return { ok: false, error: 'trusted must be a boolean' };
  if (notes !== undefined && typeof notes !== 'string') return { ok: false, error: 'notes must be a string' };
  const doc = read();
  const model = doc.models[sha];
  if (!model) return { ok: false, error: 'unknown model sha256' };
  model.trusted = trusted;
  model.trustedAt = trusted ? new Date().toISOString() : null;
  if (notes !== undefined) model.notes = trim(notes, 500);
  doc.models[sha] = model;
  write(doc);
  return { ok: true, model };
}
function setCanary(sha256, canary) {
  const sha = validSha(sha256);
  if (!sha) return { ok: false, error: 'sha256 must be 64 hex characters' };
  const clean = sanitizeCanary(canary);
  if (!clean) return { ok: false, error: 'canary must be an object' };
  const doc = read();
  const model = doc.models[sha];
  if (!model) return { ok: false, error: 'unknown model sha256' };
  model.canary = clean;
  model.lastSeen = new Date().toISOString();
  doc.models[sha] = model;
  write(doc);
  return { ok: true, model };
}
function tools() {
  return [
    { name: 'model_trust_list', description: 'List local model trust-ledger entries.', inputSchema: { type: 'object' } },
    { name: 'model_trust_get', description: 'Read one model trust-ledger entry by SHA-256.', inputSchema: { type: 'object', properties: { sha256: { type: 'string' } }, required: ['sha256'] } },
    { name: 'model_trust_set', description: 'Set a model trusted/untrusted or update its local notes.', inputSchema: { type: 'object', properties: { sha256: { type: 'string' }, trusted: { type: 'boolean' }, notes: { type: 'string' } }, required: ['sha256', 'trusted'] } },
  ];
}
function dispatch(name, args) {
  args = args || {};
  if (name === 'model_trust_list') return { ok: true, version: VERSION, models: list() };
  if (name === 'model_trust_get') {
    const model = get(args.sha256);
    return model ? { ok: true, model } : { ok: false, error: 'unknown model sha256' };
  }
  if (name === 'model_trust_set') return setTrusted(args.sha256, args.trusted, args.notes);
  throw new Error('unknown model_trust tool: ' + name);
}
module.exports = { VERSION, FILE: file, list, get, observe, setTrusted, setCanary, tools, dispatch };
