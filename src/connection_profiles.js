// src/connection_profiles.js
// Saved backend connection profiles: type, URL and optional model.
// Local-only JSON files; API keys are never stored here.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');

const TYPES = new Set(['llamacpp', 'ollama', 'lmstudio', 'openai', 'vllm', 'sglang', 'localai', 'koboldcpp', 'jan', 'textgen', 'strata', 'router']);
const DIR = () => path.join(DATA_DIR, 'connection-profiles');

function clean(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}
function safeName(name) {
  return clean(name, 64).replace(/[^a-zA-Z0-9._-]/g, '_') || '';
}
function sanitize(input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  if (src.backendType) {
    const type = clean(src.backendType, 32).toLowerCase();
    if (!TYPES.has(type)) return { ok: false, error: 'unsupported backend type' };
    out.backendType = type;
  }
  if (src.backendUrl) {
    const url = clean(src.backendUrl, 500);
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'backendUrl must start with http:// or https://' };
    out.backendUrl = url;
  }
  if (src.model) out.model = clean(src.model, 260);
  if (src.notes) out.notes = clean(src.notes, 500);
  return { ok: true, profile: out };
}

function save(name, profile) {
  const id = safeName(name);
  if (!id) return { ok: false, error: 'profile name is required' };
  const v = sanitize(profile);
  if (!v.ok) return v;
  if (!v.profile.backendType) return { ok: false, error: 'backendType is required' };
  fs.mkdirSync(DIR(), { recursive: true });
  const doc = { name: id, ...v.profile, saved: new Date().toISOString() };
  fs.writeFileSync(path.join(DIR(), id + '.json'), JSON.stringify(doc, null, 2));
  return { ok: true, profile: doc };
}

function list() {
  if (!fs.existsSync(DIR())) return [];
  const out = [];
  for (const file of fs.readdirSync(DIR()).filter((f) => f.endsWith('.json'))) {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(DIR(), file), 'utf8'));
      out.push({ name: p.name, backendType: p.backendType || '', backendUrl: p.backendUrl || '', model: p.model || '' });
    } catch (e) {}
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function get(name) {
  const id = safeName(name);
  if (!id) return null;
  try { return JSON.parse(fs.readFileSync(path.join(DIR(), id + '.json'), 'utf8')); }
  catch (e) { return null; }
}

function remove(name) {
  const id = safeName(name);
  if (!id) return { ok: false, error: 'profile name is required' };
  try { fs.unlinkSync(path.join(DIR(), id + '.json')); return { ok: true, removed: true }; }
  catch (e) { return { ok: true, removed: false }; }
}

function apply(name) {
  const p = get(name);
  if (!p) return { ok: false, error: 'profile not found' };
  try {
    const b = require('./backends');
    b.setBackend(p.backendType, p.backendUrl || undefined);
    process.env.BACKEND_TYPE = b.getType();
    process.env.BACKEND_URL = b.getUrl();
    if (p.model) process.env.QUARSCOPE_MODEL = p.model;
    const s = require('./settings').load();
    s.BACKEND_TYPE = b.getType();
    s.BACKEND_URL = b.getUrl();
    if (p.model) s.QUARSCOPE_MODEL = p.model;
    require('./settings').save(s);
    return { ok: true, name: p.name, type: b.getType(), url: b.getUrl(), model: p.model || '' };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function tools() {
  return [
    { name: 'connection_profile_list', description: 'List saved backend connection profiles.', inputSchema: { type: 'object' } },
    { name: 'connection_profile_save', description: 'Save a backend connection profile (no API keys).', inputSchema: { type: 'object', properties: { name: { type: 'string' }, profile: { type: 'object' } }, required: ['name'] } },
    { name: 'connection_profile_apply', description: 'Apply a saved backend connection profile.', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
    { name: 'connection_profile_remove', description: 'Remove a saved backend connection profile.', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
  ];
}

function dispatch(name, args) {
  args = args || {};
  if (name === 'connection_profile_list') return { ok: true, profiles: list() };
  if (name === 'connection_profile_save') return save(args.name, args.profile);
  if (name === 'connection_profile_apply') return apply(args.name);
  if (name === 'connection_profile_remove') return remove(args.name);
  throw new Error('unknown connection_profile tool: ' + name);
}

module.exports = { DIR, TYPES, sanitize, save, list, get, remove, apply, tools, dispatch };
