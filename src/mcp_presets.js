// src/mcp_presets.js
// Curated, safe-by-default configurations for MCP servers (Wave 3D).
// No binaries or Python environments are bundled: presets only build launch specs
// for user-installed servers; online presets require explicit opt-in.
const path = require('path');
const security = require('./core/security');
// Validate the project root before interpolating it into preset argv.
function validateProjectRoot(root) {
  const s = typeof security.validateProjectRoot === 'function'
    ? security.validateProjectRoot(root)
    : path.resolve(String(root || process.cwd()));
  if (typeof s !== 'string' || !s || /[\r\n\0&^|;`$()]/.test(s)) {
    throw new Error('invalid project root for MCP preset');
  }
  return s;
}

function workspacePreset(label, url) {
  return {
    label: 'Google ' + label + ' MCP (online; BYO OAuth bearer token)',
    url,
    online: true,
    requiresUserInstall: true,
    requiresEnv: ['QUARSCOPE_WORKSPACE_ACCESS_TOKEN'],
    tokenEnv: 'QUARSCOPE_WORKSPACE_ACCESS_TOKEN',
    note: 'Official Google Workspace remote MCP endpoint (Streamable HTTP). Use your own Google Cloud project/OAuth client, enable the matching Workspace MCP service, and set QUARSCOPE_WORKSPACE_ACCESS_TOKEN to a short-lived bearer token. See docs/MCP-GATEWAYS.md.',
  };
}

const PRESETS = {
  fs: { label: 'Filesystem (scoped to project root)', runtime: 'npx', args: (ctx) => ['-y', '@modelcontextprotocol/server-filesystem', ctx.root], scopeRoot: true },
  git: { label: 'Git (read-only tools, project repository)', runtime: 'uvx', args: (ctx) => ['mcp-server-git', '--repository', ctx.root], readOnly: true },
  fetch: { label: 'Fetch (URLs re-checked against SSRF guard)', runtime: 'uvx', args: () => ['mcp-server-fetch'] },
  memory: { label: 'Memory (knowledge graph)', runtime: 'npx', args: () => ['-y', '@modelcontextprotocol/server-memory'] },
  seq: { label: 'Sequential Thinking', runtime: 'npx', args: () => ['-y', '@modelcontextprotocol/server-sequential-thinking'] },
  time: { label: 'Time / timezone conversion', runtime: 'uvx', args: () => ['mcp-server-time'] },
  docling: {
    label: 'Docling (local document conversion; user-installed uvx)',
    runtime: 'uvx', args: () => ['--from', 'docling-mcp', 'docling-mcp'],
    requiresUserInstall: true,
    note: 'Install uv/uvx yourself; no Python environment is bundled.',
  },
  browser: {
    label: 'Browser automation (Playwright MCP; local browser)',
    runtime: 'npx', args: () => ['-y', '@playwright/mcp@latest'],
    requiresUserInstall: true,
    note: 'Uses a locally installed browser; run in a disposable profile for untrusted pages.',
  },
  firecrawl: {
    label: 'Firecrawl (online search/scrape; opt-in, requires FIRECRAWL_API_KEY)',
    runtime: 'npx', args: () => ['-y', 'firecrawl-mcp'],
    online: true, requiresEnv: ['FIRECRAWL_API_KEY'],
  },
  github: {
    label: 'GitHub (online; requires GITHUB_PERSONAL_ACCESS_TOKEN)',
    runtime: 'npx', args: () => ['-y', '@modelcontextprotocol/server-github'],
    online: true, requiresEnv: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
  },
  sqlite: {
    label: 'SQLite (local database inside the project root)',
    runtime: 'uvx', args: (ctx) => ['mcp-server-sqlite', '--db-path', path.join(ctx.root, 'quarscope.db')],
    requiresUserInstall: true, scopeRoot: true,
  },
  ghidra: {
    label: 'Ghidra MCP (user-installed ghidra-mcp binary)',
    runtime: () => process.env.QUARSCOPE_GHIDRA_MCP_BIN || 'ghidra-mcp',
    args: () => [],
    requiresUserInstall: true,
    note: 'Set QUARSCOPE_GHIDRA_MCP_BIN to the user-installed server binary.',
  },
  rea: {
    label: 'REA (morluto/rea local MCP server; user-installed rea-agents@7.2.0)',
    runtime: () => process.env.QUARSCOPE_REA_MCP_BIN || 'rea',
    args: () => ['mcp'],
    requiresUserInstall: true,
    note: 'Install/update user-side: npx rea-agents@7.2.0 setup (or npm i -g rea-agents@7.2.0). Node ^22.23.4 || ^24.22.1 || >=26.12.1. Set QUARSCOPE_REA_MCP_BIN to override the rea launcher.',
  },
};

// Official GA Google Workspace remote MCP servers (Streamable HTTP). Presets
// use the self-mode endpoint where available (no form-elicitation dependency);
// users who support elicitation can set the /mcp/v1 URL in mcp.json manually.
const WORKSPACE_PRESETS = {
  workspace_gmail: workspacePreset('Gmail', 'https://gmailmcp.googleapis.com/mcp/v1self'),
  workspace_drive: workspacePreset('Drive', 'https://drivemcp.googleapis.com/mcp/v1self'),
  workspace_docs: workspacePreset('Docs', 'https://docsmcp.googleapis.com/mcp/v1self'),
  workspace_sheets: workspacePreset('Sheets', 'https://sheetsmcp.googleapis.com/mcp/v1self'),
  workspace_slides: workspacePreset('Slides', 'https://slidesmcp.googleapis.com/mcp/v1self'),
  workspace_calendar: workspacePreset('Calendar', 'https://calendarmcp.googleapis.com/mcp/v1self'),
  workspace_chat: workspacePreset('Chat', 'https://chatmcp.googleapis.com/mcp/v1self'),
  workspace_tasks: workspacePreset('Tasks', 'https://tasksmcp.googleapis.com/mcp/v1self'),
  workspace_people: workspacePreset('People API', 'https://people.googleapis.com/mcp/v1'),
};
Object.assign(PRESETS, WORKSPACE_PRESETS);

function wrap(command, args) {
  if (process.platform === 'win32') return { command: 'cmd', args: ['/c', command, ...args] };
  return { command, args };
}

function runtimeOf(def) {
  return typeof def.runtime === 'function' ? def.runtime() : def.runtime;
}

function presetAvailability(id, opts) {
  opts = opts || {};
  const def = PRESETS[id];
  if (!def) return { ok: false, error: 'unknown preset: ' + id };
  const missingEnv = (def.requiresEnv || []).filter((k) => !process.env[k]);
  if (def.online && process.env.QUARSCOPE_OFFLINE === '1') {
    return { ok: false, code: 'OFFLINE', error: id + ' is an online preset and QUARSCOPE_OFFLINE=1' };
  }
  if (missingEnv.length && !opts.allowMissingEnv) {
    return { ok: false, code: 'MISSING_ENV', error: id + ' requires environment variable(s): ' + missingEnv.join(', '), missingEnv };
  }
  return { ok: true, missingEnv };
}

function presetCatalog(opts) {
  opts = opts || {};
  return Object.entries(PRESETS).map(([id, def]) => {
    const av = presetAvailability(id, opts);
    return {
      id, label: def.label, runtime: def.url ? 'http' : runtimeOf(def),
      url: def.url || null, transport: def.url ? 'http' : 'stdio',
      online: !!def.online, readOnly: !!def.readOnly, scopeRoot: !!def.scopeRoot,
      requiresUserInstall: !!def.requiresUserInstall, requiresEnv: def.requiresEnv || [],
      note: def.note || '', available: av.ok,
      reason: av.ok ? null : av.error,
    };
  });
}

function validatePresetSpec(spec) {
  const problems = [];
  if (!spec || typeof spec !== 'object') return { ok: false, problems: ['spec must be an object'] };
  if (!spec.id || !/^[a-zA-Z0-9._-]{1,80}$/.test(String(spec.id))) problems.push('invalid id');
  if (spec.url) {
    try {
      const u = new URL(spec.url);
      if (!/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password) problems.push('invalid url');
    } catch (e) { problems.push('invalid url'); }
    if (spec.transport && spec.transport !== 'http') problems.push('unsupported transport');
    if (spec.tokenEnv && !/^[A-Z][A-Z0-9_]{1,80}$/.test(spec.tokenEnv)) problems.push('invalid tokenEnv');
  } else {
    if (!spec.command || typeof spec.command !== 'string' || /[\r\n\0]/.test(spec.command)) problems.push('invalid command');
    if (!Array.isArray(spec.args) || spec.args.length > 32) problems.push('invalid args list');
    else for (const a of spec.args) {
      if (typeof a !== 'string' || /[\r\n\0]/.test(a) || /(&&|\|\||[|`;]|\$\()/.test(a)) { problems.push('unsafe argument'); break; }
    }
  }
  return { ok: problems.length === 0, problems };
}

function buildPresets(ids, projectRoot, opts) {
  opts = opts || {};
  const root = (typeof validateProjectRoot === 'function') ? validateProjectRoot(projectRoot) : projectRoot;
  const wanted = Array.isArray(ids) && ids.length ? ids : Object.keys(PRESETS);
  const out = [];
  for (const id of wanted) {
    const def = PRESETS[id];
    if (!def) continue;
    if (!presetAvailability(id, opts).ok && id !== 'fs' && id !== 'git' && id !== 'fetch' && id !== 'memory' && id !== 'seq' && id !== 'time') continue;
    if (def.url) {
      const spec = { id: 'preset-' + id, name: 'preset-' + id, description: def.label, enabled: true, transport: 'http', url: def.url, online: true };
      if (def.tokenEnv) spec.tokenEnv = def.tokenEnv;
      out.push(spec);
      continue;
    }
    const run = wrap(runtimeOf(def), def.args({ root }));
    const spec = { id: 'preset-' + id, name: 'preset-' + id, description: def.label, enabled: true, ...run };
    if (def.scopeRoot) spec.scopeRoot = root;
    if (def.readOnly) spec.readOnly = true;
    if (def.online) spec.online = true;
    out.push(spec);
  }
  return out;
}

module.exports = { buildPresets, PRESETS, WORKSPACE_PRESETS, wrap, presetCatalog, presetAvailability, validatePresetSpec };
