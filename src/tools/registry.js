// src/tools/registry.js
// Assembles the tool list for an agent run and applies capability/budget filters.
const coding = require('./coding');
const capabilities = require('../core/capabilities');

const CLEAN_ROOM_BLOCKED = new Set([
  'read_file','write_file','delete_file','list_files','search_files',
  'run_command','run_python',
]);

function isCleanRoomBlocked(name) {
  if (CLEAN_ROOM_BLOCKED.has(name)) return true;
  if (/(^|_)(read|file|exec|run|fetch|search)/i.test(name) && !/memory/i.test(name)) return true;
  return false;
}

function assemble(opts) {
  opts = opts || {};
  const toolBudget = opts.toolBudget || 64;
  const progressiveTools = opts.progressiveTools || 0;
  const allowedTools = opts.allowedTools;
  const deniedTools = opts.deniedTools;
  const includeCoding = opts.includeCoding !== false;
  const offline = !!opts.offline;
  let tools = [];
  if (includeCoding) {
    let codingTools = coding.codingToolsAsOpenai();
    if (offline) {
      // remove network-dependent tools in offline mode
      codingTools = codingTools.filter((t) => t.function.name !== 'web_search');
    }
    tools = tools.concat(codingTools);
  }
  const ext = opts.externalTools || {};
  for (const src of Object.keys(ext)) {
    for (const t of (ext[src] || [])) {
      tools.push({ type: 'function', function: { name: `${src}_${t.name}`, description: t.description || '', parameters: t.inputSchema || { type: 'object', properties: {} } } });
    }
  }
  tools = capabilities.filterTools(tools, { allowedTools, deniedTools });
  if (tools.length > toolBudget && progressiveTools <= 0) {
    const codingNames = new Set(coding.CODING_TOOLS.map((t) => t.name));
    const external = (n) => !codingNames.has(n);
    const codingTools = tools.filter((t) => !external(t.function.name));
    const externals = tools.filter((t) => external(t.function.name));
    // Reserve up to half the budget for external/MCP tools instead of letting
    // coding tools consume all of it and silently dropping REA et al.
    const externalShare = externals.length ? Math.max(1, Math.floor(toolBudget / 2)) : 0;
    const codingShare = Math.max(1, toolBudget - externalShare);
    tools = codingTools.slice(0, codingShare).concat(externals.slice(0, externalShare));
  }
  return tools;
}

module.exports = { assemble, isCleanRoomBlocked };
