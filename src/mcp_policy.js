// src/mcp_policy.js
// Per-server/per-tool policy for MCP calls (Wave 4.4).
// Actions: allow | ask | deny. Local JSON file, no network.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');

const SCHEMA = 'quarscope.mcp-policy/1';
const ACTIONS = new Set(['allow', 'ask', 'deny']);

function policyFile(opts) {
  return (opts && opts.file) || process.env.QUARSCOPE_MCP_POLICY_FILE || path.join(DATA_DIR, 'mcp-policy.json');
}

function emptyPolicy() {
  return { schema: SCHEMA, defaultAction: 'allow', onlineDefaultAction: null, servers: {} };
}

function isInvalidPolicyShape(raw) {
  if (raw == null) return false; // callers may pass "no policy" to evaluate()
  if (typeof raw !== 'object' || Array.isArray(raw)) return true;
  if (raw.schema != null && raw.schema !== SCHEMA) return true;
  if (raw.defaultAction != null && (typeof raw.defaultAction !== 'string' || !ACTIONS.has(raw.defaultAction.toLowerCase()))) return true;
  if (raw.servers != null && (typeof raw.servers !== 'object' || Array.isArray(raw.servers))) return true;
  return false;
}

function normalizePolicy(raw) {
  // A malformed/wrong-shape policy document fails closed instead of becoming
  // allow-all; absence of a policy still uses the default allow policy.
  const base = emptyPolicy();
  if (isInvalidPolicyShape(raw)) return Object.assign(base, { defaultAction: 'deny' });
  if (!raw) return base;
  const action = (v) => (typeof v === 'string' && ACTIONS.has(v.toLowerCase()) ? v.toLowerCase() : null);
  if (action(raw.defaultAction)) base.defaultAction = action(raw.defaultAction);
  if (raw.onlineDefaultAction == null || raw.onlineDefaultAction === '') base.onlineDefaultAction = null;
  else if (action(raw.onlineDefaultAction)) base.onlineDefaultAction = action(raw.onlineDefaultAction);
  const servers = raw.servers && typeof raw.servers === 'object' ? raw.servers : {};
  for (const [name, def] of Object.entries(servers).slice(0, 100)) {
    if (!name || !def || typeof def !== 'object') continue;
    const out = {};
    const sa = action(def.action);
    if (sa) out.action = sa;
    if (def.reason) out.reason = String(def.reason).slice(0, 200);
    const tools = def.tools && typeof def.tools === 'object' ? def.tools : {};
    out.tools = {};
    for (const [tool, rule] of Object.entries(tools).slice(0, 200)) {
      if (!tool) continue;
      if (typeof rule === 'string' && action(rule)) out.tools[tool] = { action: action(rule) };
      else if (rule && typeof rule === 'object' && action(rule.action)) out.tools[tool] = { action: action(rule.action), reason: rule.reason ? String(rule.reason).slice(0, 200) : undefined };
    }
    base.servers[String(name).slice(0, 120)] = out;
  }
  return base;
}

function loadPolicy(opts) {
  const file = policyFile(opts);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e && e.code === 'ENOENT') return emptyPolicy(); return Object.assign(emptyPolicy(), { defaultAction: 'deny', error: 'unreadable policy file' }); }
  try {
    const raw = JSON.parse(text);
    const normalized = normalizePolicy(raw);
    return isInvalidPolicyShape(raw) ? Object.assign(normalized, { error: 'invalid policy file' }) : normalized;
  } catch (e) { return Object.assign(emptyPolicy(), { defaultAction: 'deny', error: 'invalid policy file' }); }
}

function savePolicy(raw, opts) {
  const policy = normalizePolicy(raw);
  const file = policyFile(opts);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(policy, null, 2));
    return { ok: true, file, policy };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
}

function evaluate(policy, ctx) {
  const p = normalizePolicy(policy || emptyPolicy());
  ctx = ctx || {};
  const server = String(ctx.server || '');
  const tool = String(ctx.tool || '');
  const online = ctx.online === true;
  const def = p.servers && p.servers[server] ? p.servers[server] : null;
  let action = p.defaultAction;
  let rule = 'default';
  let reason = '';
  if (online && p.onlineDefaultAction) { action = p.onlineDefaultAction; rule = 'online-default'; }
  if (def && def.action) { action = def.action; rule = 'server:' + server; reason = def.reason || ''; }
  if (def && def.tools && def.tools[tool] && def.tools[tool].action) {
    action = def.tools[tool].action; rule = 'tool:' + server + '/' + tool; reason = def.tools[tool].reason || reason;
  }
  if (ctx.offline === true && online && action === 'allow') {
    action = 'deny'; rule = 'offline-gate'; reason = 'online MCP server blocked while offline';
  }
  return { allowed: action !== 'deny', action, requiresApproval: action === 'ask', rule, reason };
}

function checkCall(serverConfig, tool, opts) {
  opts = opts || {};
  const policy = opts.policy || loadPolicy(opts);
  const name = (serverConfig && (serverConfig.name || serverConfig.server)) || 'mcp';
  const online = serverConfig ? require('./integrations/mcp').isOnline(serverConfig) : false;
  const verdict = evaluate(policy, { server: name, tool, online, offline: opts.offline });
  if (verdict.action === 'deny') {
    return Object.assign({ ok: false, code: 'MCP_POLICY_DENIED', error: 'MCP policy denied ' + name + '/' + tool + ' (' + verdict.rule + ')' }, verdict);
  }
  return Object.assign({ ok: true }, verdict);
}

module.exports = { SCHEMA, policyFile, emptyPolicy, normalizePolicy, loadPolicy, savePolicy, evaluate, checkCall };
