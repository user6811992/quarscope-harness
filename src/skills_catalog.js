// src/skills_catalog.js
// Import skills from a remote catalog (openai/skills-style).
// The catalog is expected to be a JSON array or { skills: [...] } with
// { name, description, url?, license?, tags? }.
const fs = require('fs');
const path = require('path');
const security = require('./core/security');
const { DATA_DIR } = require('./core/config');
const ssrfGuard = require('./ssrf_guard');

const DEFAULT_CATALOG_URL = 'https://raw.githubusercontent.com/openai/skills/main/catalog.json';

async function fetchJson(url, timeoutMs, redirects) {
  const target = url || DEFAULT_CATALOG_URL;
  const hops = redirects || 0;
  // Pinned connection + per-hop validation (redirects are followed manually).
  const r = await ssrfGuard.requestPublic(target, { timeoutMs: timeoutMs || 20000, maxBytes: 2 * 1024 * 1024 });
  if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) {
    if (hops >= 3) throw new Error('too many redirects');
    let next;
    try { next = new URL(r.headers.location, target).toString(); } catch (e) { throw new Error('invalid redirect'); }
    return fetchJson(next, timeoutMs, hops + 1);
  }
  if (r.status >= 400) throw new Error('HTTP ' + r.status);
  return JSON.parse(r.text);
}

function normalizeCatalog(data) {
  const list = Array.isArray(data) ? data : (data && (data.skills || data.items || data.catalog)) || [];
  return list.map((s) => ({
    name: String(s.name || s.id || '').trim(),
    description: String(s.description || s.summary || '').trim(),
    url: s.url || s.source || s.link || null,
    license: s.license || null,
    tags: Array.isArray(s.tags) ? s.tags : [],
    version: s.version || null,
  })).filter((s) => s.name);
}

function catalogPath() { return path.join(DATA_DIR, 'skills-catalog.json'); }

function saveCatalog(items) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(catalogPath(), JSON.stringify({ fetched: new Date().toISOString(), skills: items }, null, 2)); return true; } catch (e) { return false; }
}

function loadCatalog() {
  try { const d = JSON.parse(fs.readFileSync(catalogPath(), 'utf8')); return { fetched: d.fetched, skills: d.skills || [] }; } catch (e) { return { fetched: null, skills: [] }; }
}

async function fetchCatalog(url) {
  const data = await fetchJson(url || DEFAULT_CATALOG_URL);
  const items = normalizeCatalog(data);
  saveCatalog(items);
  return { url: url || DEFAULT_CATALOG_URL, count: items.length, skills: items };
}

// Skill names become directory names: keep a strict charset and never let the
// result be `.` or `..`.
function safeSkillName(name) {
  let s = String(name == null ? '' : name).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64);
  if (s === '.' || s === '..') s = s.replace(/\./g, '_');
  return s || null;
}

// Import a single skill from a URL into the default skills pack.
async function importSkill(url, name) {
  const res = await ssrfGuard.requestPublic(String(url || ''), {
    timeoutMs: 20000,
    maxBytes: 2 * 1024 * 1024,
    headers: { 'User-Agent': 'quarscope-skills-catalog' },
  });
  if (res.status >= 400) throw new Error('HTTP ' + res.status);
  const text = res.text;
  const id = safeSkillName(name || ('skill-' + Date.now()));
  if (!id) throw new Error('invalid skill name');
  const base = path.join(DATA_DIR, 'imported-skills');
  const dir = path.join(base, id);
  const realBase = security.realpathLoose(base);
  const realDir = security.realpathLoose(dir);
  if (!security.isInside(realBase, realDir)) throw new Error('skill path escapes the imported-skills directory');
  fs.mkdirSync(realDir, { recursive: true });
  security.writeFileInside(path.join(realDir, 'SKILL.md'), [realBase], text, 'utf8');
  return { ok: true, name: id, dir: realDir, bytes: text.length };
}

module.exports = { DEFAULT_CATALOG_URL, fetchJson, normalizeCatalog, fetchCatalog, loadCatalog, saveCatalog, importSkill, catalogPath };
