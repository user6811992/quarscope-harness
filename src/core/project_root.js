// src/core/project_root.js
// One workspace root for every entry point. QUARSCOPE_PROJECT_ROOT wins so the
// CLI, MCP server, routes and REPL do not silently operate on the install dir.
const path = require('path');

function projectRootPath() {
  return path.resolve(process.env.QUARSCOPE_PROJECT_ROOT || process.cwd());
}

module.exports = { projectRootPath };
