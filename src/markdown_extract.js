// src/markdown_extract.js
// Token-efficient Markdown extraction from web pages (browser39 pattern).
function fromHTML(html, url) {
  let s = String(html || '');
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  s = s.replace(/<nav[\s\S]*?<\/nav>/gi, '').replace(/<header[\s\S]*?<\/header>/gi, '').replace(/<footer[\s\S]*?<\/footer>/gi, '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, t) => '\n' + '#'.repeat(Number(n)) + ' ' + strip(t) + '\n');
  s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, t) => '- ' + strip(t) + '\n');
  s = s.replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, t) => strip(t) + ' (' + href + ')');
  s = s.replace(/<(p|div|br|section|article)[^>]*>/gi, '\n').replace(/<\/(p|div|section|article)>/gi, '\n');
  s = s.replace(/<[^>]+>/g, '');
  s = s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  s = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).filter((l, i, a) => l !== a[i - 1]).join('\n');
  if (url) s = 'Source: ' + url + '\n\n' + s;
  return s.slice(0, 20000);
}

function strip(t) {
  return String(t || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

const BODY_CAP = 2 * 1024 * 1024;

// Connect to a specific validated address while keeping the hostname for the
// Host header and TLS SNI/verification. This closes the resolve-then-connect
// rebinding window that a plain fetch() leaves open.
function pinnedFetch(u, address) {
  const isHttps = u.protocol === 'https:';
  const mod = isHttps ? require('https') : require('http');
  const net = require('net');
  const hostname = u.hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve, reject) => {
    const req = mod.request({
      host: address,
      port: u.port || (isHttps ? 443 : 80),
      path: (u.pathname || '/') + (u.search || ''),
      method: 'GET',
      servername: isHttps && !net.isIP(hostname) ? hostname : undefined,
      headers: { Host: u.host, 'User-Agent': 'QuarScopeHarness/1.0', 'Accept-Encoding': 'identity' },
      timeout: 10000,
    }, (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > BODY_CAP) { chunks.push(c.subarray(0, Math.max(0, BODY_CAP - (total - c.length)))); res.destroy(); }
        else chunks.push(c);
      });
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        try {
          const enc = String(res.headers['content-encoding'] || '').toLowerCase();
          if (enc === 'gzip') buf = require('zlib').gunzipSync(buf, { maxOutputLength: BODY_CAP });
          else if (enc === 'deflate') buf = require('zlib').inflateSync(buf, { maxOutputLength: BODY_CAP });
          else if (enc === 'br') buf = require('zlib').brotliDecompressSync(buf, { maxOutputLength: BODY_CAP });
        } catch (e) { /* keep raw bytes */ }
        resolve({ status: res.statusCode, headers: res.headers, text: buf.toString('utf8') });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function plainFetch(u) {
  const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'QuarScopeHarness/1.0' } });
  return { status: r.status, headers: { location: r.headers.get('location') }, text: await r.text() };
}

async function fromUrl(url) {
  const v = require('./url_validate').validate(url);
  if (!v.ok) return 'error: URL blocked (' + v.reason + ')';
  const allowPrivate = process.env.QUARSCOPE_ALLOW_PRIVATE_URLS === 'true';
  const { resolvePublicAddresses } = require('./ssrf_guard');
  const net = require('net');
  try {
    // Follow redirects manually so every hop is re-validated (and pinned): a
    // public URL must not bounce the request to loopback or the LAN.
    let current = url;
    for (let hop = 0; hop < 5; hop++) {
      const u = new URL(current);
      let r;
      if (allowPrivate) {
        r = await plainFetch(u);
      } else {
        const hostname = u.hostname.replace(/^\[|\]$/g, '');
        const address = net.isIP(hostname) ? hostname : (await resolvePublicAddresses(hostname))[0].address;
        r = await pinnedFetch(u, address);
      }
      if (r.status >= 300 && r.status < 400 && r.headers.location) {
        current = new URL(r.headers.location, current).toString();
        continue;
      }
      if (r.status < 200 || r.status >= 300) return 'error: HTTP ' + r.status;
      return fromHTML(r.text, url);
    }
    return 'error: too many redirects';
  } catch (e) { return 'error: ' + String(e.message || e); }
}

module.exports = { fromHTML, fromUrl, strip };
