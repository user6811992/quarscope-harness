// tests/tool_eval.test.js
// Keep the default tool-call eval set aligned with tools that exist without
// an external REA MCP server; REA MCP cases live in the optional tools-rea set.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

test('default tool eval covers only default tools; REA MCP cases are opt-in', () => {
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'evals', 'tools.json'), 'utf8'));
  const rea = JSON.parse(fs.readFileSync(path.join(ROOT, 'evals', 'tools-rea.json'), 'utf8'));
  assert.ok(base.cases.length >= 5);
  const defaultTools = new Set(['list_files', 'read_file', 'search_files', 'write_file', 'delete_file', 'run_command', 'run_python']);
  const extra = require('../src/rea').TOOLS.map((t) => (t.function || t).name);
  for (const n of extra) defaultTools.add(n);
  for (const c of base.cases) {
    assert.ok(defaultTools.has(c.tool), 'default eval case ' + c.id + ' expects unavailable tool ' + c.tool);
  }
  assert.ok(rea.cases.some((c) => c.tool === 'rea_open_binary'));
  assert.ok(rea.cases.some((c) => c.tool === 'rea_inspect_pe_imports'));
  assert.match(rea.note, /REA MCP server/);
  // Harness installer must ship bin/ so quarscope-re-mcp and quarscope-re are installed.
  const iss = fs.readFileSync(path.join(ROOT, 'packaging', 'windows', 'installer.iss'), 'utf8');
  assert.ok(iss.includes('Source: "..\\..\\bin\\*"; DestDir: "{app}\\bin"'), 'Harness installer must include bin/*');
  const pkg = require('../package.json');
  assert.equal(pkg.bin['quarscope-re-mcp'], 'bin/quarscope-re-mcp.js');
});
