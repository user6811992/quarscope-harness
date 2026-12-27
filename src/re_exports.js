// src/re_exports.js
// Additional offline report exports for QuarScope RE cases:
// MITRE ATT&CK indicator mapping, STIX 2.1, IOC feed (JSON/CSV), draft YARA/Sigma
// rules, and a self-contained HTML report. No network, no external tools.
const crypto = require('crypto');
const { NAME: PRODUCT_NAME, VERSION: PRODUCT_VERSION } = require('./re_product');

// Static-indicator mapping only; these are hypotheses for analyst follow-up,
// not attribution or proof of capability.
const ATTACK_MAP = {
  'STR-PERSIST': [
    { id: 'T1053.005', name: 'Scheduled Task', tactic: 'Execution / Persistence' },
    { id: 'T1547.001', name: 'Registry Run Keys / Startup Folder', tactic: 'Persistence' },
  ],
  'STR-INJECT': [{ id: 'T1055', name: 'Process Injection', tactic: 'Defense Evasion / Privilege Escalation' }],
  'STR-EXEC': [{ id: 'T1059', name: 'Command and Scripting Interpreter', tactic: 'Execution' }],
  'STR-ANTI': [
    { id: 'T1622', name: 'Debugger Evasion', tactic: 'Defense Evasion' },
    { id: 'T1497', name: 'Virtualization/Sandbox Evasion', tactic: 'Defense Evasion / Discovery' },
  ],
  'IOC-URL': [
    { id: 'T1071.001', name: 'Application Layer Protocol: Web Protocols', tactic: 'Command and Control' },
    { id: 'T1105', name: 'Ingress Tool Transfer', tactic: 'Command and Control' },
  ],
  'IOC-IP': [{ id: 'T1071', name: 'Application Layer Protocol', tactic: 'Command and Control' }],
  'PE-RWX': [
    { id: 'T1055', name: 'Process Injection', tactic: 'Defense Evasion / Privilege Escalation' },
    { id: 'T1027', name: 'Obfuscated Files or Information', tactic: 'Defense Evasion' },
  ],
  'PE-PACKER': [{ id: 'T1027.002', name: 'Software Packing', tactic: 'Defense Evasion' }],
  'PE-ENTROPY': [{ id: 'T1027', name: 'Obfuscated Files or Information', tactic: 'Defense Evasion' }],
  'ELF-ENTROPY': [{ id: 'T1027', name: 'Obfuscated Files or Information', tactic: 'Defense Evasion' }],
  'PE-IMPORTS': [{ id: 'T1055', name: 'Process Injection', tactic: 'Defense Evasion / Privilege Escalation' }],
  'SCRIPT-ENCODED': [
    { id: 'T1027', name: 'Obfuscated Files or Information', tactic: 'Defense Evasion' },
    { id: 'T1059', name: 'Command and Scripting Interpreter', tactic: 'Execution' },
  ],
  'SCRIPT-DOWNLOAD': [
    { id: 'T1105', name: 'Ingress Tool Transfer', tactic: 'Command and Control' },
    { id: 'T1071.001', name: 'Application Layer Protocol: Web Protocols', tactic: 'Command and Control' },
  ],
  'SCRIPT-EXEC': [{ id: 'T1059', name: 'Command and Scripting Interpreter', tactic: 'Execution' }],
  'SCRIPT-PERSIST': [
    { id: 'T1053.005', name: 'Scheduled Task', tactic: 'Execution / Persistence' },
    { id: 'T1547.001', name: 'Registry Run Keys / Startup Folder', tactic: 'Persistence' },
  ],
  'SCRIPT-DEFENDER': [{ id: 'T1562.001', name: 'Impair Defenses: Disable or Modify Tools', tactic: 'Defense Evasion' }],
  'SCRIPT-OBFUSCATION': [
    { id: 'T1027', name: 'Obfuscated Files or Information', tactic: 'Defense Evasion' },
    { id: 'T1140', name: 'Deobfuscate/Decode Files or Information', tactic: 'Defense Evasion' },
  ],
  'ARCHIVE-EXECUTABLE': [{ id: 'T1204', name: 'User Execution', tactic: 'Execution' }],
  'OOXML-MACRO': [
    { id: 'T1204.002', name: 'User Execution: Malicious File', tactic: 'Execution' },
    { id: 'T1059.005', name: 'Command and Scripting Interpreter: Visual Basic', tactic: 'Execution' },
  ],
  'OOXML-EXTERNAL': [
    { id: 'T1221', name: 'Template Injection', tactic: 'Defense Evasion' },
    { id: 'T1204.002', name: 'User Execution: Malicious File', tactic: 'Execution' },
  ],
  'OOXML-EMBEDDED': [{ id: 'T1204.002', name: 'User Execution: Malicious File', tactic: 'Execution' }],
  'OOXML-SUSPICIOUS-NAME': [{ id: 'T1204.002', name: 'User Execution: Malicious File', tactic: 'Execution' }],
  'OLE-MACRO': [
    { id: 'T1204.002', name: 'User Execution: Malicious File', tactic: 'Execution' },
    { id: 'T1059.005', name: 'Command and Scripting Interpreter: Visual Basic', tactic: 'Execution' },
  ],
  'OLE-EMBEDDED': [{ id: 'T1204.002', name: 'User Execution: Malicious File', tactic: 'Execution' }],
};

function buildAttackMap(report) {
  const techniques = new Map();
  const add = (t, evidence) => {
    if (!techniques.has(t.id)) techniques.set(t.id, { techniqueId: t.id, name: t.name, tactic: t.tactic, evidence: [] });
    const list = techniques.get(t.id).evidence;
    if (!list.some((e) => e.artifactLabel === evidence.artifactLabel && e.ruleId === evidence.ruleId)) list.push(evidence);
  };
  for (const f of report.findings || []) {
    const mapped = ATTACK_MAP[f.id];
    if (!mapped) continue;
    for (const t of mapped) {
      add(t, { artifactId: f.artifactId || null, artifactLabel: f.label || f.artifactLabel || null, ruleId: f.id, findingTitle: f.title, citation: f.citation || null, evidenceId: f.evidenceId || null });
    }
  }
  // Indicator-only evidence (e.g., domain/URL in an artifact with no finding).
  for (const a of report.artifacts || []) {
    if (a.status !== 'triaged' || !a.indicators) continue;
    const hasNet = (a.indicators.urls && a.indicators.urls.length) || (a.indicators.domains && a.indicators.domains.length) || (a.indicators.ips && a.indicators.ips.length);
    if (!hasNet) continue;
    const rules = [];
    if (a.indicators.urls && a.indicators.urls.length) rules.push('IOC-URL');
    if (a.indicators.ips && a.indicators.ips.length) rules.push('IOC-IP');
    const ids = new Set(rules);
    if (a.indicators.domains && a.indicators.domains.length && !ids.has('IOC-URL')) rules.push('IOC-URL');
    for (const ruleId of rules) {
      for (const t of (ATTACK_MAP[ruleId] || [])) {
        add(t, { artifactId: a.id, artifactLabel: a.label, ruleId, findingTitle: 'Network indicators extracted from static strings', citation: '[' + a.label + ']', evidenceId: a.evidenceId || null });
      }
    }
  }
  return [...techniques.values()].sort((a, b) => a.techniqueId.localeCompare(b.techniqueId));
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function stixId(type) { return type + '--' + crypto.randomUUID(); }
function stixPatternValue(v) { return String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }

function toStix(report) {
  const created = report.generatedAt || new Date().toISOString();
  const identityId = stixId('identity');
  const objects = [{
    type: 'identity', spec_version: '2.1', id: identityId, created, modified: created,
    name: PRODUCT_NAME, identity_class: 'system',
    description: 'Offline static triage engine ' + PRODUCT_NAME + ' ' + PRODUCT_VERSION,
  }];
  const indicatorRefs = [];
  const pushIndicator = (pattern, name, description, labels) => {
    const id = stixId('indicator');
    objects.push({
      type: 'indicator', spec_version: '2.1', id, created, modified: created,
      created_by_ref: identityId, name, description, indicator_types: ['anomalous-activity'],
      pattern, pattern_type: 'stix', valid_from: created, labels: labels || ['static-triage'],
    });
    indicatorRefs.push(id);
  };
  for (const a of report.artifacts || []) {
    if (a.status !== 'triaged' || !a.hashes) continue;
    if (a.hashes.sha256) {
      const pattern = "[file:hashes.'SHA-256' = '" + stixPatternValue(a.hashes.sha256) + "']";
      pushIndicator(pattern, 'QuarScope RE artifact ' + a.label + ': ' + a.name, 'Static triage score ' + a.score + '/100 - ' + a.verdict, ['static-triage', a.label]);
    }
    const ind = a.indicators || {};
    for (const u of (ind.urls || [])) pushIndicator("[url:value = '" + stixPatternValue(u) + "']", 'URL from ' + a.label, 'Embedded URL in ' + a.name + ' [' + a.label + ']', ['static-triage', a.label]);
    for (const d of (ind.domains || [])) pushIndicator("[domain-name:value = '" + stixPatternValue(d) + "']", 'Domain from ' + a.label, 'Embedded domain in ' + a.name + ' [' + a.label + ']', ['static-triage', a.label]);
    for (const ip of (ind.ips || [])) pushIndicator("[ipv4-addr:value = '" + stixPatternValue(ip) + "']", 'IPv4 from ' + a.label, 'Embedded IPv4 in ' + a.name + ' [' + a.label + ']', ['static-triage', a.label]);
  }
  const reportId = stixId('report');
  objects.push({
    type: 'report', spec_version: '2.1', id: reportId, created, modified: created, created_by_ref: identityId,
    name: 'QuarScope RE case report: ' + report.caseName,
    description: report.verdict.label + ' - ' + report.verdict.summary + ' ' + report.disclaimer,
    report_types: ['threat-report'], published: created, object_refs: indicatorRefs,
  });
  return { type: 'bundle', id: stixId('bundle'), spec_version: '2.1', objects };
}

function attackJson(report) {
  return {
    schema: 'quarscope.re-attack-map/1',
    generatedAt: new Date().toISOString(),
    caseId: report.caseId,
    product: { name: PRODUCT_NAME, version: PRODUCT_VERSION },
    disclaimer: 'Static indicator mapping only; not attribution and not proof that a technique executed.',
    techniques: report.attack || buildAttackMap(report),
  };
}

function iocFeed(report, manifest) {
  const items = [];
  const seen = new Set();
  const add = (type, value, artifact) => {
    const v = String(value == null ? '' : value).trim();
    if (!v) return;
    const key = type + '\n' + v.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    items.push({
      type, value: v, artifactId: artifact.id, artifactLabel: artifact.label,
      citation: '[' + artifact.label + ']', source: 'quarscope-re-static-triage',
    });
  };
  for (const a of report.artifacts || []) {
    if (a.status !== 'triaged') continue;
    if (a.hashes) { add('sha256', a.hashes.sha256, a); add('sha1', a.hashes.sha1, a); add('md5', a.hashes.md5, a); }
    const ind = a.indicators || {};
    for (const u of (ind.urls || [])) add('url', u, a);
    for (const d of (ind.domains || [])) add('domain', d, a);
    for (const ip of (ind.ips || [])) add('ipv4', ip, a);
    for (const r of (ind.registry || [])) add('registry', r, a);
    for (const p of (ind.paths || [])) add('path', p, a);
  }
  return {
    schema: 'quarscope.re-ioc-feed/1',
    generatedAt: new Date().toISOString(),
    caseId: report.caseId,
    caseName: manifest.name,
    product: { name: PRODUCT_NAME, version: PRODUCT_VERSION },
    note: 'Static indicators extracted offline; review before blocking or sharing.',
    items,
  };
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function iocCsv(feed) {
  const lines = ['type,value,artifact,citation'];
  for (const it of feed.items) lines.push([it.type, it.value, it.artifactLabel, it.citation].map(csvCell).join(','));
  return lines.join('\r\n') + '\r\n';
}

function yaraEscape(s) {
  return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');
}
function yaraDrafts(report, manifest) {
  const out = [
    '// DRAFT rules generated by ' + PRODUCT_NAME + ' ' + PRODUCT_VERSION + ' for case ' + report.caseId,
    '// Status: unverified draft from static triage. Review before deployment; hashes are exact matches.',
    '// Generated: ' + report.generatedAt,
    '',
  ];
  const safeCase = String(report.caseId).replace(/[^a-zA-Z0-9_]/g, '_');
  for (const a of report.artifacts || []) {
    if (a.status !== 'triaged') continue;
    const ruleName = ('quarscope_draft_' + safeCase + '_' + a.label).toLowerCase();
    const strings = [];
    const suspicious = (a.indicators && a.indicators.suspicious) || [];
    for (const s of suspicious.slice(0, 5)) {
      const text = s && (s.string || s);
      if (text && String(text).length >= 4) strings.push(String(text));
    }
    out.push('rule ' + ruleName + ' {');
    out.push('  meta:');
    out.push('    description = "DRAFT static-triage indicator rule for ' + yaraEscape(a.name) + ' [' + a.label + ']"');
    out.push('    author = "' + PRODUCT_NAME + ' (draft)"');
    out.push('    date = "' + String(report.generatedAt).slice(0, 10) + '"');
    out.push('    sha256 = "' + (a.hashes && a.hashes.sha256 || '') + '"');
    out.push('    severity = "' + String(a.verdict || '').replace(/"/g, "'") + '"');
    out.push('    draft = "true"');
    if (strings.length) {
      out.push('  strings:');
      strings.forEach((s, i) => out.push('    $s' + (i + 1) + ' = "' + yaraEscape(s) + '" ascii wide'));
    }
    out.push('  condition:');
    const hashCond = a.hashes && a.hashes.sha256 ? 'hash.sha256(0, filesize) == "' + a.hashes.sha256 + '"' : null;
    const strCond = strings.length ? 'any of them' : null;
    out.push('    ' + [hashCond, strCond].filter(Boolean).join(' or '));
    out.push('}');
    out.push('');
  }
  if (report.artifacts.filter((a) => a.status === 'triaged').length === 0) out.push('// No triaged artifacts; no rules generated.');
  return out.join('\n');
}

function sigmaDrafts(report, manifest) {
  const values = new Set();
  for (const a of report.artifacts || []) {
    if (a.status !== 'triaged') continue;
    const ind = a.indicators || {};
    for (const u of (ind.urls || [])) values.add(u);
    for (const d of (ind.domains || [])) values.add(d);
    for (const ip of (ind.ips || [])) values.add(ip);
  }
  // FIX: Escape newlines and control characters in case name to prevent YAML injection
  // Escape YAML double-quoted string metacharacters (backslashes and quotes)
  // so Windows paths like C:\samples\a.exe cannot emit invalid YAML escapes.
  const caseNameSafe = String(report.caseName)
    .replace(/[\n\r\t]/g, ' ')
    .replace(/[\x00-\x1f\x80-\xff]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
  const header = [
    'title: "DRAFT - QuarScope RE network indicators for case ' + caseNameSafe + '"',
    'id: ' + crypto.randomUUID(),
    'status: experimental',
    'description: "Unverified draft generated from static triage indicators; map fields to your log source before deployment."',
    'author: "' + PRODUCT_NAME + '"',
    'date: ' + String(report.generatedAt).slice(0, 10).replace(/-/g, '/'),
  ];
  if (!values.size) {
    return header.concat(['logsource:', '  category: proxy', 'detection:', '  selection: []', '  condition: selection', 'falsepositives:', '  - Unknown', 'level: low', '# No network indicators were found; no matching selection is generated.']).join('\n') + '\n';
  }
  const out = header.concat([
    'logsource:', '  category: proxy',
    'detection:', '  selection:', '    c-uri|contains:',
  ]);
  for (const v of [...values].sort()) out.push("      - '" + String(v).replace(/'/g, "''") + "'");
  out.push('  condition: selection', 'falsepositives:', '  - Unknown', 'level: medium', '');
  return out.join('\n');
}

function toHtml(report, manifest) {
  const esc = escapeHtml;
  const lines = [];
  lines.push('<!doctype html>');
  lines.push('<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">');
  lines.push('<title>QuarScope RE report - ' + esc(report.caseName) + '</title>');
  lines.push('<style>body{font:15px/1.5 system-ui,Segoe UI,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#111;background:#fff}h1,h2,h3{line-height:1.25}table{border-collapse:collapse;width:100%;margin:.5rem 0;font-size:.9rem}th,td{border:1px solid #ccc;padding:.3rem .45rem;text-align:left;vertical-align:top}code{background:#f2f4f8;padding:.05rem .25rem;border-radius:3px}.muted{color:#555}.banner{border:1px solid #c98a00;background:#fff7e0;padding:.6rem .8rem;border-radius:6px}li{margin:.25rem 0}</style>');
  lines.push('</head><body>');
  lines.push('<h1>Case report - ' + esc(report.caseName) + '</h1>');
  lines.push('<p class="muted">Case <code>' + esc(report.caseId) + '</code> - generated ' + esc(report.generatedAt) + ' by ' + esc(report.product.name) + ' ' + esc(report.product.version) + ' (offline static triage).</p>');
  lines.push('<p class="banner">' + esc(report.disclaimer) + '</p>');
  lines.push('<h2>Verdict</h2>');
  lines.push('<p><strong>' + esc(report.verdict.label) + '</strong> - ' + esc(report.verdict.summary) + ' Static review score <strong>' + report.verdict.score + '/100</strong>' + (report.verdict.highestArtifact ? ' (highest: ' + esc(report.verdict.highestArtifact) + ')' : '') + '.</p>');
  lines.push('<h2>Artifacts</h2>');
  lines.push('<table><thead><tr><th>Artifact</th><th>Name</th><th>Format</th><th>Score</th><th>Verdict</th><th>SHA-256</th></tr></thead><tbody>');
  for (const a of report.artifacts || []) {
    lines.push('<tr><td>' + esc(a.label) + '</td><td>' + esc(a.name) + '</td><td>' + esc(a.status === 'triaged' ? a.format : a.status) + '</td><td>' + (a.status === 'triaged' ? esc(a.score) + '/100' : '-') + '</td><td>' + esc(a.status === 'triaged' ? a.verdict : a.status) + '</td><td><code>' + esc(a.hashes && a.hashes.sha256 || '') + '</code></td></tr>');
  }
  lines.push('</tbody></table>');
  for (const a of report.artifacts || []) {
    lines.push('<h3>' + esc(a.label) + ' - ' + esc(a.name) + '</h3>');
    if (a.status === 'triaged') {
      lines.push('<p><strong>' + esc(a.verdict) + '</strong> - ' + esc(a.score) + '/100. Evidence: <code>' + esc(a.triage.report) + '</code>, <code>' + esc(a.triage.evidence) + '</code> (body SHA-256 <code>' + esc(a.triage.reportSha256) + '</code>).</p>');
      lines.push('<h4>Findings</h4><ul>');
      if (!a.findings.length) lines.push('<li>No static findings matched the current rule set [' + esc(a.label) + '].</li>');
      for (const f of a.findings) lines.push('<li><strong>' + esc(String(f.severity || 'info').toUpperCase()) + ' ' + esc(f.id) + '</strong> - ' + esc(f.title) + ' - ' + esc(f.evidence) + ' - ' + esc(f.why) + ' [' + esc(a.label) + ']' + (f.evidenceId ? ' <code>' + esc(f.evidenceId) + '</code>' : '') + '</li>');
      lines.push('</ul>');
      const ind = a.indicators || {};
      const items = [];
      for (const [k, label] of [['urls', 'URLs'], ['ips', 'IPv4'], ['domains', 'Domains'], ['registry', 'Registry'], ['paths', 'Paths'], ['suspicious', 'Suspicious strings']]) {
        if (ind[k] && ind[k].length) items.push('<li><strong>' + label + ':</strong> ' + ind[k].slice(0, 20).map((x) => '<code>' + esc(typeof x === 'string' ? x : x.string) + '</code>').join(', ') + ' [' + esc(a.label) + ']</li>');
      }
      if (items.length) lines.push('<h4>Indicators</h4><ul>' + items.join('') + '</ul>');
      if (a.analyses && a.analyses.length) {
        lines.push('<h4>External analyses</h4><ul>');
        for (const an of a.analyses) {
          const preview = an.output == null ? '' : (typeof an.output === 'string' ? an.output : JSON.stringify(an.output));
          lines.push('<li><strong>' + esc(an.analyzer) + '</strong> - ' + (an.ok ? 'ok' : 'failed') + (an.rulesName ? ', rules <code>' + esc(an.rulesName) + '</code>' : '') + ' - ' + esc(an.ranAt || '') + (an.evidenceId ? ' <code>' + esc(an.evidenceId) + '</code>' : '') + ' [' + esc(a.label) + ']' + (an.error ? ' - ' + esc(an.error) : '') + (preview ? ': <code>' + esc(preview.slice(0, 500)) + '</code>' : '') + '</li>');
        }
        lines.push('</ul>');
      }
    } else if (a.status === 'error') {
      lines.push('<p>Error: ' + esc(a.error || 'triage failed') + '</p>');
    } else {
      lines.push('<p>Status: pending static triage.</p>');
    }
  }
  lines.push('<h2>ATT&amp;CK mapping (static indicators)</h2>');
  if (report.attack && report.attack.length) {
    lines.push('<table><thead><tr><th>Technique</th><th>Name</th><th>Tactic</th><th>Evidence</th></tr></thead><tbody>');
    for (const t of report.attack) {
      lines.push('<tr><td>' + esc(t.techniqueId) + '</td><td>' + esc(t.name) + '</td><td>' + esc(t.tactic) + '</td><td>' + esc(t.evidence.map((e) => (e.citation || '') + ' ' + e.ruleId).join('; ')) + '</td></tr>');
    }
    lines.push('</tbody></table><p class="muted">Static indicator mapping only; not attribution and not proof that a technique executed.</p>');
  } else {
    lines.push('<p class="muted">No mapped ATT&amp;CK techniques from the current findings.</p>');
  }
  lines.push('<h2>Artifact relations (heuristic)</h2>');
  if (report.relations && report.relations.length) {
    lines.push('<table><thead><tr><th>Type</th><th>Source</th><th>Target</th><th>Confidence</th><th>Basis</th></tr></thead><tbody>');
    for (const rel of report.relations) lines.push('<tr><td>' + esc(rel.type) + '</td><td>' + esc(rel.source) + '</td><td>' + esc(rel.target) + '</td><td>' + esc(rel.confidence) + '</td><td>' + esc(rel.basis) + '</td></tr>');
    lines.push('</tbody></table><p class="muted">Heuristic links from static indicators; hypotheses for analyst follow-up, not attribution or proof of common origin.</p>');
  } else {
    lines.push('<p class="muted">No heuristic relations between artifacts.</p>');
  }
  lines.push('<h2>Gaps and limitations</h2><ul>');
  for (const g of report.gaps || []) lines.push('<li>' + (g.general ? '' : '<strong>' + esc(g.label) + ' (' + esc(g.name) + '):</strong> ') + esc(g.reason) + '</li>');
  lines.push('</ul>');
  lines.push('<h2>Citations</h2><ul>');
  if (!(report.citations || []).length) lines.push('<li>No artifact citations yet.</li>');
  for (const c of report.citations || []) lines.push('<li>' + esc(c.label) + ' <code>' + esc(c.name) + '</code> - SHA-256 <code>' + esc(c.sha256) + '</code>; evidence <code>' + esc(c.evidence) + '</code>, report <code>' + esc(c.report) + '</code>, body SHA-256 <code>' + esc(c.reportSha256) + '</code>.</li>');
  lines.push('</ul>');
  lines.push('<h2>Evidence ledger</h2>');
  if (report.ledger && report.ledger.length) {
    lines.push('<table><thead><tr><th>ID</th><th>Kind</th><th>Artifact</th><th>Reference</th><th>Details</th></tr></thead><tbody>');
    for (const l of report.ledger) lines.push('<tr><td><code>' + esc(l.id) + '</code></td><td>' + esc(l.kind) + '</td><td>' + esc(l.label || '') + '</td><td><code>' + esc(l.ref || '') + '</code></td><td>' + esc(l.detail || '') + '</td></tr>');
    lines.push('</tbody></table>');
  } else lines.push('<p class="muted">No evidence ledger entries.</p>');
  lines.push('<h2>Next steps (static-triage playbook)</h2><ol>');
  (report.nextSteps || []).forEach((s) => lines.push('<li><strong>' + esc(s.title) + '</strong> - ' + esc(s.detail) + (s.citations && s.citations.length ? ' ' + esc(s.citations.join(' ')) : '') + '</li>'));
  lines.push('</ol>');
  lines.push('<h2>Disclosure - what left this machine</h2>');
  const d = report.disclosure || {};
  lines.push('<ul><li>Network requests: ' + esc(d.network || 'none') + '</li><li>Model prompts: ' + ((d.modelCalls || []).length ? esc(d.modelCalls.join('; ')) : 'none') + '</li><li>Reputation/IOC lookups: ' + ((d.lookups || []).length ? esc(d.lookups.join('; ')) : 'none') + '</li><li>Sample uploads: ' + ((d.sampleUploads || []).length ? esc(d.sampleUploads.join('; ')) : 'none') + '</li><li>External tools: ' + ((d.externalTools || []).length ? esc(d.externalTools.map((x) => x.analyzer + ' (' + (x.artifactLabel || '') + ', local binary)').join('; ')) : 'none') + '</li></ul>');
  lines.push('<p>' + esc(d.note || '') + '</p>');
  lines.push('<h2>Evidence integrity</h2>');
  lines.push('<ul><li>Report body SHA-256: <code>' + esc(report.reportSha256 || '') + '</code></li><li>Engine: ' + esc(report.engine.name) + ' ' + esc(report.engine.productVersion) + ', rules v' + esc(report.engine.rulesVersion) + '</li><li>Schema: <code>' + esc(report.schema) + '</code></li><li>Generated: ' + esc(report.generatedAt) + '</li></ul>');
  lines.push('</body></html>');
  return lines.join('\n') + '\n';
}

module.exports = { ATTACK_MAP, buildAttackMap, toStix, attackJson, iocFeed, iocCsv, yaraDrafts, sigmaDrafts, toHtml, escapeHtml };
