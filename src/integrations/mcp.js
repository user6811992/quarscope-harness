// src/integrations/mcp.js
// Minimal MCP client (stdio transport). Supports initialize, tools/list, tools/call.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../core/config');
const { readCapped } = require('../http_utils');
const mcpUsage = require('../mcp_usage');
const mcpPolicy = require('../mcp_policy');
const mcpPinning = require('../mcp_pinning');

// Untrusted servers must not be able to exhaust harness memory/disk.
const MAX_MESSAGE_BYTES = Number(process.env.QUARSCOPE_MCP_MAX_MESSAGE) > 0 ? Number(process.env.QUARSCOPE_MCP_MAX_MESSAGE) : 8 * 1024 * 1024;
const MAX_HTTP_BODY_BYTES = Number(process.env.QUARSCOPE_MCP_MAX_RESPONSE) > 0 ? Number(process.env.QUARSCOPE_MCP_MAX_RESPONSE) : 8 * 1024 * 1024;
const MAX_LOG_BYTES = Number(process.env.QUARSCOPE_MCP_MAX_LOG) > 0 ? Number(process.env.QUARSCOPE_MCP_MAX_LOG) : 1024 * 1024;

function logFileFor(name) {
  return path.join(DATA_DIR, 'mcp-' + String(name || 'server').replace(/[^A-Za-z0-9_-]/g, '') + '.log');
}

function appendLog(name, data) {
  try {
    const file = logFileFor(name);
    let size = 0;
    try { size = fs.statSync(file).size; } catch (e) {}
    if (size >= MAX_LOG_BYTES) {
      // Keep one rotated file; never let a chatty server fill the disk.
      try { fs.rmSync(file + '.1', { force: true }); } catch (e) {}
      try { fs.renameSync(file, file + '.1'); } catch (e) { try { fs.unlinkSync(file); } catch (e2) {} }
      size = 0;
    }
    const room = MAX_LOG_BYTES - size;
    if (room <= 0) return;
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
    fs.appendFileSync(file, buf.length > room ? buf.subarray(0, room) : buf);
  } catch (e) {}
}

async function readBodyCapped(res, cap) {
  if (res && res.body && typeof res.body.getReader === 'function') return readCapped(res, cap);
  // Test doubles / runtimes without a stream body: still bound what we keep.
  const text = await res.text();
  return text.length > cap ? text.slice(0, cap) : text;
}

function isTimeoutError(e) {
  if (!e) return false;
  if (e.name === 'TimeoutError' || e.code === 'ETIMEDOUT') return true;
  const msg = String(e.message || '');
  return /^timeout:/.test(msg) || /\btimed? ?out\b/i.test(msg);
}

function reviewHost(server, client) {
  const name = (server && server.name) || 'mcp';
  try {
    client.hostState = mcpPinning.reviewServer(name, server, client.tools || [], { resources: client.resources, prompts: client.prompts });
  } catch (e) {
    // Fail closed: a review that could not complete (e.g. a schema too deep to
    // hash) must never be treated as a clean review.
    const error = String((e && e.message) || e);
    client.hostState = {
      name, pinned: false, untrusted: true, needsReview: true, error,
      security: { safe: false, findings: [{ name, kind: 'server', issues: [{ type: 'review-error', detail: error }] }] },
      diff: null,
    };
  }
  return client.hostState;
}

function hostReviewError(name, toolName) {
  const err = new Error('MCP host review required for ' + name + '/' + toolName + ' (server tools/config changed or security scan flagged definitions)');
  err.code = 'MCP_HOST_REVIEW_REQUIRED';
  return err;
}

function isOnline(server) {
  if (!server || typeof server !== 'object') return false;
  if (server.online === true) return true;
  const transport = String(server.transport || '').toLowerCase();
  return transport === 'http' || transport === 'sse' || !!server.url;
}

function budgetFor(name) {
  try {
    const cfg = loadConfig();
    const b = (cfg.budgets && cfg.budgets[name]) || (Array.isArray(cfg.servers) ? (cfg.servers.find((s) => s && s.name === name) || {}).budget : null);
    return mcpUsage.normalizeBudget(b);
  } catch (e) { return null; }
}

function setBudget(name, budget) {
  const clean = String(name == null ? '' : name).trim();
  if (!clean) return { ok: false, error: 'server name is required' };
  const normalized = mcpUsage.normalizeBudget(budget);
  const anySet = budget && ['maxRequestsPerDay', 'maxRequestsTotal'].some((k) => budget[k] !== undefined && budget[k] !== null && budget[k] !== '');
  if (anySet && !normalized) {
    return { ok: false, error: 'budget caps must be non-negative integers (0/blank clears the cap)' };
  }
  const cfg = loadConfig();
  cfg.budgets = cfg.budgets && typeof cfg.budgets === 'object' ? cfg.budgets : {};
  if (normalized) cfg.budgets[clean] = normalized; else delete cfg.budgets[clean];
  saveConfig(cfg);
  return { ok: true, name: clean, budget: normalized || null };
}

async function guardedCall(server, toolName, fn, opts, client) {
  const name = (server && server.name) || 'mcp';
  const policy = mcpPolicy.checkCall(server, toolName, { offline: require('../core/config').isOffline() });
  if (!policy.ok) {
    const err = new Error(policy.error);
    err.code = policy.code;
    throw err;
  }
  if (policy.requiresApproval && !(opts && opts.approved === true)) {
    const err = new Error('MCP approval required for ' + name + '/' + toolName + ' (' + policy.rule + ')');
    err.code = 'MCP_APPROVAL_REQUIRED';
    throw err;
  }
  const host = client && client.hostState;
  if (host && host.needsReview && !(opts && opts.approved === true)) throw hostReviewError(name, toolName);
  const budget = budgetFor(name);
  const check = mcpUsage.checkBudget(name, budget);
  if (!check.ok) {
    const err = new Error(check.error);
    err.code = check.code;
    throw err;
  }
  try {
    const r = await fn();
    try { mcpUsage.record(name, toolName, { ok: !(r && r.isError === true), online: isOnline(server) }); } catch (e) {}
    return r;
  } catch (e) {
    try { mcpUsage.record(name, toolName, { ok: false, online: isOnline(server) }); } catch (e2) {}
    throw e;
  }
}

function loadConfig() {
  const p = path.join(DATA_DIR, 'mcp.json');
  if (!fs.existsSync(p)) return { servers: [] };
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return { servers: [] }; }
}

function saveConfig(cfg) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, 'mcp.json'), JSON.stringify(cfg, null, 2));
}

class McpHttpClient {
  constructor(server) {
    this.server = server;
    this.url = server.url;
    this.headers = Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, server.headers || {});
    if (server.apiKey) this.headers['Authorization'] = 'Bearer ' + server.apiKey;
    else if (server.tokenEnv && process.env[server.tokenEnv]) this.headers['Authorization'] = 'Bearer ' + process.env[server.tokenEnv];
    this.id = 0;
    this.tools = [];
    this.resources = [];
    this.prompts = [];
    this.serverInfo = null;
    this.capabilities = {};
    this.hostState = null;
    // A hung server must not block the agent forever.
    this.timeoutMs = Number(server.timeoutMs) || 60000;
  }
  async start(retries) {
    retries = retries || 3;
    let lastErr;
    for (let i = 0; i < retries; i++) {
      try {
        const init = await this._request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'quarscope-harness', version: '0.2.0' } });
        this.serverInfo = (init && init.serverInfo) || null;
        this.capabilities = (init && init.capabilities) || {};
        await this._notify('notifications/initialized', {});
        const r = await this._request('tools/list', {});
        this.tools = (r && r.tools) || [];
        reviewHost(this.server, this);
        return this;
      } catch (e) {
        lastErr = e;
        await new Promise((res) => setTimeout(res, 500 * (i + 1)));
      }
    }
    throw lastErr;
  }
  async _request(method, params) {
    const id = ++this.id;
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const r = await fetch(this.url, { method: 'POST', headers: this.headers, body, signal: AbortSignal.timeout(this.timeoutMs) });
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.delivered = true; throw e; }
    const ct = r.headers.get('content-type') || '';
    if (ct.includes('text/event-stream')) {
      // read SSE until a message with our id
      const text = await readBodyCapped(r, MAX_HTTP_BODY_BYTES);
      if (text.length >= MAX_HTTP_BODY_BYTES) { const e = new Error('MCP response exceeded ' + MAX_HTTP_BODY_BYTES + ' bytes'); e.delivered = true; throw e; }
      const lines = text.split('\n');
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        try {
          const msg = JSON.parse(t.slice(5).trim());
          if (msg.id === id) return msg.result;
        } catch (e) {}
      }
      const e = new Error('no response for ' + method); e.delivered = true; throw e;
    }
    const text = await readBodyCapped(r, MAX_HTTP_BODY_BYTES);
    if (text.length >= MAX_HTTP_BODY_BYTES) { const e = new Error('MCP response exceeded ' + MAX_HTTP_BODY_BYTES + ' bytes'); e.delivered = true; throw e; }
    let data;
    try { data = JSON.parse(text); } catch (e) { const err = new Error('invalid JSON response from MCP server'); err.delivered = true; throw err; }
    if (data.error) { const e = new Error(data.error.message || 'rpc error'); e.delivered = true; throw e; }
    return data.result;
  }
  async _notify(method, params) {
    try {
      const r = await fetch(this.url, { method: 'POST', headers: this.headers, body: JSON.stringify({ jsonrpc: '2.0', method, params }), signal: AbortSignal.timeout(this.timeoutMs) });
      try { if (r && r.body && typeof r.body.cancel === 'function') await r.body.cancel(); } catch (e) {}
    } catch (e) {}
  }
  async _callTool(name, args, opts) {
    // reconnect on failure
    try {
      const r = await this._request('tools/call', { name, arguments: args || {} });
      return r;
    } catch (e) {
      if (e && e.code === 'MCP_BUDGET_EXCEEDED') throw e;
      // A timed-out request may already have run server-side; retrying could
      // duplicate a write. The stdio client refuses to retry timeouts too.
      if (isTimeoutError(e) || (e && e.delivered)) throw e;
      await this.start(2).catch(() => {});
      // A reconnect is a fresh review: a stale `approved: true` for the old
      // tool set must not authorize the new one.
      if (this.hostState && this.hostState.needsReview) throw hostReviewError((this.server && this.server.name) || 'mcp', name);
      const r = await this._request('tools/call', { name, arguments: args || {} });
      return r;
    }
  }
  async callTool(name, args, opts) {
    return guardedCall(this.server, name, () => this._callTool(name, args, opts), opts, this);
  }
  stop() {}
}

class McpClient {
  constructor(server) {
    this.server = server;
    this.proc = null;
    this.id = 0;
    this.pending = new Map();
    this.tools = [];
    this.resources = [];
    this.prompts = [];
    this.serverInfo = null;
    this.capabilities = {};
    this.hostState = null;
    this.buffer = '';
    // Real REA work (Ghidra analysis) can take minutes; 30 s is only for handshakes.
    this.toolTimeoutMs = Number(server.timeoutMs) || 600000;
  }
  start() {
    if (this.proc) { try { this.proc.kill(); } catch (e) {} this.proc = null; }
    this.pending = new Map();
    this.buffer = '';
    return new Promise((resolve, reject) => {
      const cmd = this.server.command;
      const args = this.server.args || [];
      // MCP servers are untrusted code (SECURITY.md); do not hand them the
      // harness's own credentials. Only process-essential variables are
      // inherited, plus whatever the server config sets explicitly.
      const ENV_ALLOW = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'NUMBER_OF_PROCESSORS', 'OS', 'LANG', 'LC_ALL', 'SHELL', 'TERM', 'PWD']);
      const baseEnv = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (ENV_ALLOW.has(k.toUpperCase())) baseEnv[k] = v;
      }
      this.proc = spawn(cmd, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: Object.assign(baseEnv, this.server.env || {}),
        cwd: this.server.cwd || undefined,
      });
      this.proc.stdout.on('data', (d) => this._onData(d));
      // A dead child makes stdin emit EPIPE asynchronously; without a listener
      // that is an uncaught 'error' event.
      this.proc.stdin.on('error', () => {});
      this.proc.stderr.on('data', (d) => appendLog(this.server.name, d));
      const child = this.proc;
      child.on('exit', (code) => {
        // Only clear the slot if this is still the current process.
        if (this.proc === child) {
          this.proc = null;
          appendLog(this.server.name, JSON.stringify({ ts: new Date().toISOString(), event: 'exit', code }) + '\n');
        }
      });
      this.proc.on('error', (e) => reject(e));
      this._request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'quarscope-harness', version: '0.1.0' } })
        .then((init) => {
          this.serverInfo = (init && init.serverInfo) || null;
          this.capabilities = (init && init.capabilities) || {};
          return this._notify('notifications/initialized', {});
        })
        .then(() => this._request('tools/list', {}))
        .then((r) => { this.tools = (r && r.tools) || []; reviewHost(this.server, this); resolve(this); })
        .catch(reject);
    });
  }
  _onData(d) {
    this.buffer += d.toString();
    let idx;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      if (line.length > MAX_MESSAGE_BYTES) { this._failOutput(new Error('MCP server message exceeded ' + MAX_MESSAGE_BYTES + ' bytes')); return; }
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) {
            const err = new Error((msg.error && msg.error.message) || 'rpc error');
            if (msg.error && msg.error.code !== undefined) err.code = msg.error.code;
            reject(err);
          } else {
            resolve(msg.result);
          }
        }
      } catch (e) {}
    }
    // A server that never emits a newline must not grow the buffer forever.
    if (this.buffer.length > MAX_MESSAGE_BYTES) this._failOutput(new Error('MCP server output exceeded ' + MAX_MESSAGE_BYTES + ' bytes without a newline'));
  }
  _failOutput(err) {
    this.buffer = '';
    for (const p of this.pending.values()) { try { p.reject(err); } catch (e) {} }
    this.pending = new Map();
    try { if (this.proc) this.proc.kill(); } catch (e) {}
  }
  _request(method, params, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!this.proc) { reject(new Error('mcp process not running')); return; }
      const id = ++this.id;
      const timer = setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout: ' + method)); } }, timeoutMs || 30000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      const msg = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
      this.proc.stdin.write(msg);
    });
  }
  _notify(method, params) {
    const msg = JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n';
    this.proc.stdin.write(msg);
    return Promise.resolve();
  }
  async _callTool(name, args, opts) {
    try {
      return await this._request('tools/call', { name, arguments: args || {} }, this.toolTimeoutMs);
    } catch (e) {
      // A timeout means the server is still working, not dead. Restarting would
      // kill the in-flight REA analysis and loop forever.
      if (/^timeout:/.test(String((e && e.message) || e))) throw e;
      try { await this.start(); } catch (e2) {}
      // A reconnect is a fresh review: a stale `approved: true` for the old
      // tool set must not authorize the new one.
      if (this.hostState && this.hostState.needsReview) throw hostReviewError((this.server && this.server.name) || 'mcp', name);
      return await this._request('tools/call', { name, arguments: args || {} }, this.toolTimeoutMs);
    }
  }
  async callTool(name, args, opts) {
    return guardedCall(this.server, name, () => this._callTool(name, args, opts), opts, this);
  }
  stop() {
    const p = this.proc;
    this.proc = null;
    if (!p) return;
    try {
      // Kill the whole tree: npx-launched servers run as a grandchild.
      if (process.platform === 'win32' && p.pid) {
        require('child_process').spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 3000 });
      }
    } catch (e) {}
    try { p.kill(); } catch (e) {}
  }
}

async function connectAll() {
  const cfg = loadConfig();
  const clients = [];
  const offline = require('../core/config').isOffline();
  for (const s of (cfg.servers || [])) {
    if (s.enabled === false) continue;
    // Offline mode removes network tools; do not start remote servers either.
    if (offline && isOnline(s)) continue;
    const transport = (s.transport || (s.url ? 'http' : 'stdio')).toLowerCase();
    try {
      let c;
      if (transport === 'http' || transport === 'sse') {
        c = new McpHttpClient(s);
        await c.start(3);
      } else {
        c = new McpClient(s);
        await c.start();
      }
      clients.push({ config: Object.assign({}, s, { transport }), client: c });
    } catch (e) {
      // skip failed servers
    }
  }
  return clients;
}

function aggregateTools(clients) {
  const tools = [];
  for (const { config, client } of clients) {
    const prefix = (config.name || 'mcp') + '_';
    for (const t of client.tools) {
      tools.push({ src: config.name || 'mcp', name: t.name, description: t.description, inputSchema: t.inputSchema, client });
    }
  }
  return tools;
}

/**
 * Export retained Evidence from servers that support it (REA keeps Evidence in
 * memory per process, so it is gone when the server restarts).
 * Returns one entry per matching server; never throws.
 */
async function exportEvidence(clients, dir) {
  const out = [];
  for (const { config, client } of clients || []) {
    if (!client.tools || !client.tools.some((t) => t.name === 'export_evidence_bundle')) continue;
    const safe = String(config.name || 'mcp').replace(/[^A-Za-z0-9_-]/g, '');
    const file = path.join(dir, 'evidence-' + safe + '.json');
    try {
      fs.mkdirSync(dir, { recursive: true });
      await client.callTool('export_evidence_bundle', { path: file, overwrite: true });
      out.push({ server: config.name, path: file });
    } catch (e) {
      out.push({ server: config.name, error: String((e && e.message) || e) });
    }
  }
  return out;
}

function acceptHostReview(entry) {
  if (!entry || !entry.client) return null;
  const name = entry.config && entry.config.name;
  if (!name) return null;
  const cfg = loadConfig();
  const servers = Array.isArray(cfg.servers) ? cfg.servers : [];
  const srv = servers.find((s) => s && s.name === name);
  const raw = entry.client.server || entry.config || {};
  const target = srv || raw;
  if (Object.prototype.hasOwnProperty.call(target, 'pinnedHash')) target.pinnedHash = mcpPinning.hash(mcpPinning.serverSpecForm(target));
  mcpPinning.pin(name, target);
  if (srv) saveConfig(cfg);
  if (entry.client.server) entry.client.server = target;
  if (entry.config) {
    Object.assign(entry.config, target);
    if (!entry.config.transport) entry.config.transport = target.transport || (target.url ? 'http' : 'stdio');
  }
  mcpPinning.pinTools(name, entry.client.tools || []);
  return reviewHost(target, entry.client);
}

module.exports = { loadConfig, saveConfig, McpClient, McpHttpClient, connectAll, aggregateTools, exportEvidence, isOnline, budgetFor, setBudget, reviewHost, acceptHostReview };
