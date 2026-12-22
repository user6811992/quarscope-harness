// src/security_rules.js
// Report-only local security rules for provider secrets and agent configs.
// No network, no telemetry, no writes. Findings are review candidates, not
// verdicts. Rule schema: { id, severity, cwe, language, pattern }.

const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Provider secrets
// ---------------------------------------------------------------------------

const PROVIDER_RULES = [
  {
    id: 'provider-openai-key',
    severity: 'high',
    cwe: 'CWE-798',
    language: 'any',
    pattern: /\b(?:sk-proj|sk-live|sk)-[A-Za-z0-9_-]{20,}\b/,
  },
  {
    id: 'provider-generic-assignment',
    severity: 'high',
    cwe: 'CWE-798',
    language: 'any',
    // The lookahead avoids reporting the OpenAI rule twice.
    pattern: /(?:api[_-]?key|access[_-]?token|client[_-]?secret|secret[_-]?key)\s*[:=]\s*["'](?!sk-)([A-Za-z0-9_\-]{20,})["']/i,
  },
  {
    id: 'provider-env-assignment',
    severity: 'high',
    cwe: 'CWE-798',
    language: 'env',
    pattern: /^\s*(?:API[_-]?KEY|ACCESS[_-]?TOKEN|CLIENT[_-]?SECRET|SECRET[_-]?KEY)\s*=\s*([A-Za-z0-9_\-]{20,})\s*$/im,
  },
  {
    id: 'provider-endpoint',
    severity: 'low',
    cwe: 'CWE-200',
    language: 'agent-config',
    pattern: /(?:base[_-]?url|endpoint)\s*[:=]\s*["'](https?:\/\/[^"']+)["']/i,
  },
];

// ---------------------------------------------------------------------------
// Agent configuration risks
// ---------------------------------------------------------------------------

const AGENT_CONFIG_RULES = [
  {
    id: 'agent-auto-approve-destructive',
    severity: 'high',
    cwe: 'CWE-693',
    language: 'agent-config',
    pattern: /(?:auto[_-]?approve|auto[_-]?accept|allow[_-]?destructive)\s*[:=]\s*true/i,
  },
  {
    id: 'agent-dangerous-command',
    severity: 'high',
    cwe: 'CWE-78',
    language: 'agent-config',
    pattern: /(?:rm\s+-rf\s+\/|format\s+[a-z]:|mkfs\.|dd\s+if=|chmod\s+777|(?:curl|wget)\s+[^\s|]+\s*\|\s*(?:sh|bash))/i,
  },
  {
    id: 'agent-unbounded-tools',
    severity: 'medium',
    cwe: 'CWE-770',
    language: 'agent-config',
    pattern: /(?:max[_-]?tokens|timeout)\s*[:=]\s*(?:0|[1-9]\d{5,})/i,
  },
  {
    id: 'agent-path-traversal',
    severity: 'medium',
    cwe: 'CWE-22',
    language: 'agent-config',
    pattern: /(?:path|dir|root|workdir)\s*[:=]\s*["'][^"']*\.\./i,
  },
];

// ---------------------------------------------------------------------------
// Allowlists
// ---------------------------------------------------------------------------

const ALLOWLIST = {
  // Path fragments skipped by scanText and scanDirectory. docs/ is skipped so
  // the harness's own documentation is never treated as an agent config.
  paths: [
    '.git', 'node_modules', 'data', 'dist', 'pkg', 'coverage',
    'vendor', 'ggml', 'Malspark', '.venv', 'site-packages', 'docs',
  ],
  patternIds: new Set(),
};

const AGENT_CONFIG_FILES = new Set([
  '.cursorrules', '.clinerules', '.windsurfrules', '.roorules',
  'agents.md', 'claude.md', 'gemini.md', 'copilot-instructions.md',
  'mcp.json', 'claude_desktop_config.json', 'cline_mcp_settings.json',
  '.mcp.json',
]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalize(value) {
  return String(value || '').replace(/\\/g, '/').toLowerCase();
}

function isAllowlistedPath(filePath) {
  const p = '/' + normalize(filePath).replace(/^\/+/, '');
  return ALLOWLIST.paths.some((entry) => p.includes(`/${entry}/`) || p.endsWith(`/${entry}`));
}

function isAgentConfig(filePath) {
  const p = normalize(filePath);
  const base = p.split('/').pop();
  if (AGENT_CONFIG_FILES.has(base)) return true;
  return /(?:^|\/)(?:\.cursor\/rules|\.github\/instructions|\.github\/prompts|\.claude)\//.test(p);
}

function isLowEntropy(value) {
  const s = String(value || '');
  if (s.length < 20) return true;
  if (/^(.)\1+$/.test(s)) return true;
  if (/^(?:x+|X+|0+|1+|\*+|\.+|-+)$/.test(s)) return true;
  if (new Set(s).size <= 4) return true;
  return /^(?:abc|123|dead|beef|test|example|sample|placeholder|changeme|your[_-]?key|dummy)/i.test(s);
}

function isLocalUrl(value) {
  try {
    const u = new URL(value);
    return ['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(u.hostname) || u.hostname.endsWith('.local');
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------

function scanText(text, languageOrOpts, filePath, additionalAllowlist = {}) {
  const opts = (typeof languageOrOpts === 'object' && languageOrOpts !== null)
    ? languageOrOpts
    : { language: languageOrOpts, filePath, additionalAllowlist };
  const source = String(text || '');
  const language = opts.language || 'any';
  const file = opts.filePath || '<text>';
  const findings = [];

  if (isAllowlistedPath(file)) return findings;

  const agentConfig = opts.agentConfig === true || isAgentConfig(file);
  if (['md', 'markdown'].includes(language) && !agentConfig) return findings;

  const activeRules = [];
  if (agentConfig) activeRules.push(...AGENT_CONFIG_RULES);
  if (agentConfig || !['md', 'markdown'].includes(language)) activeRules.push(...PROVIDER_RULES);

  for (const rule of activeRules) {
    if (ALLOWLIST.patternIds.has(rule.id)) continue;
    if (rule.language === 'agent-config' && !agentConfig) continue;
    if (rule.language !== 'any' && rule.language !== 'agent-config' && rule.language !== language) continue;
    const match = source.match(rule.pattern);
    if (!match) continue;
    const value = match[1] || match[0];
    if (['provider-generic-assignment', 'provider-env-assignment'].includes(rule.id) && isLowEntropy(value)) continue;
    if (rule.id === 'provider-endpoint' && isLocalUrl(value)) continue;
    findings.push({
      id: rule.id,
      severity: rule.severity,
      cwe: rule.cwe,
      language: agentConfig ? 'agent-config' : language,
      file,
      pattern: rule.pattern.toString(),
      matched: String(value).slice(0, 200),
    });
  }

  return findings;
}

const CODE_EXTENSIONS = new Set([
  '.js', '.ts', '.jsx', '.tsx', '.py', '.go', '.rs', '.java',
  '.php', '.rb', '.vue', '.env',
]);

function scanDirectory(root, opts = {}) {
  root = root || process.cwd();
  const findings = [];
  const maxFiles = opts.maxFiles || 500;
  const skipDirs = new Set([
    'node_modules', '.git', 'data', 'dist', 'pkg', 'coverage',
    'vendor', 'ggml', 'Malspark', '.venv', 'site-packages',
  ]);
  let files = 0;

  function walk(dir) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (files >= maxFiles) return;
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) walk(path.join(dir, entry.name));
        continue;
      }
      const p = path.join(dir, entry.name);
      const base = entry.name.toLowerCase();
      const isEnv = base === '.env' || base.startsWith('.env.');
      const ext = isEnv ? '.env' : path.extname(base);
      const agentConfig = isAgentConfig(p);
      if (!agentConfig && !CODE_EXTENSIONS.has(ext)) continue;
      files += 1;
      let text;
      try { text = fs.readFileSync(p, 'utf8'); } catch { continue; }
      const language = agentConfig ? 'agent-config' : ext.slice(1);
      const fileFindings = scanText(text, { language, filePath: p, agentConfig });
      if (fileFindings.length) findings.push(...fileFindings);
    }
  }

  walk(root);
  const counts = findings.reduce((acc, finding) => {
    acc[finding.severity] = (acc[finding.severity] || 0) + 1;
    return acc;
  }, {});
  return { files, findings, counts, reportOnly: true };
}

module.exports = {
  scanDirectory,
  scanText,
  isAgentConfig,
  isLowEntropy,
  PROVIDER_RULES,
  AGENT_CONFIG_RULES,
  ALLOWLIST,
};

// Report-only CLI: prints findings, never fails the caller.
if (require.main === module) {
  const result = scanDirectory(process.argv[2] || '.');
  console.log(JSON.stringify({
    files: result.files,
    counts: result.counts,
    findings: result.findings.slice(0, 10),
  }, null, 2));
}
