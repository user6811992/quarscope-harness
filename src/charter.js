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
  let charterPath;
  for (const name of ['.quarscope/charter.yaml', 'CHARTER.md']) {
    const p = path.join(root, name);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) { charterPath = p; break; }
  }
  if (!charterPath) return null;
  // Determine the project root based on which file was loaded
  // For .quarscope/charter.yaml: root is two dirs up (project root)
  // For CHARTER.md: root IS the project root
  const isYaml = path.basename(charterPath) === 'charter.yaml'
    && path.basename(path.dirname(charterPath)) === '.quarscope';
  const projectRoot = isYaml ? path.dirname(path.dirname(charterPath)) : path.dirname(charterPath);
  return Object.assign({ path: charterPath, projectRoot }, parse(fs.readFileSync(charterPath, 'utf8')));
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
  s = path.posix.normalize(s);
  return s.replace(/^\.\//, '').replace(/\/+$/, '');
}

function enforce(charter, toolName, args) {
  if (!charter) return { allowed: true };
  if ((charter.forbidden_tools || []).includes(toolName)) return { allowed: false, reason: 'charter forbids tool: ' + toolName };
  const paths = [args && args.path, args && args.file_path, args && args.filePath].filter(Boolean).map(String);
  const charterRoot = charter.path ? path.dirname(path.dirname(charter.path)) : null;
  for (const pat of charter.protected_paths || []) {
    const patN = normalizePath(pat);
    if (!patN) continue;
    const hit = paths.some((p) => {
      const pn = normalizePath(p);
      if (pn === patN || pn.startsWith(patN + '/')) return true;
      if (charterRoot && path.isAbsolute(p)) {
        const rel = normalizePath(path.relative(charterRoot, p));
        return rel === patN || rel.startsWith(patN + '/');
      }
      return false;
    });
    if (hit) return { allowed: false, reason: 'protected path: ' + pat };
  }
  const approval = (charter.require_approval || []).includes(toolName);
  const gates = charter.quality_gates || [];
  return { allowed: true, approval, gates };
}

module.exports = { parse, load, toPolicy, enforce };
