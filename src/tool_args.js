// src/tool_args.js
// Normalise harmless argument sloppiness from small models.
const OPTIONAL_ROOT_PATH = new Set(['list_files', 'search_files']);

function normalize(name, args) {
  const out = Object.assign({}, args || {});
  if (OPTIONAL_ROOT_PATH.has(name)) {
    if (typeof out.path !== 'string' || !out.path.trim() || /^[\\/]+$/.test(out.path.trim())) out.path = '.';
  }
  return out;
}

module.exports = { normalize };
