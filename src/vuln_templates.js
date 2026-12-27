// src/vuln_templates.js
// Nuclei-style YAML template scanner (subset): request templates with matchers.
// Supports: http GET/POST, status/word/regex matchers, and `extractors` (regex).
const fs = require('fs');
const path = require('path');
const yaml = require('./yaml_lite');

function asArray(v) { return Array.isArray(v) ? v : (v == null ? [] : [v]); }

function parseTemplate(text) {
  const doc = yaml.parse(text) || {};
  const requests = asArray(doc.requests || doc.http || doc['http-requests'] || []);
  const reqs = requests.map((r) => {
    const matchers = asArray(r.matchers || r['matchers-condition'] ? r.matchers : r.matchers);
    return {
      method: String(r.method || 'GET').toUpperCase(),
      path: asArray(r.path || r.paths || ['{{BaseURL}}']),
      headers: r.headers || {},
      body: r.body || null,
      matchers: asArray(r.matchers).map((m) => ({
        type: m.type || 'word',
        words: asArray(m.words || m.word),
        regex: asArray(m.regex),
        status: asArray(m.status),
        part: m.part || 'body',
        condition: m.condition || 'or',
        negative: Boolean(m.negative),
      })),
      matchersCondition: r['matchers-condition'] || 'or',
      extractors: asArray(r.extractors).map((e) => ({ type: e.type || 'regex', regex: asArray(e.regex), group: e.group || 1 })),
    };
  });
  return {
    id: doc.id || path.basename('template'),
    info: doc.info || {},
    requests: reqs,
  };
}

function loadTemplates(dir) {
  const out = [];
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ya?ml)$/i.test(e.name)) {
        try { out.push(parseTemplate(fs.readFileSync(p, 'utf8'))); } catch (err) {}
      }
    }
  };
  walk(dir);
  return out;
}

const ssrfGuardMod = require('./ssrf_guard');
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_REGEX_LEN = 512;
const MAX_REDIRECTS = 5;

function isPrivateIp(hostname) {
  return ssrfGuardMod.isPrivateIp(hostname);
}

function ssrfGuardSync(url) {
  let u;
  try { u = new URL(String(url)); } catch (e) { throw new Error('invalid url'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('blocked scheme: ' + u.protocol);
  if (u.username || u.password) throw new Error('credentials in URLs are not allowed');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || ssrfGuardMod.isPrivateIp(host)) {
    throw new Error('fetching private/loopback addresses is not allowed');
  }
  return u;
}

function ssrfGuard(url, opts) {
  // Synchronous scheme + literal check; DNS/pinned connection is done by
  // requestPublic() below so no unawaited async validation leaks.
  ssrfGuardSync(url);
  return url;
}

// Re-validate every redirect hop with the shared pinned-address public fetch.
async function publicFetch(initialUrl, opts) {
  const cap = (opts && opts.maxResponseBytes) || DEFAULT_MAX_RESPONSE_BYTES;
  const timeoutMs = (opts && opts.timeoutMs) || 10000;
  let url = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    ssrfGuardSync(url);
    const r = await ssrfGuardMod.requestPublic(url, { maxBytes: cap, timeoutMs, method: 'GET' });
    if (r.status >= 300 && r.status < 400 && r.headers.location) {
      if (hop === MAX_REDIRECTS) throw new Error('too many redirects');
      url = new URL(r.headers.location, url).href;
      continue;
    }
    return r;
  }
  throw new Error('too many redirects');
}

function substitute(s, vars) {
  return String(s || '').replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, k) => (vars[k] != null ? vars[k] : ''));
}

function compileRegex(r) {
  if (String(r || '').length > MAX_REGEX_LEN) return null;
  try { return new RegExp(r); } catch (e) { return null; } // bounded regex only
}

function matchOne(matcher, res, body) {
  const target = matcher.part === 'header' ? JSON.stringify(res.headers || {}) : body;
  let hit = false;
  if (matcher.type === 'status') hit = matcher.status.map(Number).includes(Number(res.status));
  else if (matcher.type === 'regex') hit = matcher.regex.some((r) => { const re = compileRegex(r); return re ? re.test(target) : false; });
  else hit = matcher.words.some((w) => target.includes(substitute(w, {})));
  return matcher.negative ? !hit : hit;
}

async function runTemplate(tpl, baseUrl, opts) {
  opts = opts || {};
  const results = [];
  for (const req of tpl.requests) {
    for (const rawPath of req.path) {
      let target = substitute(rawPath, { BaseURL: baseUrl, Hostname: (() => { try { return new URL(baseUrl).hostname; } catch (e) { return baseUrl; } })() });
      // Apply SSRF guard to block unsafe URLs
      try {
        target = ssrfGuard(target, { maxResponseBytes: opts.maxResponseBytes });
      } catch (e) {
        results.push({ templateId: tpl.id, target, error: String((e && e.message) || e), matched: false });
        continue;
      }
      let res;
      try {
        res = await publicFetch(target, opts);
      } catch (e) {
        results.push({ templateId: tpl.id, target, error: 'SSRF guard: ' + String((e && e.message) || e), matched: false });
        continue;
      }
      const body = res.text || '';
      const matcherHits = req.matchers.map((m) => matchOne(m, { status: res.status, headers: res.headers || {} }, body));
      const matched = req.matchersCondition === 'and'
        ? matcherHits.length > 0 && matcherHits.every(Boolean)
        : matcherHits.some(Boolean);
      const extracted = [];
      for (const ex of req.extractors) {
        for (const r of ex.regex) {
          const base = compileRegex(r);
          if (!base) continue;
          try {
            const re = new RegExp(base.source, base.flags.includes('g') ? base.flags : base.flags + 'g');
            let m;
            let guard = 0;
            while ((m = re.exec(body)) !== null && guard++ < 50) {
              extracted.push(m[ex.group] || m[0]);
              if (m[0].length === 0) re.lastIndex++;
            }
          } catch (e) {}
        }
      }
      results.push({ templateId: tpl.id, severity: (tpl.info && tpl.info.severity) || 'info', name: (tpl.info && tpl.info.name) || tpl.id, target, status: res.status, matched, extracted: extracted.slice(0, 20) });
    }
  }
  return results;
}

async function run(templates, target, opts) {
  const all = [];
  for (const t of templates) all.push(...await runTemplate(t, target, opts));
  return {
    target,
    templates: templates.length,
    requests: all.length,
    matches: all.filter((r) => r.matched),
    results: all,
    summary: { matched: all.filter((r) => r.matched).length, checked: all.length, verdict: all.some((r) => r.matched) ? 'findings' : 'clean' },
  };
}

function toSarif(report) {
  return {
    version: '2.1.0',
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [{
      tool: { driver: { name: 'quarscope-vuln-templates' } },
      results: report.matches.map((m) => ({
        ruleId: 'template/' + m.templateId,
        level: m.severity === 'critical' || m.severity === 'high' ? 'error' : 'warning',
        message: { text: (m.name || m.templateId) + ' matched at ' + m.target + ' (HTTP ' + m.status + ')' },
        locations: [{ physicalLocation: { artifactLocation: { uri: m.target } } }],
      })),
    }],
  };
}

module.exports = { parseTemplate, loadTemplates, runTemplate, run, toSarif, substitute };
