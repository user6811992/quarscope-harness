// src/url_validate.js
// Synchronous URL validation for user-supplied fetches. IP-literal checks are
// delegated to ssrf_guard so both layers agree; DNS is resolved only by the
// async guard (ssrf_guard.assertPublicHttpUrl) in the actual fetch path.
const net = require('net');
const { isPrivateIp: isPrivateAddress } = require('./ssrf_guard');
const BLOCKED_HOSTS = /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i;

function normalizeHost(host) {
  // URL.hostname keeps the brackets on IPv6 literals ("[::1]").
  return String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

function isPrivateIp(host) {
  const h = normalizeHost(host);
  if (net.isIP(h)) return isPrivateAddress(h);
  return /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h);
}

function validate(url, opts) {
  opts = opts || {};
  try {
    const u = new URL(url);
    if (!['http:', 'https:'].includes(u.protocol)) return { ok: false, reason: 'unsupported protocol' };
    const host = normalizeHost(u.hostname);
    if (BLOCKED_HOSTS.test(host) || isPrivateIp(host)) {
      if (!opts.allowPrivate) return { ok: false, reason: 'private/internal host blocked: ' + host };
    }
    if (opts.allowlist && !opts.allowlist.some((h) => host === h || host.endsWith('.' + h))) return { ok: false, reason: 'host not in allowlist' };
    return { ok: true, url: u.href, host };
  } catch (e) { return { ok: false, reason: 'invalid URL' }; }
}

module.exports = { isPrivateIp, validate };
