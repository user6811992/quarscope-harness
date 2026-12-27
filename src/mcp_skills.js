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
  // Validate name against the skill ID allowlist ([a-z0-9._-]) and containment.
  let safeName;
  try { safeName = require('./id_validate').assertSafeId(name, path.join(DATA_DIR, 'skills'), '.md', 'invalid skill name'); }
  catch (e) { return null; }
  const p = path.join(DATA_DIR, 'skills', safeName + '.md');
  try { return { name: safeName, uri: 'skill://' + safeName, content: fs.readFileSync(p, 'utf8') }; } catch (e) { return null; }
}

module.exports = { list, get };
