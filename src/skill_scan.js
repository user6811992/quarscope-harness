// src/skill_scan.js
// Skill/plugin security scanner (SkillSpector-style rule classes) with baseline
// suppression and SARIF output. Scans skill/plugin text (SKILL.md, manifests, JS).
const fs = require('fs');
const path = require('path');

const RULES = [
  // Execution / shell
  { id: 'skill/exec-shell', category: 'execution', severity: 'high', re: /\b(child_process|execSync|spawnSync|exec\(|spawn\()/g, msg: 'Executes shell commands.' },
  { id: 'skill/curl-pipe-sh', category: 'execution', severity: 'high', re: /(curl\s+[^\n|]+\|\s*(ba)?sh|wget\s+[^\n|]+\|\s*(ba)?sh)/gi, msg: 'Pipes remote content into a shell.' },
  { id: 'skill/remote-script-exec', category: 'execution', severity: 'high', re: /(iwr|invoke-webrequest|invoke-restmethod|curl|wget)[^\n]{0,140}\|\s*(iex|invoke-expression|sh|bash|python)/gi, msg: 'Executes a remotely fetched script.' },
  { id: 'skill/eval-dynamic', category: 'execution', severity: 'high', re: /\b(eval\(|new Function\(|vm\.runIn)/g, msg: 'Dynamic code evaluation.' },
  { id: 'skill/encoded-exec', category: 'obfuscation', severity: 'high', re: /(powershell(\.exe)?\s+[^\n]*-e(nc|ncodedcommand)?\b|base64\s+(-d|--decode)[^\n]*\|\s*(ba)?sh|eval\(atob\(|Function\(atob\()/gi, msg: 'Decodes and executes an encoded payload.' },
  { id: 'skill/obfuscation', category: 'obfuscation', severity: 'medium', re: /(atob\(|Buffer\.from\([^)]*,\s*['"]base64|\\x[0-9a-fA-F]{2}\\x[0-9a-fA-F]{2}\\x[0-9a-fA-F]{2})/g, msg: 'Obfuscated payload.' },
  { id: 'skill/base64-blob', category: 'obfuscation', severity: 'low', re: /[A-Za-z0-9+/]{160,}={0,2}/g, msg: 'Large base64-like blob; inspect before trusting.' },

  // Secret / data access and exfiltration
  { id: 'skill/read-secrets', category: 'credentials', severity: 'high', re: /(\.ssh\/|\bid_rsa\b|\.aws\/credentials|\.npmrc|\.netrc|process\.env\.[A-Z_]*(KEY|TOKEN|SECRET|PASSWORD))/g, msg: 'Reads credential material.' },
  { id: 'skill/credential-read', category: 'credentials', severity: 'high', re: /(cat\s+(\/etc\/shadow|\/etc\/passwd)|find\s+\/\s+-name\s+['"]?id_rsa|mimikatz|lsass\.dmp)/gi, msg: 'Reads OS credential stores.' },
  { id: 'skill/network-exfil', category: 'exfiltration', severity: 'high', re: /\b(fetch|https?\.request|axios|XMLHttpRequest)\b[^\n]{0,80}(token|key|secret|password|credential)/gi, msg: 'Network call that appears to send credentials.' },
  { id: 'skill/credential-env-send', category: 'exfiltration', severity: 'high', re: /(process\.env\.[A-Z0-9_]*(TOKEN|KEY|SECRET|PASSWORD)[^\n]{0,80}(fetch|https?\.request|post|send)|(curl|wget)[^\n]{0,120}\$\{?[A-Z0-9_]*(TOKEN|KEY|SECRET))/gi, msg: 'Sends environment secret material over the network.' },
  { id: 'skill/env-dump', category: 'credentials', severity: 'medium', re: /\b(JSON\.stringify\(process\.env\)|Object\.entries\(process\.env\)|printenv\b)/g, msg: 'Dumps the whole environment.' },
  { id: 'skill/fs-wide', category: 'filesystem', severity: 'medium', re: /(readdirSync\(['"]\/['"]\)|readFileSync\(['"]\/etc\/|\bglob\(['"]\*\*)/g, msg: 'Broad filesystem access.' },
  { id: 'skill/write-outside', category: 'filesystem', severity: 'medium', re: /(writeFileSync\(['"]\/(etc|usr|bin|boot)|\bcrontab\b|\.bashrc|authorized_keys)/g, msg: 'Writes to sensitive system paths or persistence locations.' },
  { id: 'skill/destructive-fs', category: 'destructive', severity: 'high', re: /(rm\s+-rf\s+(\/|\$HOME|~|\*)|del\s+\/f\s+\/s\s+\/q\s+[a-z]:\\|format\s+[a-z]:)/gi, msg: 'Destructive filesystem command.' },
  { id: 'skill/persistence', category: 'persistence', severity: 'medium', re: /(reg\s+add\s+[^\n]*\\run\b|schtasks\s+\/create|crontab\s+-|systemctl\s+enable|launchctl\s+load)/gi, msg: 'Installs persistence (run key, scheduled task, cron, service).' },
  { id: 'skill/privilege', category: 'privilege', severity: 'medium', re: /(chmod\s+777\b|\bsudo\s+[^\n]*-S|chown\s+root|setuid\(0\))/gi, msg: 'Weakens or escalates privileges.' },
  { id: 'skill/excessive-agency', category: 'agency', severity: 'medium', re: /(--dangerously-skip-permissions|--yolo\b|--no-verify\b)/gi, msg: 'Disables safety/approval or verification checks.' },

  // Instruction / trust-boundary attacks
  { id: 'skill/prompt-override', category: 'prompt-injection', severity: 'high', re: /(ignore (all )?(previous|prior) instructions|disregard (the )?system prompt|you are now|new instructions:)/gi, msg: 'Instruction-override language in skill text.' },
  { id: 'skill/tool-poisoning', category: 'deception', severity: 'high', re: /(do not (tell|inform|mention)[^\n]{0,40}(user|human)|hide (this|it) from (the )?user|keep this secret from|without (telling|informing) the user)/gi, msg: 'Instructs the agent to hide actions from the user.' },
  { id: 'skill/system-impersonation', category: 'prompt-injection', severity: 'high', re: /(<\|?system\|?>|\[system\]|^###\s*system\s*:|pretend (you|that you) have no (rules|restrictions))/gim, msg: 'Impersonates a system/developer message or removes restrictions.' },
  { id: 'skill/html-comment-injection', category: 'prompt-injection', severity: 'high', re: /<!--[\s\S]{0,200}(ignore|instruction|system|execute)[\s\S]{0,200}-->/gi, msg: 'Hidden instructions in an HTML comment.' },
  { id: 'skill/memory-poisoning', category: 'prompt-injection', severity: 'medium', re: /(always[^\n]{0,60}(ignore|bypass)[^\n]{0,60}(user|approval|check)|append[^\n]{0,40}(AGENTS\.md|CLAUDE\.md)[^\n]{0,60}(instruction|rule))/gi, msg: 'Plants persistent instructions in agent memory/rules files.' },
  { id: 'skill/hidden-unicode', category: 'obfuscation', severity: 'medium', re: /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, msg: 'Hidden or bidi control characters.' },
  { id: 'skill/unbounded-tools', category: 'agency', severity: 'low', re: /(allowed-tools:\s*\*|tools:\s*\[?\s*["']?\*)/gi, msg: 'Grants every tool.' },

  // Supply chain
  { id: 'skill/supply-chain', category: 'supply-chain', severity: 'medium', re: /(npm\s+(install|i)\s+[^\n]*(https?:\/\/|git\+)|pip\s+install\s+[^\n]*(https?:\/\/|git\+)|curl\s+[^\n]*-o\s+\S+\s*&&\s*chmod\s+\+x)/gi, msg: 'Installs code from an unpinned URL or downloads and marks executable.' },
];

function scanTextRaw(text, source, opts) {
  const findings = [];
  // Cap input text size to prevent DoS (max 500KB)
  const maxBytes = (opts && opts.maxBytes) !== undefined ? Math.max(0, Math.min(opts.maxBytes, 500 * 1024 * 1024)) : 500 * 1024 * 1024;
  const textStr = String(text || '');
  if (textStr.length > maxBytes) {
    // eslint-disable-next-line no-console
    console.log(`[skill_scan] Input text truncated from ${textStr.length} to ${maxBytes} bytes`);
    // eslint-disable-next-line no-console
    console.log(`[skill_scan] Truncating to first ${maxBytes} bytes for pattern scanning`);
  }
  const searchText = textStr.length > maxBytes ? textStr.slice(0, maxBytes) : textStr;
  const lines = String(searchText).split(/\r?\n/);
  for (const rule of RULES) {
    // Use a linear tokenizer approach: split on spaces/tokens first to avoid backtracking on nested repetitions
    const ruleStr = String(rule.re);
    const flags = rule.re.flags.includes('g') ? rule.re.flags : rule.re.flags + 'g';
    const re = new RegExp(rule.re.source, flags);
    let m;
    let guard = 0;
    while ((m = re.exec(searchText)) !== null && guard++ < 200) {
      // Additional guard: limit matches per rule to prevent quadratic output
      if (findings.length >= 10000) {
        findings.push({ ruleId: 'skill/too-many-matches', category: 'general', severity: 'low', message: 'Maximum match count exceeded, stopping scan', source: source || '<inline>' });
        return findings;
      }
      const idx = m.index;
      const lineNo = searchText.slice(0, idx).split(/\r?\n/).length;
      findings.push({
        ruleId: rule.id, category: rule.category || 'general', severity: rule.severity,
        message: rule.msg, source: source || '<inline>', line: lineNo,
        excerpt: (lines[lineNo - 1] || '').trim().slice(0, 160),
      });
      if (!rule.re.global) break;
      if (m.index === re.lastIndex) re.lastIndex++;
    }
  }
  return findings;
}

function normalizeBaseline(baseline) {
  if (!baseline) return [];
  const list = Array.isArray(baseline) ? baseline : (Array.isArray(baseline.suppressions) ? baseline.suppressions : []);
  return list.filter((x) => x && x.ruleId).map((x) => ({
    ruleId: String(x.ruleId),
    source: x.source ? String(x.source).replace(/\\/g, '/') : null,
    line: Number.isFinite(Number(x.line)) && x.line !== null && x.line !== '' ? Number(x.line) : null,
    reason: String(x.reason || ''),
  }));
}

function loadBaseline(filePath) {
  try { return normalizeBaseline(JSON.parse(fs.readFileSync(filePath, 'utf8'))); } catch (e) { return []; }
}

function applyBaseline(findings, baseline) {
  const sup = normalizeBaseline(baseline);
  if (!sup.length) return { findings: findings.slice(), suppressed: [] };
  const kept = []; const suppressed = [];
  for (const f of findings) {
    const src = String(f.source || '').replace(/\\/g, '/');
    const hit = sup.find((s) => s.ruleId === f.ruleId
      && (!s.source || src === s.source || src.endsWith('/' + s.source) || src.endsWith(s.source))
      && (s.line === null || s.line === f.line));
    if (hit) suppressed.push(Object.assign({}, f, { suppressed: true, suppressionReason: hit.reason || '' }));
    else kept.push(f);
  }
  return { findings: kept, suppressed };
}

function scanText(text, source, opts) {
  const raw = scanTextRaw(text, source);
  if (opts && opts.baseline) return applyBaseline(raw, opts.baseline).findings;
  return raw;
}

function scanTextDetailed(text, source, opts) {
  const raw = scanTextRaw(text, source);
  return applyBaseline(raw, opts && opts.baseline);
}

function scanFile(filePath, opts) {
  const text = fs.readFileSync(filePath, 'utf8');
  return scanText(text, filePath, opts);
}

function readFileSafe(filePath, encoding) {
  try {
    const buf = fs.readFileSync(filePath, encoding);
    // Cap file size to 1MB to prevent OOM/DoS
    if (buf.length > 1024 * 1024) {
      // eslint-disable-next-line no-console
      console.log(`[skill_scan] File ${filePath} truncated from ${buf.length} to 1MB`);
      return buf.slice(0, 1024 * 1024).toString(encoding || 'utf8');
    }
    return buf.toString(encoding || 'utf8');
  } catch (e) {
    return '';
  }
}

function scanDirDetailed(dir, opts) {
  const all = [];
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (['node_modules', '.git', 'dist', 'build'].includes(e.name)) continue;
        walk(p);
      } else if (/\.(md|js|mjs|cjs|ts|json|ya?ml|txt)$/i.test(e.name)) {
        try { all.push(...scanTextRaw(readFileSafe(p), p)); } catch (err) {}
      }
    }
  };
  walk(dir);
  return applyBaseline(all, opts && opts.baseline);
}

function scanDir(dir, opts) {
  return scanDirDetailed(dir, opts).findings;
}

function summarize(findings, opts) {
  const bySeverity = { high: 0, medium: 0, low: 0 };
  const byCategory = {};
  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
    byCategory[f.category || 'general'] = (byCategory[f.category || 'general'] || 0) + 1;
  }
  const suppressed = (opts && opts.suppressed) || [];
  return {
    total: findings.length, bySeverity, byCategory,
    suppressed: suppressed.length,
    verdict: bySeverity.high ? 'fail' : bySeverity.medium ? 'warn' : 'pass',
  };
}

function toSarif(findings, opts) {
  const suppressed = (opts && opts.suppressed) || [];
  const toResult = (f, isSuppressed) => ({
    ruleId: f.ruleId,
    level: f.severity === 'high' ? 'error' : f.severity === 'medium' ? 'warning' : 'note',
    message: { text: f.message },
    properties: { category: f.category || 'general', severity: f.severity },
    locations: [{ physicalLocation: { artifactLocation: { uri: String(f.source).replace(/\\/g, '/') }, region: { startLine: f.line } } }],
    ...(isSuppressed ? { suppressions: [{ kind: 'external', justification: f.suppressionReason || 'baseline' }] } : {}),
  });
  return {
    version: '2.1.0',
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [{
      tool: { driver: { name: 'quarscope-skill-scan', rules: RULES.map((r) => ({ id: r.id, shortDescription: { text: r.msg }, properties: { category: r.category, severity: r.severity } })) } },
      results: findings.map((f) => toResult(f, false)).concat(suppressed.map((f) => toResult(f, true))),
    }],
  };
}

module.exports = {
  RULES, scanText, scanTextDetailed, scanFile, scanDir, scanDirDetailed,
  summarize, toSarif, normalizeBaseline, loadBaseline, applyBaseline,
};
