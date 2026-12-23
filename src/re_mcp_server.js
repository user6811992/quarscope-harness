// src/re_mcp_server.js
// Productized local MCP server for QuarScope RE (Wave 4.6).
// Transports: stdio (JSON-RPC lines) and loopback HTTP POST /mcp.
// Profiles: analyst (read-only tools/resources/prompts) and case-admin
// (adds case mutations; path/analyzer calls still enforce allowed roots and
// explicit confirmation). No hosted gateway or token relay.
const path = require('path');
const { VERSION } = require('./re_product');
const { extractToken } = require('./http_utils');

const PROFILES = ['analyst', 'case-admin'];

const TOOLS = [
  // Read-only tools (both profiles)
  {
    name: 're_case_list', description: 'List QuarScope RE cases (labels, status, artifact counts).',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_get', description: 'Get a QuarScope RE case manifest (artifacts, notes, report metadata; no host paths).',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string', description: 'Case id' } }, required: ['caseId'] },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_artifact', description: 'Get one case artifact with its evidence bundle and Markdown report (viewer data).',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' }, artifactId: { type: 'string' } }, required: ['caseId', 'artifactId'] },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_timeline', description: 'Get the case timeline events (created, artifacts, notes, reports).',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' } }, required: ['caseId'] },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_report', description: 'Read the built verdict-first cited report (Markdown + JSON). Does not build or modify it.',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' } }, required: ['caseId'] },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_board', description: 'Get the multi-sample case board: artifact summaries and heuristic relations.',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' } }, required: ['caseId'] },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_playbook', description: 'Get selectable triage playbook steps and the read-only analyst prompt.',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' }, playbook: { type: 'string', enum: ['static', 'script', 'office', 'apk', 'firmware'] } }, required: ['caseId'] },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_verify', description: 'Verify report hash, evidence bundles, sample hashes and citation/ledger coverage.',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' } }, required: ['caseId'] },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  // Case-admin tools (case-admin profile only)
  {
    name: 're_case_create', description: 'Create an offline QuarScope RE case workspace (case-admin).',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, description: { type: 'string' } }, required: ['name'] },
    profiles: ['case-admin'], annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_add', description: 'Copy a local file inside QUARSCOPE_PROJECT_ROOT(_ALLOWLIST) into a case, hash it and record its format (case-admin).',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' }, path: { type: 'string' } }, required: ['caseId', 'path'] },
    profiles: ['case-admin'], annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_triage', description: 'Run deterministic offline static triage on pending case artifacts (case-admin).',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' }, force: { type: 'boolean' } }, required: ['caseId'] },
    profiles: ['case-admin'], annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_build_report', description: 'Build the verdict-first cited report (Markdown + JSON) with ledger, ATT&CK hypotheses, relations and disclosure (case-admin).',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' } }, required: ['caseId'] },
    profiles: ['case-admin'], annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_add_note', description: 'Add an analyst note to a case timeline (case-admin).',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' }, text: { type: 'string' } }, required: ['caseId', 'text'] },
    profiles: ['case-admin'], annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_export', description: 'Export a built case report (md, json, html, stix, attack, iocs, iocs-csv, yara, sigma, pdf) (case-admin).',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' }, format: { type: 'string' } }, required: ['caseId'] },
    profiles: ['case-admin'], annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 're_case_analyze', description: 'Run an optional user-installed external analyzer on a stored artifact; requires confirmed: true (case-admin).',
    inputSchema: { type: 'object', properties: { caseId: { type: 'string' }, artifactId: { type: 'string' }, analyzer: { type: 'string', enum: ['yara', 'die', 'capa', 'olevba'] }, confirmed: { type: 'boolean' }, rules: { type: 'string' } }, required: ['caseId', 'artifactId', 'analyzer', 'confirmed'] },
    profiles: ['case-admin'], annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
];

function allowedRootsFor(opts) {
  const roots = Array.isArray(opts && opts.allowedRoots) ? opts.allowedRoots.slice() : [];
  if (!roots.length) {
    if (process.env.QUARSCOPE_PROJECT_ROOT) roots.push(path.resolve(process.env.QUARSCOPE_PROJECT_ROOT));
    for (const r of (process.env.QUARSCOPE_PROJECT_ROOT_ALLOWLIST || '').split(',').map((s) => s.trim()).filter(Boolean)) roots.push(path.resolve(r));
  }
  if (!roots.length) roots.push(path.resolve(opts && opts.root ? opts.root : process.cwd()));
  return [...new Set(roots)];
}

function toolsList(profile) {
  const p = normalizeProfile(profile);
  return TOOLS.filter((t) => !t.profiles || t.profiles.includes(p)).map((t) => ({
    name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations,
  }));
}

function normalizeProfile(profile) {
  const p = String(profile || 'analyst').toLowerCase();
  if (!PROFILES.includes(p)) throw new Error('unknown profile: ' + profile + ' (use analyst or case-admin)');
  return p;
}

async function callTool(name, args, profile, opts) {
  opts = opts || {};
  const p = normalizeProfile(profile || opts.profile);
  const tool = TOOLS.find((t) => t.name === name);
  const reCases = require('./re_cases');
  const toolError = (r) => JSON.parse(JSON.stringify(r && typeof r === 'object' ? r : { ok: false, error: String(r) }));
  if (!tool) return toolError({ ok: false, error: 'unknown tool: ' + name, code: 'UNKNOWN_TOOL' });
  if (tool.profiles && !tool.profiles.includes(p)) {
    return toolError({ ok: false, error: 'tool ' + name + ' is not allowed in profile ' + p + ' (requires case-admin)', code: 'PROFILE_FORBIDDEN' });
  }
  args = args && typeof args === 'object' ? args : {};
  const roots = allowedRootsFor(opts);
  try {
    switch (name) {
      case 're_case_list': return { ok: true, cases: reCases.listCases() };
      case 're_case_get': return reCases.getCase(args.caseId);
      case 're_case_artifact': return reCases.getArtifact(args.caseId, args.artifactId);
      case 're_case_timeline': return reCases.timeline(args.caseId);
      case 're_case_report': return reCases.getReport(args.caseId);
      case 're_case_board': return reCases.board(args.caseId);
      case 're_case_playbook': return reCases.playbook(args.caseId, { playbook: args.playbook });
      case 're_case_verify': return reCases.verifyCase(args.caseId);
      case 're_case_create': return reCases.createCase(args);
      case 're_case_add': return reCases.addArtifact(args.caseId, args.path, Object.assign({}, args, { allowedRoots: roots }));
      case 're_case_triage': return reCases.triageCaseAsync(args.caseId, { force: args.force === true });
      case 're_case_build_report': {
        const r = reCases.buildReport(args.caseId);
        if (!r.ok) return r;
        return { ok: true, caseId: args.caseId, verdict: r.report.verdict, reportSha256: r.reportSha256, report: r.report, markdown: r.markdown };
      }
      case 're_case_add_note': return reCases.addNote(args.caseId, args.text);
      case 're_case_export': {
        const r = reCases.exportCase(args.caseId, args.format || 'md');
        if (!r.ok) return r;
        const out = { ok: true, format: args.format || 'md', filename: r.filename, contentType: r.contentType };
        if (Buffer.isBuffer(r.body)) { out.encoding = 'base64'; out.content = r.body.toString('base64'); }
        else out.content = String(r.body);
        return out;
      }
      case 're_case_analyze': return reCases.analyzeArtifact(args.caseId, args.artifactId, args.analyzer, {
        confirmed: args.confirmed === true, rules: args.rules, allowedRoots: roots, timeoutMs: args.timeoutMs,
      });
      default: return toolError({ ok: false, error: 'unknown tool: ' + name, code: 'UNKNOWN_TOOL' });
    }
  } catch (e) { return toolError({ ok: false, error: String((e && e.message) || e) }); }
}

function resourcesList(profile) {
  let cases = [];
  try { cases = require('./re_cases').listCases(); } catch (e) { cases = []; }
  const out = [
    { uri: 'quarscope-re://version', name: 'QuarScope RE version', description: 'Product name and version (analyst profile)', mimeType: 'application/json' },
    { uri: 'quarscope-re://cases', name: 'QuarScope RE cases', description: 'List of local cases with status and counts', mimeType: 'application/json' },
  ];
  for (const c of (cases || []).slice(0, 50)) {
    out.push({ uri: 'quarscope-re://case/' + c.id + '/report', name: 'Case report: ' + c.name, description: 'Built Markdown report for ' + c.id, mimeType: 'text/markdown' });
    out.push({ uri: 'quarscope-re://case/' + c.id + '/board', name: 'Case board: ' + c.name, description: 'Artifact summaries and heuristic relations for ' + c.id, mimeType: 'application/json' });
  }
  return out;
}

async function readResource(uri) {
  const reCases = require('./re_cases');
  const errorResult = (message) => ({ contents: [], isError: true, error: message || 'resource not found' });
  if (uri === 'quarscope-re://version') {
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ name: 'QuarScope RE', version: VERSION, description: 'local-first case-first static triage MCP server' }) }] };
  }
  if (uri === 'quarscope-re://cases') {
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ cases: reCases.listCases() }) }] };
  }
  const m = /^quarscope-re:\/\/case\/([a-z0-9-]+)\/(report|board)$/.exec(String(uri || ''));
  if (!m) return errorResult();
  if (m[2] === 'report') {
    const r = reCases.getReport(m[1]);
    if (!r.ok) return errorResult(r.error);
    return { contents: [{ uri, mimeType: 'text/markdown', text: r.markdown }] };
  }
  const b = reCases.board(m[1]);
  if (!b.ok) return errorResult(b.error);
  return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(b) }] };
}

function promptsList() {
  return [
    { name: 'case_playbook', description: 'Read-only QuarScope RE static-triage playbook prompt with cited case evidence.', arguments: [{ name: 'caseId', description: 'Case id', required: true }, { name: 'playbook', description: 'static|script|office|apk|firmware', required: false }] },
    { name: 'case_triage_brief', description: 'Concise read-only case brief with artifacts, counts and heuristic relations.', arguments: [{ name: 'caseId', description: 'Case id', required: true }] },
  ];
}

function getPrompt(name, args) {
  args = args || {};
  const reCases = require('./re_cases');
  if (!args.caseId) return null;
  if (name === 'case_playbook') {
    const pb = reCases.playbook(args.caseId, { playbook: args.playbook });
    if (!pb.ok) return null;
    return { description: 'QuarScope RE playbook prompt for ' + args.caseId, messages: [{ role: 'user', content: { type: 'text', text: pb.prompt } }] };
  }
  if (name === 'case_triage_brief') {
    const c = reCases.getCase(args.caseId);
    const b = reCases.board(args.caseId);
    if (!c.ok || !b.ok) return null;
    const lines = [
      'You are reviewing QuarScope RE case "' + b.caseName + '" (' + b.caseId + '). Work read-only and cite artifacts as [A1].',
      'Artifacts:',
    ];
    for (const a of b.artifacts) lines.push('- ' + a.label + ' ' + a.name + ' [' + a.status + ']' + (a.status === 'triaged' ? ' ' + a.format + ' score ' + a.score + '/100, ' + a.verdict : ''));
    lines.push('Heuristic relations (' + (b.relations || []).length + '):');
    if (!(b.relations || []).length) lines.push('- none');
    for (const r of (b.relations || [])) lines.push('- [' + r.source + '] -> [' + r.target + '] ' + r.type + ' (' + r.confidence + '): ' + r.basis);
    lines.push('Use only this evidence. Say "not observed" when evidence is missing. Static heuristics are not a malware verdict.');
    return { description: 'QuarScope RE triage brief for ' + args.caseId, messages: [{ role: 'user', content: { type: 'text', text: lines.join('\n') } }] };
  }
  return null;
}

function createReMcpServer(opts) {
  opts = opts || {};
  const profile = normalizeProfile(opts.profile);
  const callOpts = { profile, allowedRoots: opts.allowedRoots, root: opts.root };
  const formatToolResult = (r) => {
    if (r && r.content && Array.isArray(r.content) && r.isError !== undefined) return r; // already an MCP result
    const ok = r && r.ok !== false;
    return { content: [{ type: 'text', text: JSON.stringify(r) }], isError: !ok };
  };
  async function dispatch(msg) {
    msg = msg || {};
    const { method, params, id } = msg;
    const reply = (result) => ({ jsonrpc: '2.0', id: id != null ? id : null, result });
    const err = (code, message) => ({ jsonrpc: '2.0', id: id != null ? id : null, error: { code, message } });
    try {
      switch (method) {
        case 'initialize':
          return reply({
            protocolVersion: '2024-11-05',
            capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false }, prompts: { listChanged: false } },
            serverInfo: { name: 'quarscope-re', version: VERSION, profile },
          });
        case 'notifications/initialized': return null;
        case 'tools/list': return reply({ tools: toolsList(profile) });
        case 'tools/call': {
          const name = params && params.name;
          const args = params && params.arguments ? params.arguments : {};
          const r = await callTool(name, args, profile, callOpts);
          return reply(formatToolResult(r));
        }
        case 'resources/list': return reply({ resources: resourcesList(profile) });
        case 'resources/read': return reply(await readResource(params && params.uri));
        case 'prompts/list': return reply({ prompts: promptsList() });
        case 'prompts/get': {
          const p = getPrompt(params && params.name, params && params.arguments);
          if (!p) return err(-32602, 'unknown prompt or case');
          return reply(p);
        }
        case 'ping': return reply({});
        default: return err(-32601, 'method not found: ' + method);
      }
    } catch (e) {
      return err(-32603, String((e && e.message) || e));
    }
  }
  return {
    profile, dispatch,
    toolsList: () => toolsList(profile),
    resourcesList: () => resourcesList(profile),
    promptsList,
    readResource,
    getPrompt,
    callTool: (name, args) => callTool(name, args, profile, callOpts),
  };
}

// line-delimited JSON-RPC over any readable/writable streams (usable in tests).
function startStdio(opts) {
  opts = opts || {};
  const input = opts.input || process.stdin;
  const output = opts.output || process.stdout;
  const server = createReMcpServer(opts);
  const rl = require('readline').createInterface({ input, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed) return;
    let msg;
    try { msg = JSON.parse(trimmed); } catch (e) { output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); return; }
    const res = await server.dispatch(msg);
    if (res !== null && res !== undefined) { try { output.write(JSON.stringify(res) + '\n'); } catch (e) {} }
  });
  return { server, close: () => rl.close() };
}

function createHttpHandler(opts) {
  const server = createReMcpServer(opts);
  return async (req, res) => {
    if (req.method === 'POST') {
      if (!require('./http_utils').isJsonContentType(req)) {
        res.writeHead(415, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message: 'Content-Type must be application/json' } }));
        return;
      }
      const MAX = parseInt(process.env.QUARSCOPE_MCP_MAX_BODY || String(2 * 1024 * 1024), 10);
      let body = ''; let bytes = 0; let done = false;
      req.on('data', (c) => {
        if (done) return;
        bytes += c.length;
        if (bytes > MAX) { done = true; res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message: 'request body too large' } })); req.resume(); return; }
        body += c;
      });
      req.on('error', () => { if (done) return; done = true; try { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message: 'request stream error' } })); } catch (e) {} });
      req.on('end', async () => {
        if (done) return; done = true;
        let msg;
        try { msg = JSON.parse(body); } catch (e) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'parse error' } })); return; }
        let result;
        try { result = await server.dispatch(msg); }
        catch (e) { try { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: msg && msg.id !== undefined ? msg.id : null, error: { code: -32603, message: String((e && e.message) || e) } })); } catch (_) {} return; }
        if (result === null) { res.writeHead(202, { 'Content-Type': 'application/json' }); res.end(); return; }
        try { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(result)); } catch (e) {}
      });
      return;
    }
    res.writeHead(405, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'method not allowed' }));
  };
}

function startHttp(port, host, opts) {
  const http = require('http');
  const bindHost = host || '127.0.0.1';
  const expected = () => (opts && opts.token) || process.env.QUARSCOPE_TOKEN || process.env.LOCALAI_TOKEN || '';
  // Binding beyond loopback without a token exposes the MCP tool surface to
  // the LAN (same rule as the web server and OpenAI proxy).
  const loopbackBind = ['127.0.0.1', 'localhost', '::1'].includes(String(bindHost).toLowerCase());
  if (!loopbackBind && !expected() && process.env.QUARSCOPE_ALLOW_INSECURE_BIND !== '1') {
    console.error('[quarscope] refusing to listen on ' + bindHost + ' without QUARSCOPE_TOKEN (set QUARSCOPE_ALLOW_INSECURE_BIND=1 to override)');
    return null;
  }
  const handler = createHttpHandler(opts);
  const server = http.createServer((req, res) => {
    if (!require('./http_utils').hostAllowed(req, host) || !require('./http_utils').originMatchesHost(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'forbidden host or origin' } }));
      return;
    }
    const want = expected();
    if (want) {
      const supplied = extractToken(req).token;
      let ok = supplied.length === want.length;
      if (ok) { let diff = 0; for (let i = 0; i < want.length; i++) diff |= supplied.charCodeAt(i) ^ want.charCodeAt(i); ok = diff === 0; }
      if (!ok) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'unauthorized' } })); return; }
    }
    handler(req, res).catch((e) => { try { if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: String((e && e.message) || e) } })); } else res.end(); } catch (_) {} });
  });
  const listenPort = (port === 0 || (Number.isFinite(Number(port)) && Number(port) > 0)) ? Number(port) : 3020;
  server.listen(listenPort, bindHost, () => {
    const actual = (server.address() && server.address().port) || listenPort;
    if (process.env.QUARSCOPE_RE_MCP_QUIET !== '1') console.error('QuarScope RE MCP server at http://' + bindHost + ':' + actual + '/mcp (' + normalizeProfile(opts && opts.profile) + ')');
  });
  return server;
}

module.exports = {
  PROFILES, TOOLS, toolsList, callTool, resourcesList, readResource, promptsList, getPrompt,
  createReMcpServer, startStdio, createHttpHandler, startHttp, dispatch: (msg, opts) => createReMcpServer(opts).dispatch(msg),
};

