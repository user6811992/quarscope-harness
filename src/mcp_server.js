// src/mcp_server.js
// Expose the harness as an MCP server over Streamable HTTP transport (MCP spec 2025-03-26).
const { runAgent } = require('./agent/run');
const { assemble } = require('./tools/registry');
const { projectRootPath } = require('./core/project_root');
const { extractToken } = require('./http_utils');
const { OFFLINE } = require('./core/config');

const sessions = new Map();
let sessionCounter = 0;

function newSessionId() { return 'mcp_' + (++sessionCounter) + '_' + Date.now().toString(36); }

function toolsList() {
  const tools = assemble({ includeCoding: true, toolBudget: 64, allowedTools: null, deniedTools: null, externalTools: [], offline: process.env.QUARSCOPE_OFFLINE === 'true' });
  const out = tools.map((t) => {
    const f = t.function || t;
    return { name: f.name, description: f.description || '', inputSchema: f.parameters || { type: 'object', properties: {} }, annotations: require('./tool_annotations').annotate(f.name) };
  });
  if (!OFFLINE) out.push({ name: 'fetch_url', description: 'Fetch a URL and return its content as Markdown.', inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } });
  out.push({ name: 'sequential_thinking', description: 'Structured reflective thinking.', inputSchema: { type: 'object', properties: { thought: { type: 'string' } } } });
  out.push({ name: 'get_time', description: 'Current time in a timezone.', inputSchema: { type: 'object', properties: { timezone: { type: 'string' } } } });
  out.push(...require('./graph_mcp').tools());
  out.push(...require('./model_trust').tools());
  out.push(...require('./model_canary').tools());
  out.push(...require('./model_fit').tools());
  out.push(...require('./gguf_preflight').tools());
  out.push(...require('./hardware_probe').tools());
  out.push(...require('./hardware_autotune').tools());
  out.push(...require('./connection_profiles').tools());
  out.push(...require('./re_triage').tools());
  out.push(...require('./re_cases').tools());
  out.push(...require('./tool_guardrails').tools());
  out.push(...require('./network_checks').tools());
  out.push(...require('./backend_setup').tools());
  out.push(...require('./model_canary_batch').tools());
  out.push(...require('./model_registry').tools());
  out.push(...require('./model_bridge').tools());
  out.push(...require('./hardware_profiles').tools());
  out.push(...require('./leanrea_skill').tools());
  return out;
}

async function callTool(name, args) {
  args = args || {};
  const projectRoot = projectRootPath();
  // Privileged MCP tools mutate trust, install state or run analyzers. A JSON
  // `confirmed:true` from the client is not user confirmation, so these need an
  // explicit operator opt-in.
  const ADMIN_TOOLS = /^(backend_ensure|model_trust_set|hardware_profile_(save|apply|import)|connection_profile_(save|apply|remove)|model_bridge_sync|model_canary_run|model_canary_batch|re_case_analyze|hardware_autotune)$/;
  if (ADMIN_TOOLS.test(name) && process.env.QUARSCOPE_MCP_ALLOW_ADMIN !== 'true') {
    return { content: [{ type: 'text', text: 'BLOCKED: ' + name + ' is an admin tool; set QUARSCOPE_MCP_ALLOW_ADMIN=true to allow it over MCP.' }], isError: true };
  }
  // Caller-supplied filesystem paths stay inside the configured project roots.
  const pathArgs = [];
  if (name === 're_triage') pathArgs.push(args.path);
  if (name === 'model_preflight_scan') pathArgs.push(args.model);
  if (name === 'model_canary_run') pathArgs.push(args.path || args.model);
  if (name === 'model_canary_batch') pathArgs.push(args.root, args.dir, ...(Array.isArray(args.roots) ? args.roots : []), ...(Array.isArray(args.models) ? args.models : []));
  if (name === 'model_bridge_sync') pathArgs.push(args.root);
  if (name.startsWith('model_fit') && args.model) pathArgs.push(args.model);
  if (name.startsWith('model_registry_')) pathArgs.push(args.path, args.root, args.file, args.model);
  if (name === 'model_bridge_status') pathArgs.push(args.path, args.root, args.model);
  for (const p of pathArgs) {
    if (!p) continue;
    try {
      const security = require('./core/security');
      const path = require('path');
      const real = security.realpathLoose(path.resolve(String(p)));
      const inside = require('./re_cases').mcpAllowedRoots().some((r) => security.isInside(security.realpathLoose(r), real));
      if (!inside) return { content: [{ type: 'text', text: 'BLOCKED: path is outside the allowed roots: ' + p }], isError: true };
    } catch (e) {
      return { content: [{ type: 'text', text: 'BLOCKED: could not validate path: ' + String((e && e.message) || e) }], isError: true };
    }
  }
  // built-in direct handlers for a curated subset
  if (name === 'get_time') return { content: [{ type: 'text', text: JSON.stringify(require('./time_tool').now(args.timezone)) }] };
  if (['create_entities', 'create_relations', 'add_observations', 'search_nodes', 'read_graph'].includes(name)) return require('./graph_mcp').handle(name, args);
  if (name === 'fetch_url') { if (OFFLINE) { return { content: [{ type: 'text', text: 'BLOCKED: fetch_url disabled in offline mode' }], isError: true }; } const r = await require('./fetch_url').fetch(args.url); return { content: [{ type: 'text', text: r.ok ? r.content : 'error: ' + r.error }], isError: !r.ok }; }
  if (name === 'sequential_thinking') { const r = require('./sequential_thinking').think(args.thought, args.nextThoughtNeeded, args.thoughtNumber, args.totalThoughts, args.isRevision, null, null, args.branchId); return { content: [{ type: 'text', text: JSON.stringify(r) }] }; }
  if (name.startsWith('model_trust')) { const r = require('./model_trust').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false }; }
  if (name === 'model_canary_batch') { const r = await require('./model_canary_batch').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false }; }
  if (name.startsWith('model_canary')) { const r = await require('./model_canary').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false }; }
  if (name === 'backend_status' || name === 'backend_plan' || name === 'backend_ensure') { const r = await require('./backend_setup').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false }; }
  if (name.startsWith('model_registry_')) return { content: [{ type: 'text', text: JSON.stringify(require('./model_registry').dispatch(name, args)) }] };
  if (name.startsWith('model_bridge_')) return { content: [{ type: 'text', text: JSON.stringify(require('./model_bridge').dispatch(name, args)) }] };
  if (name.startsWith('hardware_profile_')) { const r = await require('./hardware_profiles').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false }; }
  if (name.startsWith('leanrea_')) return { content: [{ type: 'text', text: JSON.stringify(require('./leanrea_skill').dispatch(name, args)) }] };
  if (name.startsWith('model_fit')) { const r = require('./model_fit').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false }; }
  if (name.startsWith('model_preflight')) { const r = await require('./gguf_preflight').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false }; }
  if (name === 'hardware_probe' || name === 'hardware_recommend' || name === 'hardware_parse_vulkan') { const r = require('./hardware_probe').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false }; }
  if (name === 'hardware_autotune') { const r = require('./hardware_autotune').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false }; }
  if (name.startsWith('connection_profile')) { const r = require('./connection_profiles').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false }; }
  if (name.startsWith('tool_guard_')) return { content: [{ type: 'text', text: JSON.stringify(require('./tool_guardrails').dispatch(name, args)) }] };
  if (name.startsWith('netcheck_')) {
    if (process.env.QUARSCOPE_OFFLINE === 'true') return { content: [{ type: 'text', text: 'disabled in offline mode' }], isError: true };
    const r = require('./network_checks').dispatch(name, args);
    return { content: [{ type: 'text', text: JSON.stringify(r instanceof Promise ? await r : r) }] };
  }
  if (name.startsWith('re_case_')) { const r = require('./re_cases').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && (r.ok === false || r.partial === true) }; }
  if (name.startsWith('re_triage')) { const r = require('./re_triage').dispatch(name, args); return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false }; }
  // generic coding tools
  const coding = require('./tools/coding');
  // The MCP surface is exposed to other apps by default, so mutating tools are
  // opt-in here (README: the MCP server denies destructive commands unless
  // QUARSCOPE_MCP_ALLOW_DESTRUCTIVE=true). execCodingTool has no approval
  // handler, so this check is the only gate.
  const DESTRUCTIVE_MCP = new Set(['run_command', 'run_python', 'write_file', 'delete_file']);
  const allowDestructive = process.env.QUARSCOPE_MCP_ALLOW_DESTRUCTIVE === 'true';
  if (DESTRUCTIVE_MCP.has(name) && !allowDestructive) {
    return { content: [{ type: 'text', text: 'BLOCKED: ' + name + ' is disabled over MCP by default; set QUARSCOPE_MCP_ALLOW_DESTRUCTIVE=true to allow it.' }], isError: true };
  }
  try {
    const result = await coding.execCodingTool(name, args, projectRoot, { allowDestructive });
    return { content: [{ type: 'text', text: String((result && (result.output || result.out)) || JSON.stringify(result)) }], isError: result && result.ok === false };
  } catch (e) {
    return { content: [{ type: 'text', text: String((e && e.message) || e) }], isError: true };
  }
}

function resourcesList() {
  return [
    { uri: 'harness://status', name: 'Harness Status', description: 'Current harness status', mimeType: 'application/json' },
    { uri: 'harness://roadmap', name: 'Roadmap', description: 'Project roadmap', mimeType: 'text/markdown' },
  ];
}
async function readResource(uri) {
  if (uri === 'harness://status') return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ version: require('../package.json').version, tools: toolsList().length, pid: process.pid }) }] };
  if (uri === 'harness://roadmap') {
    const fs = require('fs'); const path = require('path');
    let text = '';
    try { text = fs.readFileSync(path.join(__dirname, '..', 'ROADMAP.md'), 'utf8'); } catch (e) {}
    return { contents: [{ uri, mimeType: 'text/markdown', text }] };
  }
  return { contents: [], isError: true };
}

function promptsList() {
  return [
    { name: 'code_review', description: 'Review code', arguments: [{ name: 'code', required: true }] },
    { name: 'explain', description: 'Explain a topic', arguments: [{ name: 'topic', required: true }] },
  ];
}
function getPrompt(name, args) {
  const templates = require('./prompt_templates');
  const rendered = templates.render(name, args || {});
  if (!rendered) return null;
  return { description: name, messages: [{ role: 'user', content: { type: 'text', text: rendered } }] };
}

async function dispatch(msg) {
  const { method, params, id } = msg;
  const reply = (result) => ({ jsonrpc: '2.0', id: id != null ? id : null, result });
  const err = (code, message) => ({ jsonrpc: '2.0', id: id != null ? id : null, error: { code, message } });

  switch (method) {
    case 'initialize': {
      const sid = newSessionId();
      sessions.set(sid, { created: Date.now() });
      return { jsonrpc: '2.0', id, result: { protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false }, prompts: { listChanged: false } }, serverInfo: { name: 'quarscope-harness', version: require('../package.json').version } }, _sessionId: sid };
    }
    case 'notifications/initialized': return null;
    case 'tools/list': return reply({ tools: toolsList() });
    case 'tools/call': {
      const { name, arguments: a } = params || {};
      const r = await callTool(name, a || {});
      return reply(r);
    }
    case 'resources/list': return reply({ resources: resourcesList() });
    case 'resources/read': return reply(await readResource((params || {}).uri));
    case 'prompts/list': return reply({ prompts: promptsList() });
    case 'prompts/get': {
      const r = getPrompt((params || {}).name, (params || {}).arguments);
      if (!r) return err(-32602, 'unknown prompt');
      return reply(r);
    }
    case 'ping': return reply({});
    default: return err(-32601, 'method not found: ' + method);
  }
}

function createHandler() {
  return async (req, res) => {
    if (req.method === 'POST') {
      if (!require('./http_utils').isJsonContentType(req)) {
        res.writeHead(415, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message: 'Content-Type must be application/json' } }));
        return;
      }
      const MAX = parseInt(process.env.QUARSCOPE_MCP_MAX_BODY || String(2 * 1024 * 1024), 10);
      let body = '';
      let bytes = 0;
      let done = false;
      req.on('data', (c) => {
        if (done) return;
        bytes += c.length;
        if (bytes > MAX) {
          done = true;
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message: 'request body too large' } }));
          req.resume();
          return;
        }
        body += c;
      });
      req.on('error', () => {
        if (done) return;
        done = true;
        try { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message: 'request stream error' } })); } catch (e) {}
      });
      req.on('end', async () => {
        if (done) return;
        done = true;
        let msg;
        try { msg = JSON.parse(body); } catch (e) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'parse error' } })); return; }
        // Dispatch error boundary: a throwing tool must not kill the transport.
        let result;
        try {
          result = await dispatch(msg);
        } catch (e) {
          const id = msg && msg.id !== undefined ? msg.id : null;
          try { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: String((e && e.message) || e) } })); } catch (_) {}
          return;
        }
        if (result === null) { res.writeHead(202, { 'Content-Type': 'application/json' }); res.end(); return; }
        const headers = { 'Content-Type': 'application/json' };
        if (result._sessionId) { headers['Mcp-Session-Id'] = result._sessionId; delete result._sessionId; }
        const sid = req.headers['mcp-session-id'];
        if (sid && sessions.has(sid)) headers['Mcp-Session-Id'] = sid;
        try { res.writeHead(200, headers); res.end(JSON.stringify(result)); } catch (e) {}
      });
      return;
    }
    if (req.method === 'GET') {
      // SSE stream for server-initiated messages (optional, keep-alive)
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      const sid = req.headers['mcp-session-id'];
      if (sid) sessions.set(sid, sessions.get(sid) || { created: Date.now() });
      req.on('close', () => { try { res.end(); } catch (e) {} });
      return;
    }
    if (req.method === 'DELETE') {
      const sid = req.headers['mcp-session-id'];
      if (sid) sessions.delete(sid);
      res.writeHead(200); res.end();
      return;
    }
    res.writeHead(405); res.end();
  };
}

function start(port, host) {
  const http = require('http');
  const handler = createHandler();
  const expected = () => process.env.QUARSCOPE_TOKEN || process.env.LOCALAI_TOKEN || '';
  const server = http.createServer((req, res) => {
    if (!require('./http_utils').hostAllowed(req, host) || !require('./http_utils').originMatchesHost(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'forbidden host or origin' } }));
      return;
    }
    const want = expected();
    if (want) {
      const supplied = extractToken(req).token;
      // Constant-time-ish comparison to avoid length leaks.
      let ok = supplied.length === want.length;
      if (ok) { let diff = 0; for (let i = 0; i < want.length; i++) diff |= supplied.charCodeAt(i) ^ want.charCodeAt(i); ok = diff === 0; }
      if (!ok) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'unauthorized' } })); return; }
    }
    handler(req, res).catch((e) => {
      try { if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: String((e && e.message) || e) } })); } else res.end(); } catch (_) {}
    });
  });
  server.listen(port || 3001, host || '127.0.0.1', () => console.log('MCP server at http://' + (host || '127.0.0.1') + ':' + (port || 3001) + '/mcp' + (expected() ? ' (auth required)' : '')));
  return server;
}

module.exports = { createHandler, dispatch, toolsList, callTool, resourcesList, readResource, promptsList, getPrompt, start, sessions };
