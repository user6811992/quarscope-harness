// src/mcp_apps.js
// MCP Apps protocol: render UIs embedded in chat served by MCP servers (modelcontextprotocol/ext-apps).
const UI_RESOURCE_PREFIX = 'ui://';

function isAppResource(uri) { return String(uri || '').startsWith(UI_RESOURCE_PREFIX); }
function parseAppUri(uri) {
  // ui://server/view?params
  const u = new URL(uri.replace('ui://', 'http://'));
  return { server: u.hostname, view: u.pathname.replace(/^\//, ''), params: Object.fromEntries(u.searchParams) };
}

const HTML_ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeAttr(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => HTML_ESCAPE[c]); }

// Dimensions are only ever simple CSS lengths; anything else falls back.
const DIM_RE = /^\d+(?:\.\d+)?(?:px|%|em|rem|vh|vw|pt|ch)?$/;
function cssLength(value, fallback) {
  const s = String(value == null ? '' : value).trim();
  return DIM_RE.test(s) ? s : fallback;
}

function renderTag(uri, opts) {
  opts = opts || {};
  const src = String(uri == null ? '' : uri);
  if (!isAppResource(src)) return '';
  const w = cssLength(opts.width, '100%');
  const h = cssLength(opts.height, '400px');
  return '<iframe src="' + escapeAttr(src) + '" style="width:' + w + ';height:' + h + ';border:1px solid var(--border);border-radius:8px;" sandbox="allow-scripts allow-same-origin"></iframe>';
}

module.exports = { UI_RESOURCE_PREFIX, isAppResource, parseAppUri, renderTag };
