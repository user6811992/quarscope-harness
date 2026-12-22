// src/http_utils.js — safe helpers for the built-in web server.
const path = require('path');
const crypto = require('crypto');
const { hashToken } = require('./token_hash');

/**
 * Resolve a request path to a file inside `root`.
 * Returns null when the path would escape `root` (or is malformed).
 */
function resolvePublicPath(root, urlPath) {
  if (typeof urlPath !== 'string') return null;
  const rootAbs = path.resolve(root);
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split('?')[0]); }
  catch (e) { return null; }
  if (decoded.includes('\0')) return null;

  // Windows treats backslashes as separators; normalize before validating.
  decoded = decoded.replace(/\\/g, '/');
  const rel = decoded.replace(/^\/+/, '') || 'index.html';
  const target = path.resolve(rootAbs, rel);
  const inside = path.relative(rootAbs, target);
  if (inside.startsWith('..' + path.sep) || inside === '..' || path.isAbsolute(inside)) return null;
  return target;
}

/**
 * Constant-time token comparison. Hashes both sides first so comparison
 * length is fixed. Returns true when no token is configured.
 */
function tokenMatches(supplied, expected) {
  if (!expected) return true;
  const a = Buffer.from(hashToken(supplied || ''));
  const b = Buffer.from(hashToken(expected));
  return crypto.timingSafeEqual(a, b);
}

/**
 * Read a token from the Authorization header only. URL query tokens are a
 * bearer-secret leak in logs, proxies, and browser history; they are rejected
 * unless QUARSCOPE_ALLOW_URL_TOKEN=1 is explicitly set for migration.
 */
function extractToken(req) {
  const header = String((req.headers && req.headers.authorization) || '').replace(/^Bearer\s+/i, '').trim();
  if (header) return { token: header, source: 'header' };
  if (process.env.QUARSCOPE_ALLOW_URL_TOKEN === '1') {
    try {
      const q = new URL(req.url || '/', 'http://x').searchParams.get('token');
      if (q) return { token: q, source: 'query' };
    } catch (e) { /* ignore malformed URLs */ }
  }
  return { token: '', source: null };
}

// Local-only HTTP transports (MCP servers) must reject DNS-rebinding Host
// headers and cross-origin browser requests, like the main web server does.
function hostAllowed(req, boundHost) {
  const hostHeader = String((req.headers && req.headers.host) || '');
  if (!hostHeader) return false;
  let u;
  try { u = new URL('http://' + hostHeader); } catch (e) { return false; }
  if (u.username || u.password || (u.pathname && u.pathname !== '/') || u.search || u.hash) return false;
  const name = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const allowed = new Set(['127.0.0.1', 'localhost', '::1']);
  const bound = String(boundHost || '127.0.0.1').toLowerCase();
  if (bound !== '0.0.0.0' && bound !== '::') allowed.add(bound);
  if (allowed.has(name)) return true;
  // When bound to a wildcard address, LAN clients use an IP literal; a DNS
  // name is exactly what a rebinding attack needs, so it stays rejected.
  if ((bound === '0.0.0.0' || bound === '::') && require('net').isIP(name)) return true;
  return false;
}

function originMatchesHost(req) {
  const origin = req.headers && req.headers.origin;
  if (origin === undefined) return true;
  try { return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase(); } catch (e) { return false; }
}

function isJsonContentType(req) {
  return /application\/json/i.test(String((req.headers && req.headers['content-type']) || ''));
}

// Read at most `cap` bytes from a fetch Response without buffering the rest.
async function readCapped(res, cap) {
  if (!res || !res.body || typeof res.body.getReader !== 'function') return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let out = '';
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > cap) { try { await reader.cancel(); } catch (e) {} break; }
      out += decoder.decode(value, { stream: true });
    }
    out += decoder.decode();
  } catch (e) { /* return what was read */ }
  return out;
}

module.exports = { resolvePublicPath, tokenMatches, extractToken, hostAllowed, originMatchesHost, isJsonContentType, readCapped };
