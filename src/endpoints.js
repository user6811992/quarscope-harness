// src/endpoints.js
// Named model endpoints for per-stage selection. Keys live in data/endpoints.json
// (gitignored) and are never returned by the API.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');

const ID_RE = /^[a-z0-9._-]+$/i;

function file() { return path.join(DATA_DIR, 'endpoints.json'); }
function isLocal(url) {
  try {
    const h = new URL(url).hostname.replace(/^\[|\]$/g, '');
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  } catch (e) { return false; }
}
function defaults() {
  const b = require('./backends');
  return [{
    id: 'local',
    name: 'Local',
    type: b.getType(),
    url: b.getUrl(),
    model: process.env.QUARSCOPE_MODEL || 'qwen4',
    apiKey: '',
  }];
}
function load() {
  try {
    const j = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (Array.isArray(j.endpoints) && j.endpoints.length) return j;
  } catch (e) {}
  return { endpoints: defaults() };
}
function save(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = file() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file());
}
function sanitize(e) {
  return {
    id: e.id,
    name: e.name,
    type: e.type,
    url: e.url,
    model: e.model,
    local: isLocal(e.url),
    keySet: !!(e.apiKey || (e.id === 'local' && process.env.BACKEND_API_KEY)),
  };
}
function list() { return load().endpoints.map(sanitize); }
function get(id) {
  const e = load().endpoints.find((x) => x.id === id);
  if (!e) return null;
  const apiKey = e.apiKey || (e.id === 'local' ? (process.env.BACKEND_API_KEY || '') : '');
  return Object.assign({}, e, { apiKey });
}
function upsert(input) {
  const id = String((input && input.id) || '').trim();
  if (!ID_RE.test(id)) {
    const err = new Error('endpoint id must match [a-z0-9._-]+');
    err.status = 400;
    throw err;
  }
  const url = String((input && input.url) || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/\S+$/i.test(url)) {
    const err = new Error('endpoint url must start with http:// or https://');
    err.status = 400;
    throw err;
  }
  const data = load();
  const prev = data.endpoints.find((e) => e.id === id);
  const entry = {
    id,
    name: String((input.name || (prev && prev.name) || id)).slice(0, 60),
    type: String(input.type || (prev && prev.type) || 'openai'),
    url,
    model: String(input.model || (prev && prev.model) || 'qwen4').slice(0, 200),
    // Undefined means "keep the stored key"; an empty string clears it.
    apiKey: input.apiKey !== undefined ? String(input.apiKey) : ((prev && prev.apiKey) || ''),
  };
  data.endpoints = data.endpoints.filter((e) => e.id !== id).concat(entry);
  save(data);
  return sanitize(entry);
}

function remove(id) {
  if (id === 'local') { const err = new Error('the local endpoint cannot be removed'); err.status = 400; throw err; }
  const data = load();
  const before = data.endpoints.length;
  data.endpoints = data.endpoints.filter((e) => e.id !== id);
  if (data.endpoints.length === before) return { ok: false, error: 'unknown endpoint' };
  save(data);
  return { ok: true, id };
}

module.exports = { list, get, upsert, remove, isLocal, load };
