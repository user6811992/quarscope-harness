// src/skill_lint.js
// Trigger/shape lint for bundled and installed skills (Wave 3D).
// Catches skills that can never be matched, duplicate triggers, vague descriptions,
// and structural issues before they ship.
const STOPWORDS = new Set(['the', 'a', 'an', 'and', 'or', 'to', 'for', 'of', 'in', 'on', 'with', 'all', 'any', 'help', 'use', 'when', 'this', 'that', 'it', 'is', 'be', 'do', 'can', 'skill']);
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/;

function normalizeWord(w) { return String(w || '').trim().toLowerCase(); }

function lintEntries(entries) {
  const issues = [];
  const names = new Map();
  for (const s of entries || []) {
    const name = String((s && s.name) || '').trim();
    const id = String((s && (s.id || s.name)) || '').trim();
    const desc = String((s && s.description) || '').trim();
    const body = String((s && s.body) || '').trim();
    const when = Array.isArray(s && s.when) ? s.when.map(normalizeWord).filter(Boolean) : [];
    const add = (severity, code, message) => issues.push({ severity, code, skill: id || name || '<unnamed>', message });
    if (!name && !id) { add('error', 'missing-name', 'skill has no name'); continue; }
    const key = id || name;
    if (names.has(key)) add('error', 'duplicate-id', 'duplicate skill id ' + key + ' (also ' + names.get(key) + ')');
    names.set(key, (names.get(key) || '') + (names.has(key) ? ',' : '') + key);
    if (!NAME_RE.test(key)) add('warning', 'bad-id', 'skill id should be lowercase letters/digits with - . _');
    if (desc.length < 16) add('warning', 'weak-description', 'description is shorter than 16 chars; agents cannot tell when to load it');
    if (desc.length > 1024) add('warning', 'long-description', 'description exceeds 1024 chars; loaders may truncate it');
    if (!body) add('error', 'empty-body', 'skill body is empty');
    if (when.length) {
      const bad = when.filter((w) => w.length < 2 || STOPWORDS.has(w));
      if (bad.length) add('warning', 'vague-trigger', 'trigger word(s) too short or generic: ' + bad.join(', '));
      const uniq = new Set(when);
      if (uniq.size !== when.length) add('warning', 'duplicate-trigger', 'duplicate trigger keywords');
      const hay = (desc + ' ' + name + ' ' + body).toLowerCase();
      const dead = when.filter((w) => w.length >= 2 && !STOPWORDS.has(w) && !hay.includes(w));
      if (dead.length) add('warning', 'unmatched-trigger', 'trigger(s) not mentioned in name/description/body: ' + dead.join(', '));
    } else {
      add('info', 'no-triggers', 'no explicit triggers; matching relies on name/description keywords');
    }
  }
  return issues;
}

function summarize(issues) {
  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.filter((i) => i.severity === 'warning').length;
  const info = issues.filter((i) => i.severity === 'info').length;
  return { total: issues.length, errors, warnings, info, ok: errors === 0, verdict: errors ? 'fail' : warnings ? 'warn' : 'pass' };
}

function lintBundled() {
  const skills = require('./default_skills').bundled();
  return { source: 'default_skills', issues: lintEntries(skills), skills: skills.length };
}

function lintCatalog(projectRoot) {
  const list = require('./skills').catalog(projectRoot);
  return { source: projectRoot || 'project', issues: lintEntries(list), skills: list.length };
}

module.exports = { lintEntries, summarize, lintBundled, lintCatalog, STOPWORDS };
