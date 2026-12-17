#!/usr/bin/env node
// bin/quarscope-re-mcp.js
// Local MCP server for QuarScope RE (stdio by default, optional loopback HTTP).
// Profiles: analyst (read-only, default) | case-admin.
const path = require('path');

function usage() {
  console.error([
    'quarscope-re-mcp - local MCP server for QuarScope RE',
    '',
    'Usage:',
    '  quarscope-re-mcp [--profile analyst|case-admin] [--data-dir <dir>]',
    '  quarscope-re-mcp --http [--port 3020] [--host 127.0.0.1] [--profile analyst|case-admin]',
    '  quarscope-re-mcp --version',
    '',
    'Transports: stdio (JSON-RPC lines) by default; --http serves POST /mcp on loopback.',
    'Authorization: QUARSCOPE_TOKEN (optional) is required when set. No network egress.',
  ].join('\n'));
}

function main() {
  const argv = process.argv.slice(2);
  const opts = { profile: process.env.QUARSCOPE_RE_MCP_PROFILE || 'analyst', http: false, port: process.env.QUARSCOPE_RE_MCP_PORT || 3020, host: '127.0.0.1', dataDir: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--version' || a === '-v') { console.log(require('../src/re_product').VERSION); return; }
    if (a === '--help' || a === '-h') { usage(); return; }
    if (a === '--http') opts.http = true;
    else if (a === '--profile') opts.profile = argv[++i];
    else if (a === '--port') opts.port = parseInt(argv[++i], 10);
    else if (a === '--host') opts.host = argv[++i];
    else if (a === '--data-dir') opts.dataDir = argv[++i];
    else { console.error('unknown option: ' + a); usage(); process.exitCode = 2; return; }
  }
  if (!['analyst', 'case-admin'].includes(String(opts.profile).toLowerCase())) {
    console.error('invalid profile: ' + opts.profile + ' (use analyst or case-admin)');
    process.exitCode = 2;
    return;
  }
  if (opts.dataDir) process.env.QUARSCOPE_DATA_DIR = path.resolve(opts.dataDir);
  const server = require('../src/re_mcp_server');
  if (opts.http) {
    const port = Number.isFinite(opts.port) && opts.port > 0 ? opts.port : 3020;
    server.startHttp(port, opts.host, { profile: opts.profile });
    return;
  }
  server.startStdio({ profile: opts.profile });
}

try { main(); } catch (e) { console.error(String((e && e.message) || e)); process.exit(1); }
