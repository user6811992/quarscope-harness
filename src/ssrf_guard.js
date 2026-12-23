// src/ssrf_guard.js
// SSRF guard for user-supplied URLs: canonicalize IP literals (including
// IPv4-mapped IPv6) and block loopback/private/link-local ranges after DNS.
const net = require('net');
const dns = require('dns');
const http = require('http');
const https = require('https');

function isPrivateIPv4(bytes) {
  const [a, b, c] = bytes;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast / reserved / broadcast
  return false;
}

function ipv6Bytes(raw) {
  let s = String(raw || '').toLowerCase().split('%')[0];
  const v4tail = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(s);
  if (v4tail) {
    const p = v4tail[1].split('.').map(Number);
    if (p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((p[0] << 8) | p[1]).toString(16);
    const lo = ((p[2] << 8) | p[3]).toString(16);
    s = s.slice(0, v4tail.index) + hi + ':' + lo;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  let groups;
  if (halves.length === 2) {
    const zeros = 8 - left.length - right.length;
    if (zeros < 1) return null;
    groups = left.concat(new Array(zeros).fill('0'), right);
  } else {
    groups = left;
  }
  if (groups.length !== 8) return null;
  const nums = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    nums.push(parseInt(g, 16));
  }
  const bytes = [];
  for (const n of nums) bytes.push((n >> 8) & 0xff, n & 0xff);
  return bytes;
}

function isPrivateIp(raw) {
  const ip = String(raw || '').trim().replace(/^\[|\]$/g, '').split('%')[0];
  if (net.isIPv4(ip)) return isPrivateIPv4(ip.split('.').map(Number));
  if (!net.isIPv6(ip)) return false;
  const bytes = ipv6Bytes(ip);
  if (!bytes) return true;
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d) including :: and ::1
  if (bytes.slice(0, 10).every((b) => b === 0) && ((bytes[10] === 0xff && bytes[11] === 0xff) || (bytes[10] === 0 && bytes[11] === 0))) {
    return isPrivateIPv4(bytes.slice(12, 16));
  }
  if ((bytes[0] & 0xfe) === 0xfc) return true; // fc00::/7 unique local
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local
  if (bytes[0] === 0xff) return true; // ff00::/8 multicast
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return true; // 2001:db8::/32
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return isPrivateIPv4(bytes.slice(2, 6)); // 6to4 embedded IPv4
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) return isPrivateIPv4(bytes.slice(12, 16)); // NAT64
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) return true; // Teredo 2001::/32
  return false;
}

function blockedError() {
  return Object.assign(new Error('fetching private/loopback addresses is not allowed'), { status: 403 });
}

async function resolvePublicAddresses(hostname) {
  let addrs;
  try { addrs = await dns.promises.lookup(hostname, { all: true, verbatim: true }); }
  catch (e) { throw Object.assign(new Error('could not resolve host: ' + hostname), { status: 502 }); }
  if (!addrs || !addrs.length) throw Object.assign(new Error('could not resolve host: ' + hostname), { status: 502 });
  for (const a of addrs) {
    if (isPrivateIp(a.address)) throw blockedError();
  }
  return addrs;
}

async function assertPublicHttpUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch (e) { throw Object.assign(new Error('invalid url'), { status: 400 }); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw Object.assign(new Error('only http/https URLs are allowed'), { status: 400 });
  if (u.username || u.password) throw Object.assign(new Error('credentials in URLs are not allowed'), { status: 400 });
  const hostname = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname) throw Object.assign(new Error('invalid url'), { status: 400 });
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) throw blockedError();
    return u;
  }
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || /^\d+$/.test(hostname) || /^0x/i.test(hostname)) {
    throw blockedError();
  }
  await resolvePublicAddresses(hostname);
  return u;
}

// Connect to a specific validated address while keeping the hostname for the
// Host header and TLS SNI/verification. Closes the resolve-then-connect
// rebinding window that a plain fetch() leaves open.
function pinnedRequest(u, address, opts) {
  opts = opts || {};
  const isHttps = u.protocol === 'https:';
  const mod = isHttps ? https : http;
  const cap = opts.maxBytes || 2 * 1024 * 1024;
  const hostname = u.hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve, reject) => {
    const req = mod.request({
      host: address,
      port: u.port || (isHttps ? 443 : 80),
      path: (u.pathname || '/') + (u.search || ''),
      method: opts.method || 'GET',
      servername: isHttps && net.isIP(hostname) === 0 ? hostname : undefined,
      headers: Object.assign({ Host: u.host, 'User-Agent': 'QuarScopeHarness/1.0', 'Accept-Encoding': 'identity' }, opts.headers || {}),
      timeout: opts.timeoutMs || 10000,
    }, (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > cap) {
          // Truncate and explicitly reject the promise to avoid hanging
          chunks.push(c.subarray(0, Math.max(0, cap - (total - c.length))));
          res.destroy();
          reject(new Error('HTTP response exceeds maxBytes cap of ' + cap));
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        try {
          const enc = String(res.headers['content-encoding'] || '').toLowerCase();
          if (enc === 'gzip') buf = require('zlib').gunzipSync(buf, { maxOutputLength: cap });
          else if (enc === 'deflate') buf = require('zlib').inflateSync(buf, { maxOutputLength: cap });
          else if (enc === 'br') buf = require('zlib').brotliDecompressSync(buf, { maxOutputLength: cap });
        } catch (e) { /* keep raw bytes */ }
        resolve({ status: res.statusCode, headers: res.headers, text: buf.toString('utf8'), url: u.href });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

// One validated GET: resolves the host, rejects private answers, then connects
// to that exact address. Redirects are the caller's job (each hop must be
// re-validated). QUARSCOPE_ALLOW_PRIVATE_URLS=true is the explicit opt-out.
async function requestPublic(raw, opts) {
  opts = opts || {};
  if (opts.allowPrivate || process.env.QUARSCOPE_ALLOW_PRIVATE_URLS === 'true') {
    const r = await fetch(String(raw), { redirect: 'manual', signal: AbortSignal.timeout(opts.timeoutMs || 10000), headers: opts.headers || {} });
    const headers = {};
    r.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    return { status: r.status, headers, text: await r.text(), url: String(raw) };
  }
  const u = await assertPublicHttpUrl(raw);
  const hostname = u.hostname.replace(/^\[|\]$/g, '');
  const address = net.isIP(hostname) ? hostname : (await resolvePublicAddresses(hostname))[0].address;
  return pinnedRequest(u, address, opts);
}

module.exports = { isPrivateIp, assertPublicHttpUrl, resolvePublicAddresses, pinnedRequest, requestPublic };
