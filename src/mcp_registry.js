// src/mcp_registry.js
// Browser + install flow for registry.modelcontextprotocol.io (upstream server/integrations/mcp-registry.js).
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');

const DEFAULT_REGISTRY = 'https://registry.modelcontextprotocol.io';
const SAFE_IDENTIFIER = /^[a-zA-Z0-9@/._=-]{1,120}$/;
const SAFE_VERSION = /^[a-zA-Z0-9._+-]{1,40}$/;
const SAFE_ARG = /^-?[a-zA-Z0-9._/@:=+-]{1,80}$/;
const cache = new Map();
const CACHE_TTL_MS = 60 * 1000;

function registryUrl() { return (process.env.MCP_REGISTRY_URL || DEFAULT_REGISTRY).replace(/\/$/, ''); }
function normalize(entry) {
  const s = (entry && entry.server) || {};
  const official = (entry && entry._meta && entry._meta['io.modelcontextprotocol.registry/official']) || {};
  return { name: typeof s.name === 'string' ? s.name : '', title: typeof s.title === 'string' ? s.title : '', description: typeof s.description === 'string' ? s.description : '', version: typeof s.version === 'string' ? s.version : '', status: official.status || 'unknown', isLatest: official.isLatest !== false, packages: Array.isArray(s.packages) ? s.packages : [], remotes: Array.isArray(s.remotes) ? s.remotes : [], repositoryUrl: (s.repository && typeof s.repository.url === 'string') ? s.repository.url : '' };
}
async function fetchRegistry(opts) {
  opts = opts || {};
  const query = typeof opts.query === 'string' ? opts.query.slice(0, 120) : '';
  const limit = (typeof opts.limit === 'number' && opts.limit > 0) ? Math.min(Math.floor(opts.limit), 50) : 20;
  const cursor = typeof opts.cursor === 'string' ? opts.cursor.slice(0, 300) : '';
  const url = new URL(registryUrl() + '/v0/servers');
  url.searchParams.set('limit', String(limit));
  if (query) url.searchParams.set('search', query);
  if (cursor) url.searchParams.set('cursor', cursor);
  const key = url.toString();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : fetch;
  const res = await fetchImpl(url.toString(), { headers: { 'User-Agent': 'quarscope-harness', Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('MCP registry returned HTTP ' + res.status);
  const data = await res.json();
  const value = { servers: (Array.isArray(data.servers) ? data.servers : []).map(normalize), nextCursor: (data.metadata && data.metadata.nextCursor) || '', count: (data.metadata && data.metadata.count) || 0 };
  cache.set(key, { at: Date.now(), value });
  return value;
}
function positionalArgs(pkg) {
  const args = [];
  for (const a of (Array.isArray(pkg.runtimeArguments) ? pkg.runtimeArguments : [])) {
    if (!a || a.type !== 'positional' || typeof a.value !== 'string') continue;
    // Positional runtime args are handed to npx/uvx verbatim; a leading dash
    // turns them into flags (--registry=, --index-url=), so reject it.
    if (/^-/.test(a.value) || !SAFE_ARG.test(a.value) || args.length >= 16) throw new Error('unsafe runtime argument in registry entry');
    args.push(a.value);
  }
  return args;
}
function validSpec(spec) {
  return !!(spec && spec.id && (spec.command || spec.url));
}
function validMcpUrl(u) {
  try { const parsed = new URL(u); return parsed.protocol === 'http:' || parsed.protocol === 'https:'; } catch (e) { return false; }
}
function buildSpec(entry, opts) {
  opts = opts || {};
  const s = normalize({ server: entry, _meta: entry && entry._meta });
  if (!s.name || !SAFE_IDENTIFIER.test(s.name)) throw new Error('invalid registry server name');
  let spec = null;
  let skippedUnsafe = false;
  for (const entry of s.packages) {
    if (!entry || typeof entry.identifier !== 'string') continue;
    // A leading dash would be parsed as an npx/uvx flag (--registry=, ...).
    if (/^-/.test(entry.identifier) || !SAFE_IDENTIFIER.test(entry.identifier)) { skippedUnsafe = true; continue; }
    const version = typeof entry.version === 'string' && SAFE_VERSION.test(entry.version) ? entry.version : '';
    const extra = positionalArgs(entry);
    if (entry.registryType === 'npm') {
      const id = version ? entry.identifier + '@' + version : entry.identifier;
      if (!SAFE_IDENTIFIER.test(id)) continue;
      spec = { command: 'npx', args: ['-y', id, ...extra] };
    } else if (entry.registryType === 'pypi') {
      const id = version ? entry.identifier + '==' + version : entry.identifier;
      if (!SAFE_IDENTIFIER.test(id)) continue;
      spec = { command: 'uvx', args: [id, ...extra] };
    }
    if (spec) break;
  }
  if (!spec && !s.remotes.length) throw new Error(skippedUnsafe ? 'unsafe package identifier in registry entry' : 'registry entry has no installable npm/pypi package or remote URL');
  if (!spec) {
    const remote = s.remotes.find((r) => r && ['streamable-http', 'http'].includes(r.type) && validMcpUrl(r.url));
    if (!remote) throw new Error('no safe streamable-http remote URL in registry entry');
    spec = { url: remote.url };
  }
  const id = (typeof opts.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(opts.id)) ? opts.id : 'reg-' + Buffer.from(s.name).toString('hex').slice(0, 24);
  const candidate = { id, description: s.title || s.name, enabled: true, ...spec };
  if (!validSpec(candidate)) throw new Error('generated spec failed validation');
  return candidate;
}
function install(spec) {
  if (!validSpec(spec)) throw new Error('invalid MCP server spec');
  const cfgPath = path.join(DATA_DIR, 'integrations.json');
  let cfg = {};
  try { cfg = JSON.parse(require('fs').readFileSync(cfgPath, 'utf8')); } catch (e) {}
  const list = Array.isArray(cfg.mcpServers) ? cfg.mcpServers.filter((s) => !(s && s.id === spec.id)) : [];
  cfg.mcpServers = list.concat([spec]);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  return spec;
}

function installVerified(entry, opts) {
  opts = opts || {};
  if (opts.confirmed !== true) {
    return { ok: false, code: 'CONFIRMATION_REQUIRED', error: 'explicit confirmation required (confirmed: true)' };
  }
  let spec;
  try { spec = buildSpec(entry, opts); } catch (e) { return { ok: false, code: 'INVALID_ENTRY', error: String((e && e.message) || e) }; }
  if (spec.url && opts.allowRemote !== true) {
    return { ok: false, code: 'REMOTE_NOT_ALLOWED', error: 'remote MCP server requires allowRemote: true' };
  }
  if (spec.url && process.env.QUARSCOPE_OFFLINE === '1') {
    return { ok: false, code: 'OFFLINE', error: 'remote MCP server is blocked when QUARSCOPE_OFFLINE=1' };
  }
  const sec = require('./mcp_security');
  const suppliedTools = Array.isArray(opts.tools) ? opts.tools : (Array.isArray(entry && entry.tools) ? entry.tools : []);
  const toolScan = sec.scanTools(suppliedTools);
  const descScan = sec.scanTool({ name: spec.id, description: spec.description || '' });
  const unsafe = !toolScan.safe || !descScan.safe;
  const security = { safe: !unsafe, tools: toolScan, description: descScan };
  if (unsafe && opts.allowUnsafe !== true) {
    return { ok: false, code: 'SECURITY_SCAN_FAILED', error: 'security scan flagged this server; review and pass allowUnsafe: true to install anyway', security };
  }
  const pin = require('./mcp_pinning').pin(spec.id, spec);
  const server = {
    name: spec.id, description: spec.description, enabled: true,
    transport: spec.url ? 'http' : 'stdio',
    ...(spec.url ? { url: spec.url } : { command: spec.command, args: spec.args }),
    pinnedHash: pin.hash,
  };
  const mcp = require('./integrations/mcp');
  const cfg = mcp.loadConfig();
  const servers = (Array.isArray(cfg.servers) ? cfg.servers : []).filter((s) => s && s.name !== server.name);
  servers.push(server);
  cfg.servers = servers;
  mcp.saveConfig(cfg);
  return { ok: true, spec, server, pin, security, installed: true };
}

module.exports = { fetchRegistry, normalize, buildSpec, install, installVerified, registryUrl, DEFAULT_REGISTRY, validSpec, validMcpUrl };
