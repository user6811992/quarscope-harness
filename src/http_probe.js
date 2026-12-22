// src/http_probe.js
// httpx-style HTTP probing: status, title, server, tech fingerprint, redirect chain.
const TECH_SIGNATURES = [
  { name: 'nginx', re: /nginx/i, where: 'server' },
  { name: 'apache', re: /apache/i, where: 'server' },
  { name: 'iis', re: /microsoft-iis/i, where: 'server' },
  { name: 'cloudflare', re: /cloudflare/i, where: 'any' },
  { name: 'vercel', re: /vercel/i, where: 'any' },
  { name: 'netlify', re: /netlify/i, where: 'any' },
  { name: 'express', re: /^express$/i, where: 'x-powered-by' },
  { name: 'next.js', re: /next\.js/i, where: 'any' },
  { name: 'react', re: /react/i, where: 'body' },
  { name: 'vue', re: /vue\.js|__vue__/i, where: 'body' },
  { name: 'preact', re: /preact/i, where: 'body' },
  { name: 'wordpress', re: /wp-content|wordpress/i, where: 'body' },
  { name: 'drupal', re: /drupal/i, where: 'body' },
  { name: 'joomla', re: /joomla/i, where: 'body' },
  { name: 'shopify', re: /shopify/i, where: 'any' },
  { name: 'php', re: /php/i, where: 'x-powered-by' },
  { name: 'asp.net', re: /asp\.net/i, where: 'any' },
  { name: 'django', re: /csrftoken|django/i, where: 'body' },
  { name: 'rails', re: /rails|_session_id/i, where: 'any' },
  { name: 'flask', re: /werkzeug/i, where: 'server' },
  { name: 'grafana', re: /grafana/i, where: 'any' },
  { name: 'jenkins', re: /jenkins/i, where: 'any' },
  { name: 'gitlab', re: /gitlab/i, where: 'any' },
  { name: 'github-pages', re: /github\.com|x-github/i, where: 'any' },
  { name: 'tomcat', re: /tomcat|coyote/i, where: 'any' },
  { name: 'jetty', re: /jetty/i, where: 'server' },
];

function fingerprint(headers, body, setCookie) {
  const found = new Set();
  const lower = String(body || '').slice(0, 20000);
  for (const sig of TECH_SIGNATURES) {
    let hay = '';
    if (sig.where === 'server') hay = headers['server'] || '';
    else if (sig.where === 'x-powered-by') hay = headers['x-powered-by'] || '';
    else if (sig.where === 'body') hay = lower;
    else hay = [headers['server'], headers['x-powered-by'], headers['via'], setCookie, lower].filter(Boolean).join(' ');
    if (sig.re.test(hay)) found.add(sig.name);
  }
  return Array.from(found).sort();
}

function extractTitle(body) {
  const m = String(body || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 120) : '';
}

async function probeOne(target, opts) {
  opts = opts || {};
  const started = Date.now();
  const chain = [];
  let status = 0;
  let headers = {};
  let body = '';
  let finalUrl = target;
  try {
    let current = target;
    for (let hop = 0; hop <= 5; hop++) {
      // Pinned + re-validated for every hop (private targets need the env opt-out).
      const r = await require('./ssrf_guard').requestPublic(current, { timeoutMs: opts.timeoutMs || 8000, headers: opts.headers, maxBytes: opts.maxBodyBytes || 5 * 1024 * 1024 });
      status = r.status;
      headers = r.headers || {};
      body = r.text || '';
      finalUrl = r.url || current;
      if (status >= 300 && status < 400 && headers.location && hop < 5) {
        chain.push({ status, location: headers.location });
        current = new URL(headers.location, current).toString();
        continue;
      }
      break;
    }
  } catch (e) {
    return { url: target, ok: false, error: String((e && e.message) || e), duration: Date.now() - started };
  }
  const setCookie = headers['set-cookie'] || '';
  return {
    url: target,
    finalUrl,
    ok: status >= 200 && status < 300,
    status,
    duration: Date.now() - started,
    title: extractTitle(body),
    server: headers.server || '',
    contentType: headers['content-type'] || '',
    bytes: body.length,
    redirects: chain,
    tech: fingerprint(headers, body, setCookie),
    headers: opts.includeHeaders ? headers : undefined,
  };
}

async function probe(targets, opts) {
  const list = Array.isArray(targets) ? targets : [targets];
  const concurrency = Math.max(1, Math.min(8, (opts && opts.concurrency) || 4));
  const results = [];
  let i = 0;
  async function worker() {
    while (i < list.length) {
      const idx = i++;
      results[idx] = await probeOne(list[idx], opts);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return {
    results,
    summary: {
      total: results.length,
      alive: results.filter((r) => r.ok).length,
      errored: results.filter((r) => r.error).length,
      tech: Array.from(new Set(results.flatMap((r) => r.tech || []))).sort(),
    },
  };
}

module.exports = { probe, probeOne, fingerprint, extractTitle, TECH_SIGNATURES };
