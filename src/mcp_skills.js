// src/mcp_skills.js
// Skills over MCP: discover/distribute skills via MCP primitives (modelcontextprotocol/ext-skills).
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');

function list() {
  const dir = path.join(DATA_DIR, 'skills');
  let out = [];
  try { out = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => ({ name: f.slice(0, -3), uri: 'skill://' + f.slice(0, -3) })); } catch (e) {}
  return out;
}
function get(name) {
  // Sanitize name to prevent path traversal outside skills directory
  const safeName = String(name).trim().replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!safeName) return null;
  const p = path.join(DATA_DIR, 'skills', safeName + '.md');
  try { return { name, uri: 'skill://' + name, content: fs.readFileSync(p, 'utf8') }; } catch (e) { return null; }
}

module.exports = { list, get };
