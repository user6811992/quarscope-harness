// src/skill_hygiene.js
// Pre-port audit and normalisation for third-party SKILL.md files.
// Checks encoding, canonical frontmatter/licensing, pack-coupled bootstrap
// preambles, and unresolved relative references before a skill is ported.
const fs = require('fs');
const path = require('path');
const schema = require('./skill_schema');

const FORMAT_CONTROLS_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;
const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
const BOOTSTRAP_HEADING_RE = /^##\s+ACTION REQUIRED[^\n]*$/im;
const BOOTSTRAP_SECTION_RE = /^##\s+ACTION REQUIRED[^\n]*\r?\n(?:(?!^##\s)[\s\S])*/im;
const PACK_REF_RE = /(\.\.\/field-journal\/|\.\.\/tool-index\.md\b|`?tool-index\.md`?|field-journal\/precedent-)/i;

function parseRefs(text) {
  const refs = new Set();
  const s = String(text || '');
  for (const m of s.matchAll(/\]\((?!https?:|mailto:|#)([^)\s]+)\)/g)) {
    const target = m[1].split('#')[0].trim();
    if (target && !/^[a-z][a-z0-9+.-]*:/i.test(target)) refs.add(target);
  }
  for (const m of s.matchAll(/`(\.\.?\/[^`\s]+)`/g)) refs.add(m[1].trim());
  return [...refs];
}

function missingRefs(text, dir) {
  if (!dir) return [];
  const missing = [];
  for (const ref of parseRefs(text)) {
    if (/[<>*]/.test(ref)) continue;
    const target = path.resolve(dir, ref);
    if (!fs.existsSync(target)) missing.push(ref);
  }
  return [...new Set(missing)];
}

function inspectText(text, opts) {
  opts = opts || {};
  const issues = [];
  const warnings = [];
  const add = (list, code, message, extra) => list.push(Object.assign({ code, message }, extra || {}));
  const raw = String(text == null ? '' : text);
  if (raw.includes('\uFFFD')) add(issues, 'encoding-damage', 'text contains U+FFFD replacement characters');
  if (CONTROL_CHARS_RE.test(raw)) add(issues, 'control-chars', 'text contains ASCII control characters');
  if (raw.charCodeAt(0) === 0xFEFF) add(warnings, 'bom', 'UTF-8 BOM present (clean removes it)');
  FORMAT_CONTROLS_RE.lastIndex = 0;
  if (FORMAT_CONTROLS_RE.test(raw)) add(issues, 'format-controls', 'zero-width/bidi formatting characters present');
  FORMAT_CONTROLS_RE.lastIndex = 0;

  const base = schema.validateText(raw, opts);
  for (const e of base.errors) add(issues, 'schema', e.field + ': ' + e.message, { field: e.field });
  for (const w of base.warnings) add(warnings, 'schema-warning', w.field + ': ' + w.message, { field: w.field });
  const fm = base.frontmatter || {};
  if (!fm.license && !opts.packLicense) {
    add(issues, 'license-missing', 'no inline license and no packLicense attribution supplied');
  }

  const cjkCount = (raw.match(CJK_RE) || []).length;
  const cjkRatio = raw.length ? cjkCount / raw.length : 0;
  if (cjkRatio > 0.02 && !opts.allowNonEnglish) {
    add(issues, 'non-english', 'contains CJK text (' + Math.round(cjkRatio * 100) + '%); translate or pass allowNonEnglish');
  }
  if (BOOTSTRAP_HEADING_RE.test(raw)) add(issues, 'bootstrap-preamble', 'contains a pack-coupled "## ACTION REQUIRED" bootstrap section');
  else if (PACK_REF_RE.test(raw)) add(warnings, 'pack-reference', 'mentions pack-level field-journal/tool-index references');

  const missing = missingRefs(raw, opts.dir);
  if (missing.length) {
    add(warnings, 'missing-relative-refs', 'unresolved relative reference(s): ' + missing.join(', '), { refs: missing });
  }
  return {
    ok: issues.length === 0,
    issues, warnings,
    frontmatter: fm, body: base.body,
    cjkRatio: Math.round(cjkRatio * 1000) / 1000,
    missingRefs: missing,
  };
}

function inspectBuffer(buf, opts) {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf == null ? '' : buf));
  const text = bytes.toString('utf8');
  const utf8Ok = Buffer.from(text, 'utf8').equals(bytes);
  const res = inspectText(text, opts);
  if (!utf8Ok) res.issues.unshift({ code: 'invalid-utf8', message: 'file is not valid UTF-8' });
  res.ok = res.issues.length === 0;
  return res;
}

function inspectFile(filePath, opts) {
  const o = Object.assign({}, opts || {});
  if (!o.dir) o.dir = path.dirname(filePath);
  const buf = fs.readFileSync(filePath);
  return Object.assign({ file: filePath }, inspectBuffer(buf, o));
}

function stripBootstrap(text) {
  const s = String(text || '');
  const m = BOOTSTRAP_SECTION_RE.exec(s);
  if (!m) return s;
  if (!/ACTION REQUIRED|field-journal|tool-index|bootstrap/i.test(m[0])) return s;
  const joined = s.slice(0, m.index) + s.slice(m.index + m[0].length);
  return joined.replace(/\n{3,}/g, '\n\n').trimStart();
}

function cleanSkillText(text, opts) {
  opts = opts || {};
  let s = String(text == null ? '' : text);
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
  s = s.replace(/\r\n?/g, '\n').replace(FORMAT_CONTROLS_RE, '');
  if (opts.stripBootstrap !== false) s = stripBootstrap(s);
  if (opts.stripMissingRefs && opts.dir) {
    for (const ref of missingRefs(s, opts.dir)) {
      const escaped = ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      s = s.replace(new RegExp('\\[([^\\]]+)\\]\\(\\s*' + escaped + '(?:#[^)]*)?\\s*\\)', 'g'), '$1');
      s = s.replace(new RegExp('`' + escaped + '`', 'g'), ref);
    }
  }
  return s.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function findSkillFiles(root, opts) {
  opts = opts || {};
  const skip = new Set(opts.skipDirs || ['node_modules', '.git', 'dist', 'build', 'tests', 'test', 'fixtures', '__tests__']);
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 6) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!skip.has(e.name)) walk(path.join(dir, e.name), depth + 1); }
      else if (e.isFile() && /^skill\.md$/i.test(e.name)) out.push(path.join(dir, e.name));
    }
  };
  walk(root, 0);
  return out.sort();
}

function auditDir(dir, opts) {
  const files = findSkillFiles(dir, opts);
  const results = files.map((f) => inspectFile(f, opts));
  const issuesByCode = {};
  const warningsByCode = {};
  for (const r of results) {
    for (const i of r.issues) issuesByCode[i.code] = (issuesByCode[i.code] || 0) + 1;
    for (const w of r.warnings) warningsByCode[w.code] = (warningsByCode[w.code] || 0) + 1;
  }
  const failed = results.filter((r) => !r.ok);
  const summary = {
    dir,
    skills: results.length,
    ok: results.length - failed.length,
    failed: failed.length,
    withWarnings: results.filter((r) => r.warnings.length).length,
    issuesByCode,
    warningsByCode,
  };
  return { ok: failed.length === 0, summary, results };
}

module.exports = {
  FORMAT_CONTROLS_RE, PACK_REF_RE, parseRefs, missingRefs,
  inspectText, inspectBuffer, inspectFile, cleanSkillText, stripBootstrap,
  findSkillFiles, auditDir,
};
