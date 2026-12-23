// src/mcpb.js
// Desktop extensions (.mcpb): one-click local MCP server install bundles (modelcontextprotocol/mcpb).
const fs = require('fs');
const path = require('path');
const security = require('./core/security');
const { DATA_DIR } = require('./core/config');

// Bundle names become directory names and MCP server ids: keep them to a
// strict charset so no separator, drive letter or `..` can escape the base.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function bundleDir(name) {
  const s = String(name == null ? '' : name);
  if (!NAME_RE.test(s)) return null;
  const base = path.join(DATA_DIR, 'mcpb');
  const dir = path.join(base, s);
  const realBase = security.realpathLoose(base);
  const realDir = security.realpathLoose(dir);
  if (!security.isInside(realBase, realDir)) return null;
  return { base: realBase, dir: realDir };
}

function install(bundlePath) {
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(bundlePath, 'utf8')); } catch (e) { return { ok: false, error: 'invalid bundle: ' + e.message }; }
  if (!manifest.name || !manifest.command) return { ok: false, error: 'bundle missing name/command' };
  const loc = bundleDir(manifest.name);
  if (!loc) return { ok: false, error: 'invalid bundle name: ' + manifest.name };
  fs.mkdirSync(loc.dir, { recursive: true });
  security.writeFileInside(path.join(loc.dir, 'manifest.json'), [loc.base], JSON.stringify(manifest, null, 2), 'utf8');
  // register in mcp config (stdio), merging into the full config so other
  // servers are not lost
  const cfg = { name: manifest.name, transport: 'stdio', command: manifest.command, args: manifest.args || [] };
  try {
    const mcp = require('./integrations/mcp');
    if (mcp.saveConfig) {
      const full = mcp.loadConfig ? mcp.loadConfig() : { servers: [] };
      const servers = (Array.isArray(full.servers) ? full.servers : []).filter((s) => !(s && s.name === cfg.name));
      full.servers = servers.concat([cfg]);
      mcp.saveConfig(full);
    }
  } catch (e) {}
  return { ok: true, name: manifest.name, dir: loc.dir, config: cfg };
}
function list() {
  const base = path.join(DATA_DIR, 'mcpb');
  try { return fs.readdirSync(base).filter((d) => { try { return !fs.lstatSync(path.join(base, d)).isSymbolicLink() && fs.statSync(path.join(base, d)).isDirectory(); } catch (e) { return false; } }).map((d) => { try { return JSON.parse(fs.readFileSync(path.join(base, d, 'manifest.json'), 'utf8')); } catch (e) { return { name: d }; } }); } catch (e) { return []; }
}

module.exports = { install, list };
