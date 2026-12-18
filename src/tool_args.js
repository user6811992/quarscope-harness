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

function parse(raw) {
  if (raw == null) return { args: {}, error: null };
  if (typeof raw !== 'string') {
    if (typeof raw === 'object' && !Array.isArray(raw)) return { args: raw, error: null };
    return { args: {}, error: 'arguments must be a JSON object' };
  }
  try {
    const args = JSON.parse(raw);
    if (!args || typeof args !== 'object' || Array.isArray(args)) return { args: {}, error: 'arguments must be a JSON object' };
    return { args, error: null };
  } catch (e) {
    return { args: {}, error: String(e.message || e) };
  }
}

module.exports = { normalize, parse };

