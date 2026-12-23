// src/mcp_skills.js
// Skills over MCP: discover/distribute skills via MCP primitives (modelcontextprotocol/ext-skills).
const fs = require('fs');
const path = require('path');
const security = require('./core/security');
const { DATA_DIR } = require('./core/config');

// Skill ids are file names: no separators, drive letters or `..`.
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function list() {
  const dir = path.join(DATA_DIR, 'skills');
  let out = [];
  try { out = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => ({ name: f.slice(0, -3), uri: 'skill://' + f.slice(0, -3) })); } catch (e) {}
  return out;
}
function get(name) {
  const id = String(name == null ? '' : name);
  if (!ID_RE.test(id)) return null;
  const base = path.join(DATA_DIR, 'skills');
  const p = path.join(base, id + '.md');
  try {
    if (!security.isInside(security.realpathLoose(base), security.realpathLoose(p))) return null;
    return { name: id, uri: 'skill://' + id, content: security.readFileInside(p, [base], 'utf8') };
  } catch (e) { return null; }
}

module.exports = { list, get };
