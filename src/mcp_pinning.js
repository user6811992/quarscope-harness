// src/mcp_pinning.js
// MCP server pinning: hash server config and tool definitions, detect drift.
const crypto = require('crypto');
const db = require('./storage/db');

function hash(config) { return crypto.createHash('sha256').update(JSON.stringify(config || {})).digest('hex'); }
function sha256(text) { return crypto.createHash('sha256').update(String(text)).digest('hex'); }

function pin(name, config) {
  const h = hash(config);
  try { db.get().prepare('INSERT OR REPLACE INTO mcp_pins (name, hash, created) VALUES (?,?,?)').run(name, h, new Date().toISOString()); } catch (e) {}
  return { name, hash: h };
}
function verify(name, config) {
  let row = null;
  try { row = db.get().prepare('SELECT hash FROM mcp_pins WHERE name = ?').get(name); } catch (e) {}
  const current = hash(config);
  return { ok: !!row && row.hash === current, pinned: row ? row.hash : null, current, drift: !!row && row.hash !== current };
}
function list() { try { return db.get().prepare('SELECT * FROM mcp_pins').all(); } catch (e) { return []; } }

// A hostile server can return a tool schema nested thousands of levels deep:
// JSON.parse accepts it but unbounded recursion (here or in JSON.stringify)
// overflows the stack. Real schemas are < 20 levels, so refuse anything past
// these limits and let the caller fail closed.
const MAX_DEPTH = 256;
const MAX_NODES = 1000000;

function canonical(value) {
  let nodes = 0;
  function walk(v, depth) {
    if (depth > MAX_DEPTH) throw new Error('value is nested too deeply to hash safely (max ' + MAX_DEPTH + ' levels)');
    if (++nodes > MAX_NODES) throw new Error('value has too many nodes to hash safely (max ' + MAX_NODES + ')');
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    if (v && typeof v === 'object') {
      const out = {};
      for (const k of Object.keys(v).sort()) {
        if (v[k] === undefined || typeof v[k] === 'function') continue;
        out[k] = walk(v[k], depth + 1);
      }
      return out;
    }
    return v;
  }
  return walk(value, 0);
}
function stableStringify(value) { return JSON.stringify(canonical(value)); }

// Registry-installed servers pin the launch spec ({id, description, enabled,
// command/args or url}); saved mcp.json entries also carry transport/name.
function serverSpecForm(server) {
  const s = server || {};
  const out = { id: s.name || s.id || '', description: s.description || '', enabled: s.enabled !== false };
  if (s.url) out.url = s.url;
  else { out.command = s.command || ''; out.args = Array.isArray(s.args) ? s.args : []; }
  return out;
}

function verifyServerConfig(name, server) {
  let row = null;
  try { row = db.get().prepare('SELECT hash FROM mcp_pins WHERE name = ?').get(name); } catch (e) {}
  const candidates = [hash(server), hash(serverSpecForm(server))];
  const advertised = server && typeof server.pinnedHash === 'string' && server.pinnedHash ? server.pinnedHash : null;
  if (!row && !advertised) return { ok: false, pinned: null, current: candidates[0], drift: false, firstSeen: true };
  const dbOk = !row || candidates.includes(row.hash);
  const advertisedOk = !advertised || candidates.includes(advertised);
  const drift = !(dbOk && advertisedOk);
  return { ok: !drift, pinned: advertised || (row && row.hash) || null, current: candidates[0], drift, firstSeen: false };
}

function normalizeTool(tool) {
  const f = (tool && tool.function) || tool || {};
  const schema = f.inputSchema && typeof f.inputSchema === 'object' ? f.inputSchema : (f.parameters && typeof f.parameters === 'object' ? f.parameters : null);
  return {
    name: String(f.name || ''),
    description: String(f.description || ''),
    inputSchema: schema,
    annotations: f.annotations && typeof f.annotations === 'object' ? f.annotations : null,
  };
}

function toolSnapshot(tools) {
  const list = (Array.isArray(tools) ? tools : []).map(normalizeTool).filter((t) => t.name)
    .sort((a, b) => a.name.localeCompare(b.name));
  return { hash: sha256(stableStringify(list)), tools: list };
}

function diffTools(previous, current) {
  const prev = new Map((previous || []).map((t) => [t.name, t]));
  const next = new Map((current || []).map((t) => [t.name, t]));
  const added = [...next.keys()].filter((n) => !prev.has(n)).sort();
  const removed = [...prev.keys()].filter((n) => !next.has(n)).sort();
  const changed = [];
  for (const name of [...next.keys()].filter((n) => prev.has(n)).sort()) {
    const a = prev.get(name);
    const b = next.get(name);
    const fields = [];
    if (String(a.description || '') !== String(b.description || '')) fields.push('description');
    if (stableStringify(a.inputSchema || null) !== stableStringify(b.inputSchema || null)) fields.push('inputSchema');
    if (stableStringify(a.annotations || null) !== stableStringify(b.annotations || null)) fields.push('annotations');
    if (fields.length) changed.push({ name, fields });
  }
  return { added, removed, changed };
}

function ensureToolTable() {
  db.get().exec('CREATE TABLE IF NOT EXISTS mcp_tool_pins (name TEXT PRIMARY KEY, hash TEXT, snapshot TEXT, updated TEXT)');
}

function pinTools(name, tools) {
  const snap = toolSnapshot(tools);
  try {
    ensureToolTable();
    db.get().prepare('INSERT OR REPLACE INTO mcp_tool_pins (name, hash, snapshot, updated) VALUES (?,?,?,?)')
      .run(name, snap.hash, JSON.stringify(snap.tools), new Date().toISOString());
  } catch (e) {}
  return { name, hash: snap.hash, count: snap.tools.length };
}

function verifyTools(name, tools) {
  const current = toolSnapshot(tools);
  let row = null;
  try { ensureToolTable(); row = db.get().prepare('SELECT hash, snapshot FROM mcp_tool_pins WHERE name = ?').get(name); } catch (e) {}
  if (!row) return { ok: false, firstSeen: true, pinned: null, current: current.hash, drift: false, diff: null };
  if (row.hash === current.hash) return { ok: true, firstSeen: false, pinned: row.hash, current: current.hash, drift: false, diff: null };
  let previous = [];
  try { previous = JSON.parse(row.snapshot || '[]'); } catch (e) {}
  return { ok: false, firstSeen: false, pinned: row.hash, current: current.hash, drift: true, diff: diffTools(previous, current.tools) };
}

function reviewServer(name, server, tools, opts) {
  opts = opts || {};
  const cleanName = String(name || (server && server.name) || 'mcp');
  const configCheck = verifyServerConfig(cleanName, server);
  let configPinned = false;
  if (configCheck.firstSeen) {
    try { pin(cleanName, server); configPinned = true; } catch (e) {}
  }
  const toolCheck = verifyTools(cleanName, tools);
  let toolsPinned = false;
  if (toolCheck.firstSeen) {
    pinTools(cleanName, tools);
    toolsPinned = true;
  }
  let sec;
  try {
    sec = require('./mcp_security').scanSurface({ tools, resources: opts.resources, prompts: opts.prompts });
  } catch (e) {
    sec = { safe: false, unsafe: [{ name: cleanName, kind: 'server', issues: [{ type: 'scan-error', detail: String((e && e.message) || e) }] }] };
  }
  const findings = (sec.unsafe || []).map((u) => ({ name: u.name, kind: u.kind || 'tool', issues: u.issues || [] }));
  const configDrift = !!configCheck.drift;
  const toolDrift = !!toolCheck.drift;
  return {
    name: cleanName,
    pinned: !!(configPinned || configCheck.pinned || toolsPinned || toolCheck.pinned),
    firstSeen: !!(configCheck.firstSeen || toolCheck.firstSeen),
    configDrift,
    toolDrift,
    toolHash: toolCheck.current,
    pinnedToolHash: toolCheck.pinned,
    diff: toolCheck.diff || null,
    security: { safe: sec.safe, findings },
    untrusted: true,
    needsReview: configDrift || toolDrift || !sec.safe,
  };
}

module.exports = {
  hash, pin, verify, list, stableStringify, serverSpecForm, verifyServerConfig,
  toolSnapshot, diffTools, pinTools, verifyTools, reviewServer,
};
