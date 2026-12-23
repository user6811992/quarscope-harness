// src/plugin_marketplace.js
// Plugin marketplace: discover, install, manage plugins (OpenCode-style) with categories, ratings, deps, versions.
const fs = require('fs');
const path = require('path');
const security = require('./core/security');
const ssrfGuard = require('./ssrf_guard');
const { DATA_DIR } = require('./core/config');
const crypto = require('crypto');

const REGISTRY_URL = process.env.QUARSCOPE_PLUGIN_REGISTRY || '';
const PLUGINS_DIR = () => path.join(DATA_DIR, 'plugins');
const INSTALLED_FILE = () => path.join(PLUGINS_DIR(), 'installed.json');

// Plugin names are directory names: no separators, drive letters or `..`.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function pluginDir(name) {
  const s = String(name == null ? '' : name);
  if (!NAME_RE.test(s)) return null;
  const base = PLUGINS_DIR();
  const dir = path.join(base, s);
  const realBase = security.realpathLoose(base);
  const realDir = security.realpathLoose(dir);
  if (!security.isInside(realBase, realDir)) return null;
  return { base: realBase, dir: realDir };
}

// One size/time-capped GET, SSRF-guarded (private addresses need the explicit
// QUARSCOPE_ALLOW_PRIVATE_URLS opt-out).
async function fetchText(url) {
  const r = await ssrfGuard.requestPublic(url, { timeoutMs: 20000, maxBytes: 2 * 1024 * 1024, headers: { 'User-Agent': 'QuarScope' } });
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  return r.text;
}

// Curated featured plugins (built-in catalog, always available offline)
const FEATURED = [
  { name: 'code-review', version: '1.0.0', description: 'Review code for correctness and security', category: 'development', tags: ['review', 'quality'], author: 'quarscope', license: 'MIT', rating: 4.8, downloads: 1200 },
  { name: 'doc-discipline', version: '1.0.0', description: 'Keep documentation in sync with code', category: 'documentation', tags: ['docs', 'sync'], author: 'quarscope', license: 'MIT', rating: 4.5, downloads: 800 },
  { name: 'context-compress', version: '1.0.0', description: 'Compress long context keeping errors and decisions', category: 'context', tags: ['compression', 'context'], author: 'quarscope', license: 'MIT', rating: 4.7, downloads: 950 },
  { name: 'search-before-re', version: '1.0.0', description: 'Search for existing RE work before starting', category: 'reverse-engineering', tags: ['re', 'search'], author: 'quarscope', license: 'MIT', rating: 4.6, downloads: 600 },
  { name: 'android-re', version: '1.0.0', description: 'Guide Android APK reverse engineering', category: 'reverse-engineering', tags: ['android', 're'], author: 'quarscope', license: 'MIT', rating: 4.4, downloads: 450 },
  { name: 'ui-review', version: '1.0.0', description: 'Review UI implementation against reference', category: 'design', tags: ['ui', 'review'], author: 'quarscope', license: 'MIT', rating: 4.3, downloads: 380 },
  { name: 'design-review', version: '1.0.0', description: 'Review designs for usability and accessibility', category: 'design', tags: ['design', 'a11y'], author: 'quarscope', license: 'MIT', rating: 4.2, downloads: 320 },
  { name: 'pr-review', version: '1.0.0', description: 'Review pull requests for correctness and security', category: 'development', tags: ['pr', 'review'], author: 'quarscope', license: 'MIT', rating: 4.9, downloads: 1500 },
];

function loadInstalled() { try { return JSON.parse(fs.readFileSync(INSTALLED_FILE(), 'utf8')); } catch (e) { return []; } }
function saveInstalled(list) { fs.mkdirSync(PLUGINS_DIR(), { recursive: true }); fs.writeFileSync(INSTALLED_FILE(), JSON.stringify(list, null, 2)); }
function list() { return loadInstalled(); }
function isInstalled(name) { return loadInstalled().some((p) => p.name === name); }
function getInstalled(name) { return loadInstalled().find((p) => p.name === name) || null; }

function categories() { return [...new Set(FEATURED.map((p) => p.category))].sort(); }

async function fetchRegistry() {
  if (!REGISTRY_URL) return FEATURED;
  try {
    const parsed = JSON.parse(await fetchText(REGISTRY_URL));
    return Array.isArray(parsed.plugins) ? parsed.plugins : (Array.isArray(parsed) ? parsed : []);
  } catch (e) { return []; }
}

async function search(query, opts) {
  opts = opts || {};
  const reg = await fetchRegistry();
  const all = (reg.length ? reg : FEATURED).concat(reg.length ? [] : []);
  const combined = reg.length ? reg : FEATURED;
  const q = String(query || '').toLowerCase();
  let results = combined;
  if (q) results = results.filter((p) => (p.name + ' ' + (p.description || '') + ' ' + (p.tags || []).join(' ') + ' ' + (p.category || '') + ' ' + (p.author || '')).toLowerCase().includes(q));
  if (opts.category) results = results.filter((p) => p.category === opts.category);
  if (opts.tag) results = results.filter((p) => (p.tags || []).includes(opts.tag));
  if (opts.minRating) results = results.filter((p) => (p.rating || 0) >= opts.minRating);
  // sort by rating desc, then downloads desc
  results.sort((a, b) => ((b.rating || 0) - (a.rating || 0)) || ((b.downloads || 0) - (a.downloads || 0)));
  // mark installed
  return results.map((p) => ({ ...p, installed: isInstalled(p.name), installedVersion: getInstalled(p.name)?.version }));
}

async function install(name, opts) {
  return installWithSeen(name, opts, new Set());
}

async function installWithSeen(name, opts, seen) {
  opts = opts || {};
  if (seen.has(name)) return { ok: true, name, skipped: 'dependency cycle' };
  if (seen.size > 64) return { ok: false, error: 'dependency depth limit exceeded' };
  const reg = await fetchRegistry();
  const source = (reg.length ? reg : FEATURED).find((p) => p.name === name);
  if (!source && !opts.url && !opts.content) return { ok: false, error: 'plugin not found in registry' };
  const loc = pluginDir(name);
  if (!loc) return { ok: false, error: 'invalid plugin name: ' + name };
  if (isInstalled(name) && !opts.force) return { ok: false, error: 'already installed (use force to reinstall)' };
  seen.add(name);

  const dir = loc.dir;
  fs.mkdirSync(dir, { recursive: true });

  // Download or write
  let content = opts.content || null;
  const url = opts.url || (source && source.url);
  if (url && !content) {
    try { content = await fetchText(url); } catch (e) { return { ok: false, error: 'download failed: ' + e.message }; }
  }
  if (content) security.writeFileInside(path.join(dir, 'index.js'), [loc.base], content, 'utf8');
  else security.writeFileInside(path.join(dir, 'index.js'), [loc.base], '// plugin: ' + name + '\nmodule.exports = {};\n', 'utf8');

  // Write metadata
  const meta = {
    name,
    version: (source && source.version) || opts.version || '1.0.0',
    description: (source && source.description) || opts.description || '',
    category: (source && source.category) || opts.category || 'general',
    tags: (source && source.tags) || opts.tags || [],
    author: (source && source.author) || opts.author || 'unknown',
    license: (source && source.license) || opts.license || 'MIT',
    installedAt: new Date().toISOString(),
    enabled: true,
    dependencies: (source && source.dependencies) || opts.dependencies || [],
  };
  security.writeFileInside(path.join(dir, 'meta.json'), [loc.base], JSON.stringify(meta, null, 2), 'utf8');

  // Check dependencies (the shared `seen` set stops cycles)
  const missingDeps = meta.dependencies.filter((d) => !isInstalled(d));
  if (missingDeps.length) {
    // auto-install deps
    for (const dep of missingDeps) {
      const r = await installWithSeen(dep, {}, seen);
      if (!r.ok) console.error('failed to install dep:', dep, r.error);
    }
  }

  const installed = loadInstalled().filter((p) => p.name !== name);
  installed.push(meta);
  saveInstalled(installed);
  return { ok: true, name, dir, version: meta.version, missingDeps };
}

function uninstall(name) {
  const loc = pluginDir(name);
  if (!loc) return { ok: false, error: 'invalid plugin name: ' + name };
  const installed = loadInstalled().filter((p) => p.name !== name);
  saveInstalled(installed);
  try { fs.rmSync(loc.dir, { recursive: true, force: true }); } catch (e) {}
  return { ok: true, name };
}

function enable(name) {
  const installed = loadInstalled();
  const p = installed.find((x) => x.name === name);
  if (!p) return { ok: false, error: 'not installed' };
  p.enabled = true;
  saveInstalled(installed);
  return { ok: true, name, enabled: true };
}

function disable(name) {
  const installed = loadInstalled();
  const p = installed.find((x) => x.name === name);
  if (!p) return { ok: false, error: 'not installed' };
  p.enabled = false;
  saveInstalled(installed);
  return { ok: true, name, enabled: false };
}

function update(name) {
  const installed = getInstalled(name);
  if (!installed) return { ok: false, error: 'not installed' };
  return install(name, { force: true });
}

function info(name) {
  const installed = getInstalled(name);
  if (installed) return { ...installed, installed: true };
  const featured = FEATURED.find((p) => p.name === name);
  if (featured) return { ...featured, installed: false };
  return null;
}

function stats() {
  const installed = loadInstalled();
  return {
    installed: installed.length,
    enabled: installed.filter((p) => p.enabled !== false).length,
    categories: categories(),
    featured: FEATURED.length,
  };
}

module.exports = { fetchRegistry, search, install, uninstall, list, isInstalled, getInstalled, enable, disable, update, info, stats, categories, FEATURED, PLUGINS_DIR };
