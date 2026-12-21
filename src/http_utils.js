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

module.exports = { resolvePublicPath, tokenMatches, extractToken };
