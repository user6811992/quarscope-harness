#!/usr/bin/env node
// scripts/repolist-audit.mjs
// Heuristic audit of the user's repolist clone tree (not part of the product).
// Distinguishes MCP server code from client/host, examples/tests, and mentions.
// Usage: node scripts/repolist-audit.mjs --root <clones/repos dir> --manifest <_manifest.tsv> [--out report.json]
// Note: this is a first-pass heuristic. Manual review is required before citing
// a repo as an MCP server; docs/REPOLIST-AUDIT.md records the reviewed result.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SERVER_CODE = [
  /new\s+McpServer\s*\(/, /@modelcontextprotocol\/sdk\/server/, /StdioServerTransport/, /StreamableHTTPServerTransport/, /SSEServerTransport/,
  /FastMCP\s*\(/, /from\s+mcp\.server\b/, /import\s+mcp\.server\b/, /mcp\.server\.fastmcp/, /mcp\.server\.stdio/,
  /modelcontextprotocol\/go-sdk/, /mcp\.NewServer\s*\(/, /server\.NewMCPServer\s*\(/, /mark3labs\/mcp-go/,
  /\brmcp\b/, /ServerHandler\s+for/, /serve_stdio|stdio::stdio/,
];
const CLIENT_CODE = [
  /@modelcontextprotocol\/sdk\/client/, /@modelcontextprotocol\/sdk['"]/, /ClientSession/, /StdioClientTransport/,
  /StreamableHTTPClientTransport/, /SSEClientTransport/, /mcp\.Client\b/, /from\s+mcp\.client\b/, /import\s+mcp\.client\b/,
  /mcp-use|use-mcp|mcp_agent|mcp-agent|MCPClient|mcp_client/,
];
const SKIP_DIR = /(^|\/)(node_modules|vendor|dist|build|tests?|__tests__|testdata|fixtures?|examples?|samples?|docs?|documentation|docs-mintlify|website|site|skills?|catalog|benchmarks?|recipes?|e2e|playwright|demo|demos|templates?|playground|evaluation|\.github|\.playground|content|assets|static|storybook|migrations?)(\/|$)/i;
const TESTFILE = /(^|\/)(test[-_]|[^/]*_test\.(go|py|rs|js|ts)|[^/]*\.(test|spec)\.[a-z]+)/i;
const prodPath = (f) => { const l = f.replace(/\\/g, '/').toLowerCase(); return !SKIP_DIR.test(l) && !TESTFILE.test(l); };
const SKILL_TEST_PATH = /(^|\/)(tests?|__tests__|fixtures?|templates?|node_modules|\.git)(\/|$)/i;

function args() {
  const out = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--root') out.root = a[++i];
    else if (a[i] === '--manifest') out.manifest = a[++i];
    else if (a[i] === '--out') out.out = a[++i];
    else if (a[i] === '--help' || a[i] === '-h') { console.log('usage: node scripts/repolist-audit.mjs --root <clones/repos dir> --manifest <_manifest.tsv> [--out report.json]'); process.exit(0); }
    else { console.error('unknown option: ' + a[i]); process.exit(2); }
  }
  if (!out.root || !out.manifest) { console.error('--root and --manifest are required'); process.exit(2); }
  return out;
}

function main() {
  const opts = args();
  const lines = fs.readFileSync(opts.manifest, 'utf8').split(/\r?\n/).filter(Boolean);
  const repos = lines.map((l) => l.split('\t')[0]).filter((x) => x && x.includes('/'));
  const rows = [];
  for (const full of repos) {
    const [owner, name] = full.split('/');
    const dir = path.join(opts.root, owner, name);
    if (!fs.existsSync(dir)) continue;
    let files = [];
    try { files = execFileSync('git', ['-C', dir, 'ls-files'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true }).split(/\r?\n/).filter(Boolean); } catch (e) {}
    const skillFiles = files.filter((f) => /^skill\.md$/i.test(path.basename(f)) && !SKILL_TEST_PATH.test(f));
    const mcpNamed = files.filter((f) => /mcp/i.test(f));
    let manifestText = '';
    let pkg = null;
    for (const m of ['package.json', 'pyproject.toml', 'setup.py', 'go.mod', 'Cargo.toml']) {
      if (!files.includes(m)) continue;
      try { const t = fs.readFileSync(path.join(dir, m), 'utf8'); manifestText += '\n' + t; if (m === 'package.json') pkg = JSON.parse(t); } catch (e) {}
    }
    let readme = '';
    for (const f of files) if (/^readme(\.md|txt)?$/i.test(f)) { try { readme = fs.readFileSync(path.join(dir, f), 'utf8').slice(0, 6000); } catch (e) {} break; }
    const mentionsMcp = /mcp|model context protocol/i.test(readme) || mcpNamed.length > 0 || /mcp/i.test(manifestText);
    const pkgIsMcp = !!(pkg && (/mcp/i.test(pkg.name || '') || Object.keys(pkg.bin || {}).some((b) => /mcp/i.test(b)) || Object.keys(pkg.scripts || {}).some((s) => /mcp/i.test(s))));
    let serverHits = 0;
    let clientHits = 0;
    if (mentionsMcp) {
      const codeFiles = files.filter((f) => /\.(js|mjs|cjs|ts|tsx|py|go|rs)$/i.test(f) && prodPath(f)).slice(0, 500);
      for (const f of codeFiles) {
        let st;
        try { st = fs.readFileSync(path.join(dir, f), 'utf8'); } catch (e) { continue; }
        if (!/mcp|Mcp|MCP|rmcp/.test(st)) continue;
        if (SERVER_CODE.some((re) => re.test(st))) serverHits++;
        if (CLIENT_CODE.some((re) => re.test(st))) clientHits++;
      }
    }
    const hasMcpb = files.some((f) => /(^|\/)mcpb(\/manifest\.json|\.json)$/i.test(f));
    const hasPublishMcp = files.some((f) => /publish-mcp/i.test(f));
    let mcpClass = 'none';
    if (mentionsMcp) {
      if (serverHits > 0 || pkgIsMcp || hasMcpb || (hasPublishMcp && /modelcontextprotocol/i.test(manifestText))) mcpClass = 'server-heuristic';
      else if (clientHits > 0) mcpClass = 'client-host';
      else if (mcpNamed.length > 0 && /mcp/i.test(readme)) mcpClass = 'mention-docs';
      else mcpClass = 'other-non-server';
    }
    rows.push({ full, hasSkillFiles: skillFiles.length, skillReadme: skillFiles.length ? 0 : 0, mcpMentions: mentionsMcp, mcpClass, mcpNamedFiles: mcpNamed.length, serverHits, clientHits, title: (readme.match(/^#\s+(.+)$/m) || [])[1] || '' });
  }
  const mcpCounts = {};
  for (const r of rows) mcpCounts[r.mcpClass] = (mcpCounts[r.mcpClass] || 0) + 1;
  const summary = {
    scanned: rows.length,
    reposWithSkillFiles: rows.filter((r) => r.hasSkillFiles > 0).length,
    totalSkillFiles: rows.reduce((n, r) => n + r.hasSkillFiles, 0),
    mcpMentions: rows.filter((r) => r.mcpMentions).length,
    mcpClasses: mcpCounts,
  };
  const result = { generatedAt: new Date().toISOString(), summary, serverHeuristicRepos: rows.filter((r) => r.mcpClass === 'server-heuristic').map((r) => r.full).sort(), repos: rows };
  if (opts.out) fs.writeFileSync(opts.out, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}
main();
