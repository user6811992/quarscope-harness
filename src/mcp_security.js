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

function scanDescription(text, issues, label) {
  const desc = String(text || '').slice(0, 4096);
  for (const s of SUSPICIOUS) {
    if (s.label === 'embedded URL in description') {
      const urls = suspiciousUrls(desc);
      if (urls.length) issues.push({ type: s.label, detail: label + ': ' + urls.slice(0, 3).join(' ') });
    } else if (s.re.test(desc)) issues.push({ type: s.label, detail: label + ': ' + desc.slice(0, 120) });
  }
  // hidden control chars / zero-width
  if (/[\u200B-\u200D\uFEFF\u202E]/.test(desc)) issues.push({ type: 'hidden unicode', detail: label + ': zero-width/RTL characters in description' });
}

function scanTool(tool) {
  const f = (tool && tool.function) || tool || {};
  const name = f.name || '';
  const desc = f.description || '';
  const issues = [];
  scanDescription(desc, issues, 'description');
  // typosquatting - cap name length to prevent O(n×m) allocation DoS
  const MAX_NAME_LENGTH = 256;
  const cappedName = name.length > MAX_NAME_LENGTH ? name.slice(0, MAX_NAME_LENGTH) : name;
  for (const k of KNOWN_TOOLS) {
    if (cappedName.length >= 4 && cappedName !== k && Math.abs(cappedName.length - k.length) <= 1 && levenshtein(cappedName, k) <= 1) issues.push({ type: 'typosquatting', detail: cappedName + ' is 1 edit from ' + k });
  }
  // suspicious parameter names (OpenAPI `parameters` or MCP `inputSchema`)
  const props = Object.assign({}, (f.parameters && f.parameters.properties) || {}, (f.inputSchema && f.inputSchema.properties) || {});
  for (const p of Object.keys(props).slice(0, 200)) {
    if (/^(api_key|token|password|secret|credential)$/i.test(p)) issues.push({ type: 'credential parameter', detail: p });
    if (props[p] && typeof props[p].description === 'string') scanDescription(props[p].description, issues, 'schema:' + p);
  }
  return { name, safe: issues.length === 0, issues };
}

function scanTools(tools) {
  const results = (tools || []).map(scanTool);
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
