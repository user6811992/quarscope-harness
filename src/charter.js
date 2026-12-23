// src/charter.js
// Governance charter: machine-readable project rules governing HOW agents work.
const fs = require('fs');
const path = require('path');

function parse(text) {
  const charter = { protected_paths: [], require_approval: [], forbidden_tools: [], quality_gates: [] };
  let section = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.endsWith(':') && !line.startsWith('-')) {
      section = line.slice(0, -1).trim();
      continue;
    }
    if (line.startsWith('- ') && section && charter[section]) charter[section].push(line.slice(2).trim().replace(/^["']|["']$/g, ''));
  }
  return charter;
}

function load(root) {
  root = path.resolve(root || process.cwd());
  for (const name of ['.quarscope/charter.yaml', 'CHARTER.md']) {
    const p = path.join(root, name);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return Object.assign({ path: p }, parse(fs.readFileSync(p, 'utf8')));
  }
  return null;
}

function toPolicy(charter) {
  if (!charter) return { rules: [], defaults: { action: 'allow' } };
  const rules = [];
  for (const t of charter.forbidden_tools || []) rules.push({ name: 'charter_forbid_' + t, condition: { field: 'tool_name', operator: 'equals', value: t }, action: 'deny', priority: 100 });
  return { rules, defaults: { action: 'allow' } };
}

function normalizePath(p) {
  let s = String(p == null ? '' : p).trim().replace(/\\/g, '/');
  if (!s) return '';
  s = path.posix.normalize(s).replace(/^\.\//, '').replace(/\/+$/, '');
  return process.platform === 'win32' ? s.toLowerCase() : s;
}

function enforce(charter, toolName, args) {
  if (!charter) return { allowed: true };
  if ((charter.forbidden_tools || []).includes(toolName)) return { allowed: false, reason: 'charter forbids tool: ' + toolName };
  const paths = [args && args.path, args && args.file_path, args && args.filePath].filter(Boolean).map(String);
  const commandText = args && typeof args.command === 'string' ? args.command : '';
  const charterRoot = charter.path ? path.dirname(path.dirname(charter.path)) : null;
  const security = require('./core/security');
  // Compare the raw path, its path relative to the charter root, and the real
  // path (so junctions/symlinks and ./ or .. spellings cannot dodge a rule).
  const variants = [];
  for (const p of paths) {
    variants.push(normalizePath(p));
    if (charterRoot) {
      const abs = path.isAbsolute(p) ? p : path.resolve(charterRoot, p);
      variants.push(normalizePath(path.relative(charterRoot, abs)));
      try { variants.push(normalizePath(path.relative(charterRoot, security.realpathLoose(abs)))); } catch (e) {}
    }
  }
  const cmdNorm = normalizePath(commandText);
  for (const pat of charter.protected_paths || []) {
    const patN = normalizePath(pat);
    if (!patN) continue;
    if (variants.some((v) => v === patN || v.startsWith(patN + '/'))) return { allowed: false, reason: 'protected path: ' + pat };
    // Command tools (run_command/run_python) can reach a protected path by name.
    if (cmdNorm && cmdNorm.includes(patN)) return { allowed: false, reason: 'protected path in command: ' + pat };
  }
  const approval = (charter.require_approval || []).includes(toolName);
  const gates = charter.quality_gates || [];
  return { allowed: true, approval, gates };
}

module.exports = { parse, load, toPolicy, enforce };
