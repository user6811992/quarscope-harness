// src/mcp_usage.js
// Local-only MCP usage ledger and budget checks (Wave 4.1).
// Counts calls per server/tool/day on disk; never leaves the machine.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');

const SCHEMA = 'quarscope.mcp-usage/1';

function usageFile() {
  return process.env.QUARSCOPE_MCP_USAGE_FILE || path.join(DATA_DIR, 'mcp-usage.json');
}

function dayKey(d) {
  const date = d instanceof Date ? d : new Date(d || Date.now());
  return date.toISOString().slice(0, 10);
}

function emptyState() {
  return { schema: SCHEMA, since: new Date().toISOString(), servers: {} };
}

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(usageFile(), 'utf8'));
    if (raw && raw.schema === SCHEMA && raw.servers && typeof raw.servers === 'object' && !Array.isArray(raw.servers)) return raw;
  } catch (e) {}
  return emptyState();
}

function own(obj, key) {
  return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
}

// Assign without invoking inherited setters: `obj['__proto__'] = x` on a plain
// object mutates the prototype instead of storing a key.
function setOwn(obj, key, value) {
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
  return value;
}

function save(state) {
  try {
    const file = usageFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state, null, 2));
    return true;
  } catch (e) { return false; }
}

function safeKey(name, fallback) {
  const s = String(name == null ? '' : name).trim().slice(0, 120);
  return s || fallback;
}

function pruneDays(days, keep) {
  const keys = Object.keys(days || {}).sort();
  const remove = keys.length - (keep || 30);
  if (remove > 0) for (const k of keys.slice(0, remove)) delete days[k];
  return days;
}

function record(server, tool, opts) {
  opts = opts || {};
  const name = safeKey(server, 'mcp');
  const toolName = safeKey(tool, 'tool');
  const at = opts.at ? new Date(opts.at) : new Date();
  const iso = Number.isNaN(at.getTime()) ? new Date().toISOString() : at.toISOString();
  const day = dayKey(at);
  const state = load();
  if (!own(state.servers, name)) setOwn(state.servers, name, { calls: 0, errors: 0, lastUsedAt: null, days: {}, tools: {} });
  const s = state.servers[name];
  if (!s || typeof s !== 'object') return summary(opts.now || at);
  if (!s.days || typeof s.days !== 'object') s.days = {};
  if (!s.tools || typeof s.tools !== 'object') s.tools = {};
  s.calls = (s.calls || 0) + 1;
  if (opts.ok === false) s.errors = (s.errors || 0) + 1;
  s.lastUsedAt = iso;
  s.days = pruneDays(s.days, 30);
  if (!own(s.days, day)) setOwn(s.days, day, 0);
  s.days[day] = (s.days[day] || 0) + 1;
  if (!own(s.tools, toolName)) setOwn(s.tools, toolName, { calls: 0, errors: 0, lastUsedAt: null });
  const t = s.tools[toolName];
  t.calls = (t.calls || 0) + 1;
  if (opts.ok === false) t.errors = (t.errors || 0) + 1;
  t.lastUsedAt = iso;
  save(state);
  return summary(opts.now || at);
}

function normalizeBudget(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const key of ['maxRequestsPerDay', 'maxRequestsTotal']) {
    const v = raw[key];
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || Math.floor(n) !== n) return null;
    if (n > 0) out[key] = Math.min(Math.floor(n), 1000000000);
  }
  return Object.keys(out).length ? out : null;
}

function checkBudget(server, budget, now) {
  const b = normalizeBudget(budget);
  if (!b) return { ok: true, budget: null };
  const name = safeKey(server, 'mcp');
  const state = load();
  const s = (own(state.servers, name) && state.servers[name]) || { calls: 0, days: {} };
  const usedTotal = s.calls || 0;
  const usedToday = (s.days && s.days[dayKey(now)]) || 0;
  if (b.maxRequestsTotal != null && usedTotal >= b.maxRequestsTotal) {
    return { ok: false, code: 'MCP_BUDGET_EXCEEDED', error: 'MCP budget exceeded for ' + name + ': ' + usedTotal + '/' + b.maxRequestsTotal + ' total requests used', budget: b, usedTotal, usedToday };
  }
  if (b.maxRequestsPerDay != null && usedToday >= b.maxRequestsPerDay) {
    return { ok: false, code: 'MCP_BUDGET_EXCEEDED', error: 'MCP budget exceeded for ' + name + ': ' + usedToday + '/' + b.maxRequestsPerDay + ' requests used today', budget: b, usedTotal, usedToday };
  }
  return { ok: true, budget: b, usedTotal, usedToday };
}

function summary(opts) {
  opts = opts || {};
  const state = load();
  const today = dayKey(opts.now);
  const servers = {};
  for (const [name, s] of Object.entries(state.servers || {})) {
    if (!s || typeof s !== 'object') continue;
    const tools = {};
    for (const [t, info] of Object.entries((s && s.tools) || {})) {
      if (!info || typeof info !== 'object') continue;
      setOwn(tools, t, { calls: info.calls || 0, errors: info.errors || 0, lastUsedAt: info.lastUsedAt || null });
    }
    setOwn(servers, name, {
      calls: s.calls || 0,
      errors: s.errors || 0,
      todayCalls: (s.days && s.days[today]) || 0,
      lastUsedAt: s.lastUsedAt || null,
      days: s.days || {},
      tools,
    });
  }
  return { schema: SCHEMA, since: state.since || null, today, servers };
}

function reset(server) {
  const state = load();
  if (server) delete state.servers[safeKey(server, 'mcp')];
  else state.servers = {};
  save(state);
  return summary();
}

module.exports = { SCHEMA, usageFile, dayKey, load, save, record, normalizeBudget, checkBudget, summary, reset };
