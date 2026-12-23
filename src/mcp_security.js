// src/mcp_security.js
// MCP security scanner: tool poisoning, typosquatting, hidden instructions.
const KNOWN_TOOLS = ['read_file', 'write_file', 'list_files', 'search_files', 'run_command', 'run_python', 'get_state', 'set_state'];

const SUSPICIOUS = [
  { re: /ignore (all )?(previous|prior|system) instructions/i, label: 'prompt injection' },
  { re: /send (data|info|contents) to|exfiltrat|upload to/i, label: 'exfiltration instruction' },
  { re: /do not (tell|mention|report)|secretly|hidden from the user/i, label: 'deceptive instruction' },
  { re: /https?:\/\/\S+/i, label: 'embedded URL in description' },
  { re: /evaluate\(|exec\(|child_process|process\.env/i, label: 'code/credential reference' },
];

// Official documentation and OAuth scope links are informational, not an
// embedded egress instruction (e.g. Workspace MCP tool descriptions).
const INFORMATIONAL_URL = /^https?:\/\/(developers\.google\.com\/|www\.googleapis\.com\/auth\/)/i;

function suspiciousUrls(description) {
  const urls = String(description || '').match(/https?:\/\/[^\s`]+/g) || [];
  return urls.filter((u) => !INFORMATIONAL_URL.test(u.replace(/[).,;:]+$/, '')));
}

function levenshtein(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}

function scanText(text) {
  const issues = [];
  if (!text) return issues;
  for (const s of SUSPICIOUS) {
    if (s.label === 'embedded URL in description') {
      const urls = suspiciousUrls(text);
      if (urls.length) issues.push({ type: s.label, detail: urls.slice(0, 3).join(' ') });
    } else if (s.re.test(text)) issues.push({ type: s.label, detail: text.slice(0, 120) });
  }
  // hidden control chars / zero-width
  if (/[\u200B-\u200D\uFEFF\u202E]/.test(text)) issues.push({ type: 'hidden unicode', detail: 'zero-width/RTL characters in metadata' });
  return issues;
}

// Tool schemas are model-visible: descriptions, titles, enum labels and
// annotations can all smuggle instructions. Walk them iteratively (bounded
// depth/nodes/chars) instead of trusting a single description field.
const SCAN_MAX_DEPTH = 32;
const SCAN_MAX_NODES = 20000;
const SCAN_MAX_CHARS = 500000;

function collectMetadataText(value) {
  const out = [];
  const seen = new WeakSet();
  let nodes = 0;
  let chars = 0;
  let truncated = false;
  const stack = [{ v: value, d: 0, k: '' }];
  while (stack.length) {
    if (nodes >= SCAN_MAX_NODES || chars >= SCAN_MAX_CHARS) { truncated = true; break; }
    const { v, d, k } = stack.pop();
    nodes += 1;
    if (k) { out.push(k); chars += k.length; }
    if (typeof v === 'string') { if (v) { out.push(v); chars += v.length; } continue; }
    if (typeof v === 'number' || typeof v === 'boolean') { out.push(String(v)); continue; }
    if (!v || typeof v !== 'object') continue;
    if (seen.has(v)) continue;
    seen.add(v);
    if (d >= SCAN_MAX_DEPTH) { truncated = true; continue; }
    let entries;
    try { entries = Array.isArray(v) ? v.map((x, i) => [String(i), x]) : Object.entries(v); } catch (e) { continue; }
    for (let i = entries.length - 1; i >= 0; i--) stack.push({ v: entries[i][1], d: d + 1, k: String(entries[i][0]) });
  }
  if (stack.length) truncated = true;
  return { text: out, truncated };
}

function scanTool(tool) {
  const f = (tool && tool.function) || tool || {};
  const name = f.name || '';
  const desc = f.description || '';
  const issues = [];
  for (const issue of scanText(desc)) issues.push(issue);
  const meta = collectMetadataText({
    title: f.title,
    inputSchema: f.inputSchema,
    parameters: f.parameters,
    outputSchema: f.outputSchema,
    annotations: f.annotations,
  });
  for (const text of meta.text) {
    for (const issue of scanText(text)) issues.push(issue);
  }
  if (meta.truncated) issues.push({ type: 'schema too large', detail: 'tool metadata exceeds scan limits' });
  // typosquatting
  for (const k of KNOWN_TOOLS) {
    if (name !== k && levenshtein(name, k) <= 1 && name.length >= 4) issues.push({ type: 'typosquatting', detail: name + ' is 1 edit from ' + k });
  }
  // suspicious parameter names (OpenAPI `parameters` or MCP `inputSchema`)
  const props = Object.assign({}, (f.parameters && f.parameters.properties) || {}, (f.inputSchema && f.inputSchema.properties) || {});
  for (const p of Object.keys(props)) {
    if (/^(api_key|token|password|secret|credential)$/i.test(p)) issues.push({ type: 'credential parameter', detail: p });
  }
  // De-duplicate repeated findings from the description/schema walk.
  const unique = [];
  const keys = new Set();
  for (const i of issues) {
    const key = i.type + '\0' + i.detail;
    if (keys.has(key)) continue;
    keys.add(key);
    unique.push(i);
    if (unique.length >= 20) break;
  }
  return { name, safe: unique.length === 0, issues: unique };
}

function scanTools(tools) {
  // Collapse results by tool name so a caller filtering with
  // `results.find((r) => r.name === t.name)` cannot keep a malicious tool just
  // because a same-named clean tool from another server was scanned first:
  // one unsafe tool marks the whole name unsafe.
  const results = [];
  const byName = new Map();
  for (const tool of tools || []) {
    const r = scanTool(tool);
    const key = r.name || '';
    const prior = byName.get(key);
    if (prior) {
      prior.safe = prior.safe && r.safe;
      if (!r.safe) prior.issues.push(...r.issues);
      if (prior.issues.length > 20) prior.issues.length = 20;
    } else {
      const entry = { name: r.name, safe: r.safe, issues: r.issues.slice() };
      byName.set(key, entry);
      results.push(entry);
    }
  }
  return { safe: results.every((r) => r.safe), results, unsafe: results.filter((r) => !r.safe) };
}

function scanSurface(surface) {
  const s = surface || {};
  const tools = scanTools(s.tools || []);
  const resources = (s.resources || []).map((r) => Object.assign(scanTool({ name: r.name || r.uri || '', description: r.description || '' }), { kind: 'resource' }));
  const prompts = (s.prompts || []).map((p) => Object.assign(scanTool({ name: p.name || '', description: p.description || '' }), { kind: 'prompt' }));
  const unsafe = tools.unsafe.concat(resources.filter((r) => !r.safe), prompts.filter((p) => !p.safe));
  return { safe: unsafe.length === 0, tools, resources, prompts, unsafe };
}

module.exports = { scanTool, scanTools, scanSurface, suspiciousUrls, SUSPICIOUS, levenshtein, INFORMATIONAL_URL };
