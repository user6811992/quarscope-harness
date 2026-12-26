// src/re_triage_verify.js
// Offline verification for QuarScope RE evidence bundles. This module deliberately
// depends only on Node's standard library so the verifier can run beside a
// sample on an air-gapped machine without the harness.
const fs = require('fs');
const crypto = require('crypto');

const SCHEMA = 'quarscope.re-triage/1';

const REPORT_MARKER = '\n## Evidence integrity';
const REQUIRED = [
  'schema', 'generatedAt', 'engine', 'input', 'format',
  'score', 'verdict', 'findings', 'reportSha256',
];

function digest(algo, value) {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
  return crypto.createHash(algo).update(buf).digest('hex');
}

function sha256(value) {
  return digest('sha256', value);
}

function sameHash(a, b) {
  return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}

// The report hash covers everything before the integrity section. Normalize
// BOM and CRLF so a report opened and saved on Windows still verifies.
function canonicalReportBody(markdown) {
  let text = String(markdown == null ? '' : markdown);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const idx = text.indexOf(REPORT_MARKER);
  return idx === -1 ? text : text.slice(0, idx);
}

function isFile(p) {
  try { return Boolean(p) && fs.statSync(p).isFile(); } catch (e) { return false; }
}

// Streamed multi-hash: stored samples can be hundreds of MB, so verification
// must not load the whole file (it runs on the web/analyst event loop).
function digestFile(filePath) {
  const hashes = { md5: crypto.createHash('md5'), sha1: crypto.createHash('sha1'), sha256: crypto.createHash('sha256') };
  const fd = fs.openSync(filePath, 'r');
  try {
    const chunk = Buffer.allocUnsafe(1024 * 1024);
    let pos = 0;
    let n;
    while ((n = fs.readSync(fd, chunk, 0, chunk.length, pos)) > 0) {
      for (const h of Object.values(hashes)) h.update(chunk.subarray(0, n));
      pos += n;
    }
  } finally { fs.closeSync(fd); }
  return { md5: hashes.md5.digest('hex'), sha1: hashes.sha1.digest('hex'), sha256: hashes.sha256.digest('hex') };
}

function verifyEvidence(evidencePath, opts = {}) {
  const checks = [];
  const warnings = [];
  const add = (name, ok, detail, extra) => {
    checks.push(Object.assign({ name, ok, detail }, extra || {}));
  };

  let evidence;
  try {
    evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
  } catch (e) {
    add('read-evidence', false, String((e && e.message) || e));
    return { ok: false, evidencePath, reportPath: null, inputPath: null, checks, warnings };
  }

  const schemaOk = evidence.schema === SCHEMA;
  add('schema', schemaOk, schemaOk
    ? evidence.schema
    : 'expected ' + SCHEMA + ', got ' + String(evidence.schema || 'missing'));

  const missing = REQUIRED.filter((key) => !(key in evidence));
  add('required-fields', missing.length === 0, missing.length
    ? 'missing: ' + missing.join(', ')
    : 'all required fields present');

  let reportPath = opts.report || evidence.markdownPath || null;
  if (!isFile(reportPath)) {
    const sibling = String(evidencePath).replace(/\.json$/i, '.md');
    reportPath = isFile(sibling) ? sibling : (reportPath || null);
  }

  let reportText = null;
  if (isFile(reportPath)) {
    try {
      reportText = fs.readFileSync(reportPath, 'utf8');
      add('read-report', true, reportPath);
    } catch (e) {
      add('read-report', false, String((e && e.message) || e));
    }
  } else {
    add('read-report', false, 'report not found; pass --report <file>');
  }

  if (reportText !== null) {
    const actual = sha256(canonicalReportBody(reportText));
    const expected = evidence.reportSha256;
    add('report-hash', sameHash(actual, expected),
      expected ? 'expected ' + expected + ', actual ' + actual : 'evidence has no reportSha256',
      { expected: expected || null, actual });

    const declared = reportText.match(/Report body SHA-256:\s*`?([a-f0-9]{64})`?/i);
    if (!declared) {
      add('report-declared-hash', false, 'report integrity hash line not found');
    } else {
      add('report-declared-hash', sameHash(declared[1], expected),
        'report declares ' + declared[1] + ', evidence says ' + String(expected || 'missing'),
        { expected: expected || null, actual: declared[1] });
    }
  }

  const inputPath = opts.input || (evidence.input && evidence.input.path) || null;
  if (isFile(inputPath)) {
    try {
      const actual = digestFile(inputPath);
      const expected = (evidence.input && evidence.input.hashes) || {};
      const mismatches = Object.keys(actual).filter((algo) => expected[algo] && !sameHash(actual[algo], expected[algo]));
      add('input-hashes', mismatches.length === 0,
        mismatches.length ? 'mismatch: ' + mismatches.join(', ') : 'MD5, SHA-1, SHA-256 match',
        { expected, actual });
    } catch (e) {
      add('input-hashes', false, String((e && e.message) || e));
    }
  } else {
    add('input-hashes', true, 'input not available; skipped', { skipped: true });
    warnings.push('Input file not found; only the report and evidence were verified.');
  }

  if (evidence.scoreBreakdown === undefined) {
    add('score', true, 'scoreBreakdown missing; score not recomputed', { skipped: true });
    warnings.push('scoreBreakdown missing; regenerate the bundle or verify the score manually.');
  } else if (!Array.isArray(evidence.scoreBreakdown)) {
    add('score', false, 'scoreBreakdown is not an array');
  } else {
    let raw = 0;
    let invalid = false;
    for (const item of evidence.scoreBreakdown) {
      const weight = Number(item && item.weight);
      if (!Number.isFinite(weight) || weight < 0) { invalid = true; break; }
      if (!item || item.matched === false) continue;
      raw += weight;
    }
    if (invalid) {
      add('score', false, 'scoreBreakdown contains an invalid weight');
    } else {
      const expected = Math.min(100, raw);
      const scoreOk = Number(evidence.score) === expected;
      const rawOk = evidence.scoreRaw == null || Number(evidence.scoreRaw) === raw;
      add('score', scoreOk && rawOk,
        'score ' + evidence.score + ', recomputed ' + expected + ' (raw ' + raw + ')' +
        (rawOk ? '' : ', declared scoreRaw ' + evidence.scoreRaw),
        { expected, actual: evidence.score, raw });
    }
  }

  return {
    ok: checks.every((check) => check.ok !== false),
    evidencePath,
    reportPath: reportPath || null,
    inputPath: isFile(inputPath) ? inputPath : null,
    checks,
    warnings,
  };
}

module.exports = {
  REPORT_MARKER, SCHEMA, canonicalReportBody, sha256, sameHash, verifyEvidence,
};
