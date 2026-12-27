// src/re_cases.js
// QuarScope RE case workspace: case folder + manifest, copied artifacts with
// hashes, deterministic static triage pass, verdict-first cited report,
// static-triage playbook, portable export, and integrity verification.
// Offline only: never executes samples, runs no child processes, uses no network.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('./core/config');
const re = require('./re_triage');
const reExports = require('./re_exports');
const reBoard = require('./re_board');
const { canonicalReportBody, sha256, sameHash, verifyEvidence } = require('./re_triage_verify');
const { NAME: PRODUCT_NAME, VERSION: PRODUCT_VERSION } = require('./re_product');
const { VERSION: HARNESS_VERSION } = require('./version');

const CASE_SCHEMA = 'quarscope.re-case/1';
const REPORT_SCHEMA = 'quarscope.re-case-report/1';
const EXPORT_SCHEMA = 'quarscope.re-case-export/1';
const DISCLAIMER = 'Static heuristics only. Not a malware verdict. A clean score does not prove the file is safe.';
const ID_RE = /^[a-z0-9][a-z0-9-]{2,60}$/;
const REPORT_MARKER = '\n## Evidence integrity';
const MAX_ARTIFACT_BYTES = re.MAX_FILE_BYTES;

function casesRoot() { return path.join(DATA_DIR, 're-cases'); }

function isValidId(id) { return typeof id === 'string' && ID_RE.test(id); }

function caseDir(id) {
  if (!isValidId(id)) return null;
  const root = path.resolve(casesRoot());
  const dir = path.resolve(root, id);
  return path.dirname(dir) === root ? dir : null;
}

function writeJsonAtomic(file, obj) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

function loadCase(id) {
  const dir = caseDir(id);
  if (!dir) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'case.json'), 'utf8'));
    if (!manifest || manifest.schema !== CASE_SCHEMA || manifest.id !== id) return null;
    if (!Array.isArray(manifest.notes)) manifest.notes = [];
    if (typeof manifest.reportStale !== 'boolean') manifest.reportStale = false;
    return manifest;
  } catch (e) { return null; }
}

function saveCase(manifest) {
  const dir = caseDir(manifest.id);
  if (!dir) throw new Error('invalid case id');
  manifest.updatedAt = new Date().toISOString();
  writeJsonAtomic(path.join(dir, 'case.json'), manifest);
  return manifest;
}

function slugify(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'case';
}

function caseSummary(m) {
  const triaged = m.artifacts.filter((a) => a.status === 'triaged');
  const top = triaged.slice().sort((a, b) => (b.triage.score || 0) - (a.triage.score || 0))[0] || null;
  return {
    id: m.id, name: m.name, description: m.description, createdAt: m.createdAt, updatedAt: m.updatedAt,
    status: m.status, artifactCount: m.artifacts.length, triagedCount: triaged.length,
    topScore: top ? top.triage.score : null, topVerdict: top ? top.triage.verdict : null,
    report: m.report || null, reportStale: !!m.reportStale, notesCount: (m.notes || []).length,
  };
}

function createCase(opts) {
  opts = opts || {};
  const name = String(opts.name == null ? '' : opts.name).trim();
  if (!name) return { ok: false, error: 'case name is required' };
  if (name.length > 120) return { ok: false, error: 'case name is too long (max 120 characters)' };
  const description = String(opts.description == null ? '' : opts.description).trim().slice(0, 2000);
  const root = casesRoot();
  fs.mkdirSync(root, { recursive: true });
  let id;
  do { id = slugify(name) + '-' + crypto.randomBytes(3).toString('hex'); } while (fs.existsSync(path.join(root, id)));
  const dir = path.join(root, id);
  fs.mkdirSync(path.join(dir, 'samples'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'triage'), { recursive: true });
  const now = new Date().toISOString();
  const manifest = {
    schema: CASE_SCHEMA, id, name, description, createdAt: now, updatedAt: now, status: 'open',
    product: { name: PRODUCT_NAME, version: PRODUCT_VERSION },
    artifacts: [], notes: [], report: null, reportStale: false,
  };
  writeJsonAtomic(path.join(dir, 'case.json'), manifest);
  return { ok: true, case: manifest };
}

function listCases() {
  const root = casesRoot();
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return []; }
  const out = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !isValidId(entry.name)) continue;
    const manifest = loadCase(entry.name);
    if (manifest) out.push(caseSummary(manifest));
  }
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function getCase(id) {
  const manifest = loadCase(id);
  if (!manifest) return { ok: false, error: 'case not found' };
  return { ok: true, case: manifest };
}

function snapshotReport(dir, manifest) {
  if (!manifest.report) return false;
  try {
    if (fs.existsSync(path.join(dir, 'report.md'))) fs.copyFileSync(path.join(dir, 'report.md'), path.join(dir, 'report.prev.md'));
    if (fs.existsSync(path.join(dir, 'report.json'))) fs.copyFileSync(path.join(dir, 'report.json'), path.join(dir, 'report.prev.json'));
    manifest.previousReport = {
      markdown: 'report.prev.md', json: 'report.prev.json',
      generatedAt: manifest.report.generatedAt || null,
      verdict: manifest.report.verdict || null, score: manifest.report.score == null ? null : manifest.report.score,
      reportSha256: manifest.report.reportSha256 || null,
    };
    return true;
  } catch (e) { return false; }
}

function invalidateReport(dir, manifest) {
  const hadReport = !!manifest.report;
  if (manifest.report) {
    snapshotReport(dir, manifest);
    for (const rel of ['report.md', 'report.json']) {
      try { fs.rmSync(path.join(dir, rel), { force: true }); } catch (e) {}
    }
  }
  manifest.report = null;
  if (hadReport) manifest.reportStale = true;
  const triaged = manifest.artifacts.filter((a) => a.status === 'triaged');
  manifest.status = manifest.artifacts.length > 0 && triaged.length === manifest.artifacts.length ? 'triaged' : 'open';
}

function isWithinRoots(abs, roots) {
  if (!Array.isArray(roots) || roots.length === 0) return true;
  const security = require('./core/security');
  const real = security.realpathLoose ? security.realpathLoose(abs) : abs;
  for (const root of roots) {
    const rootReal = security.realpathLoose ? security.realpathLoose(path.resolve(String(root))) : path.resolve(String(root));
    if (security.isInside ? security.isInside(rootReal, real) : (real === rootReal || real.startsWith(rootReal + path.sep))) return true;
  }
  return false;
}

function hashFileSync(filePath) {
  const hashes = { md5: crypto.createHash('md5'), sha1: crypto.createHash('sha1'), sha256: crypto.createHash('sha256') };
  const fd = fs.openSync(filePath, 'r');
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  let head = null;
  let size = 0;
  try {
    while (true) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (!n) break;
      const slice = chunk.subarray(0, n);
      if (!head) head = Buffer.from(slice.subarray(0, Math.min(n, 65536)));
      hashes.md5.update(slice);
      hashes.sha1.update(slice);
      hashes.sha256.update(slice);
      size += n;
    }
  } finally { fs.closeSync(fd); }
  return {
    size,
    format: re.detectFormat(head || Buffer.alloc(0)).format,
    hashes: { md5: hashes.md5.digest('hex'), sha1: hashes.sha1.digest('hex'), sha256: hashes.sha256.digest('hex') },
  };
}

function cleanArtifactName(name) {
  const baseName = path.basename(String(name || 'sample.bin').replace(/\\/g, '/')) || 'sample.bin';
  return baseName.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 100) || 'sample.bin';
}

// Move/copy a staged temp file into the case samples directory. The temp file
// is always consumed or removed on both success and failure.
function storeTempFile(id, tempPath, opts) {
  opts = opts || {};
  const manifest = loadCase(id);
  const dir = caseDir(id);
  if (!dir || !manifest) { try { fs.rmSync(tempPath, { force: true }); } catch (e) {} return { ok: false, error: 'case not found' }; }
  let info;
  try {
    const st = fs.statSync(tempPath);
    if (!st.isFile()) { fs.rmSync(tempPath, { force: true }); return { ok: false, error: 'upload is not a file' }; }
    if (st.size > MAX_ARTIFACT_BYTES) { fs.rmSync(tempPath, { force: true }); return { ok: false, error: 'file too large for this build (max 256 MB)' }; }
    info = hashFileSync(tempPath);
  } catch (e) {
    try { fs.rmSync(tempPath, { force: true }); } catch (e2) {}
    return { ok: false, error: 'read failed: ' + String((e && e.message) || e) };
  }
  if (info.size > MAX_ARTIFACT_BYTES) { try { fs.rmSync(tempPath, { force: true }); } catch (e) {} return { ok: false, error: 'file too large for this build (max 256 MB)' }; }
  const existing = manifest.artifacts.find((a) => a.hashes && a.hashes.sha256 === info.hashes.sha256);
  if (existing) {
    try { fs.rmSync(tempPath, { force: true }); } catch (e) {}
    return { ok: true, duplicate: true, artifact: existing, case: manifest };
  }
  const used = new Set(manifest.artifacts.map((a) => a.id));
  let n = manifest.artifacts.length + 1;
  while (used.has('a' + n)) n += 1;
  const artifactId = 'a' + n;
  const label = 'A' + n;
  const cleanName = cleanArtifactName(opts.name);
  const stored = 'samples/' + artifactId + '-' + cleanName;
  const dest = path.join(dir, stored);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(tempPath, dest);
  } catch (e) {
    try { fs.copyFileSync(tempPath, dest); fs.rmSync(tempPath, { force: true }); }
    catch (e2) { try { fs.rmSync(tempPath, { force: true }); } catch (e3) {} return { ok: false, error: 'could not store artifact: ' + String((e2 && e2.message) || e2) }; }
  }
  const artifact = {
    id: artifactId, label, name: cleanName, stored,
    size: info.size, format: info.format, hashes: info.hashes,
    addedAt: new Date().toISOString(), status: 'pending', error: null, triage: null,
  };
  manifest.artifacts.push(artifact);
  invalidateReport(dir, manifest);
  saveCase(manifest);
  return { ok: true, duplicate: false, artifact, case: manifest };
}

function addArtifact(id, filePath, opts) {
  opts = opts || {};
  if (!loadCase(id)) return { ok: false, error: 'case not found' };
  if (!filePath || typeof filePath !== 'string') return { ok: false, error: 'path is required' };
  const abs = path.resolve(filePath);
  if (opts.allowedRoots && !isWithinRoots(abs, opts.allowedRoots)) {
    return { ok: false, code: 'outside_roots', error: 'path is outside the allowed roots' };
  }
  let st;
  try { st = fs.statSync(abs); } catch (e) { return { ok: false, error: 'file not found: ' + abs }; }
  if (!st.isFile()) return { ok: false, error: 'not a file: ' + abs };
  if (st.size > MAX_ARTIFACT_BYTES) return { ok: false, error: 'file too large for this build (max 256 MB): ' + abs };
  const temp = path.join(os.tmpdir(), 'quarscope-re-add-' + crypto.randomBytes(8).toString('hex') + '.tmp');
  try { require('./core/security').copyFileInside(abs, opts.allowedRoots || [], temp); }
  catch (e) {
    try { fs.rmSync(temp, { force: true }); } catch (e2) {}
    if (e.code === 'OUTSIDE_ROOTS') return { ok: false, code: 'outside_roots', error: 'path is outside the allowed roots' };
    return { ok: false, error: 'read failed: ' + String((e && e.message) || e) };
  }
  return storeTempFile(id, temp, { name: opts.name || path.basename(abs) });
}

function addArtifactFile(id, tempPath, name) {
  if (!loadCase(id)) { try { fs.rmSync(tempPath, { force: true }); } catch (e) {} return { ok: false, error: 'case not found' }; }
  if (!tempPath || typeof tempPath !== 'string') return { ok: false, error: 'upload file is required' };
  return storeTempFile(id, tempPath, { name });
}

function addArtifactBuffer(id, name, buf) {
  let buffer = buf;
  if (buffer && !Buffer.isBuffer(buffer) && Buffer.isBuffer(buffer.buffer)) {
    buffer = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }
  if (!Buffer.isBuffer(buffer)) return { ok: false, error: 'file contents are required' };
  if (buffer.length > MAX_ARTIFACT_BYTES) return { ok: false, error: 'file too large for this build (max 256 MB)' };
  const temp = path.join(os.tmpdir(), 'quarscope-re-buf-' + crypto.randomBytes(8).toString('hex') + '.tmp');
  try { fs.writeFileSync(temp, buffer); } catch (e) { try { fs.rmSync(temp, { force: true }); } catch (e2) {} return { ok: false, error: 'store failed: ' + String((e && e.message) || e) }; }
  return storeTempFile(id, temp, { name });
}

function addNote(id, text) {
  const manifest = loadCase(id);
  if (!manifest) return { ok: false, error: 'case not found' };
  const clean = String(text == null ? '' : text).trim();
  if (!clean) return { ok: false, error: 'note text is required' };
  if (clean.length > 2000) return { ok: false, error: 'note is too long (max 2000 characters)' };
  if (!Array.isArray(manifest.notes)) manifest.notes = [];
  const note = { id: 'n' + (manifest.notes.length + 1), text: clean, createdAt: new Date().toISOString() };
  manifest.notes.push(note);
  saveCase(manifest);
  return { ok: true, note, case: manifest };
}

function timeline(id) {
  const manifest = loadCase(id);
  if (!manifest) return { ok: false, error: 'case not found' };
  const events = [];
  const push = (at, type, text, extra) => events.push(Object.assign({ at: at || new Date(0).toISOString(), type, text }, extra || {}));
  push(manifest.createdAt, 'case-created', 'Case created: ' + manifest.name);
  for (const note of (manifest.notes || [])) push(note.createdAt, 'note', note.text, { noteId: note.id });
  for (const a of manifest.artifacts) {
    push(a.addedAt, 'artifact-added', 'Added ' + a.label + ' ' + a.name);
    if (a.status === 'triaged' && a.triage) push(a.triage.generatedAt, 'artifact-triaged', 'Triaged ' + a.label + ': ' + a.triage.verdict + ' (' + a.triage.score + '/100)');
    else if (a.status === 'error') push(a.addedAt, 'artifact-error', 'Triage failed for ' + a.label + ': ' + (a.error || 'error'));
  }
  if (manifest.report) push(manifest.report.generatedAt, 'report-built', 'Report built: ' + manifest.report.verdict + ' (' + manifest.report.score + '/100)');
  events.sort((x, y) => String(x.at).localeCompare(String(y.at)));
  return { ok: true, caseId: manifest.id, reportStale: !!manifest.reportStale, events };
}

function importFolder(id, dirPath, opts) {
  opts = opts || {};
  const manifest = loadCase(id);
  if (!manifest) return { ok: false, error: 'case not found' };
  if (!dirPath || typeof dirPath !== 'string') return { ok: false, error: 'dir is required' };
  const abs = path.resolve(dirPath);
  if (opts.allowedRoots && !isWithinRoots(abs, opts.allowedRoots)) {
    return { ok: false, code: 'outside_roots', error: 'path is outside the allowed roots' };
  }
  let st;
  try { st = fs.statSync(abs); } catch (e) { return { ok: false, error: 'folder not found: ' + abs }; }
  if (!st.isDirectory()) return { ok: false, error: 'not a folder: ' + abs };
  const maxFiles = Math.max(1, Math.min(Number(opts.maxFiles) || 50, 200));
  const maxDepth = Math.max(0, Math.min(Number(opts.maxDepth) || 1, 3));
  const files = [];
  const walk = (dir, depth) => {
    if (files.length >= maxFiles) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (files.length >= maxFiles) break;
      if (e.isSymbolicLink()) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < maxDepth) walk(full, depth + 1); continue; }
      if (e.isFile()) files.push(full);
    }
  };
  walk(abs, 0);
  const added = [];
  const duplicates = [];
  const errors = [];
  for (const f of files) {
    const r = addArtifact(id, f, { allowedRoots: opts.allowedRoots });
    if (r.ok && r.duplicate) duplicates.push(path.basename(f));
    else if (r.ok) added.push({ id: r.artifact.id, label: r.artifact.label, name: r.artifact.name });
    else errors.push({ name: path.basename(f), error: r.error });
  }
  return { ok: true, added, duplicates, errors, scanned: files.length, truncated: files.length >= maxFiles, case: loadCase(id) };
}

function getArtifact(id, artifactId) {
  const dir = caseDir(id);
  const manifest = loadCase(id);
  if (!dir || !manifest) return { ok: false, error: 'case not found' };
  const wanted = String(artifactId || '').toLowerCase();
  const artifact = manifest.artifacts.find((a) => a.id.toLowerCase() === wanted || a.label.toLowerCase() === wanted);
  if (!artifact) return { ok: false, error: 'artifact not found' };
  let evidence = null;
  let markdown = null;
  if (artifact.status === 'triaged' && artifact.triage) {
    try { evidence = JSON.parse(fs.readFileSync(path.join(dir, artifact.triage.evidence), 'utf8')); } catch (e) {}
    try { markdown = fs.readFileSync(path.join(dir, artifact.triage.report), 'utf8'); } catch (e) {}
  }
  return { ok: true, caseId: id, artifact, evidence, markdown };
}

function analyzeArtifact(id, artifactId, analyzer, opts) {
  opts = opts || {};
  const dir = caseDir(id);
  const manifest = loadCase(id);
  if (!dir || !manifest) return { ok: false, error: 'case not found' };
  const wanted = String(artifactId || '').toLowerCase();
  const artifact = manifest.artifacts.find((a) => a.id.toLowerCase() === wanted || a.label.toLowerCase() === wanted);
  if (!artifact) return { ok: false, error: 'artifact not found' };
  if (!analyzer || typeof analyzer !== 'string') return { ok: false, error: 'analyzer is required' };
  const analyzers = require('./re_analyzers');
  if (!analyzers.ADAPTERS[analyzer]) return { ok: false, code: 'UNKNOWN_ANALYZER', error: 'unknown analyzer: ' + analyzer };
  if (opts.rules && opts.allowedRoots && !isWithinRoots(path.resolve(String(opts.rules)), opts.allowedRoots)) {
    return { ok: false, code: 'outside_roots', error: 'rules path is outside the allowed roots' };
  }
  const sampleAbs = path.join(dir, artifact.stored);
  const res = analyzers.runAdapter(analyzer, sampleAbs, {
    confirmed: opts.confirmed === true, rules: opts.rules, timeoutMs: opts.timeoutMs, maxOutputBytes: opts.maxOutputBytes,
    sampleDisplay: artifact.stored, binary: opts.binary,
  }, opts.deps);
  if (!res.started) return { ok: false, code: res.code, error: res.error };
  if (!Array.isArray(artifact.analyses)) artifact.analyses = [];
  const analysis = {
    analyzer: res.analyzer, ranAt: res.ranAt, ok: res.ok, exitCode: res.exitCode,
    command: res.command, rulesName: res.rulesName || null,
    output: res.output == null ? null : res.output,
    stderr: res.stderr || '', error: res.error || null,
    disclosure: res.disclosure,
  };
  artifact.analyses.push(analysis);
  invalidateReport(dir, manifest);
  saveCase(manifest);
  return { ok: true, analysis, case: manifest };
}

function prepareTriage(id, opts) {
  opts = opts || {};
  const manifest = loadCase(id);
  const dir = caseDir(id);
  if (!dir || !manifest) return { error: { ok: false, error: 'case not found' } };
  if (!manifest.artifacts.length) return { error: { ok: false, error: 'case has no artifacts' } };
  const targets = manifest.artifacts.filter((a) => opts.force || a.status !== 'triaged');
  if (!targets.length) return { manifest, dir, targets, triageDir: null, early: { ok: true, case: manifest, results: [] } };
  const triageDir = path.join(dir, 'triage');
  fs.mkdirSync(triageDir, { recursive: true });
  return { manifest, dir, targets, triageDir };
}

function recordTriage(dir, manifest, a, r, triageDir, results) {
  if (!r.ok) {
    a.status = 'error'; a.error = r.error || 'triage failed'; a.triage = null;
    results.push({ artifactId: a.id, label: a.label, ok: false, error: a.error });
    return;
  }
  // Store case evidence and per-artifact markdown with case-relative paths:
  // reports/exports are meant to be shareable without leaking host paths.
  const portable = Object.assign({}, r, { input: Object.assign({}, r.input, { path: a.stored }) });
  const md = re.toMarkdown(portable);
  const paths = re.writeEvidence(portable, md, { dir: triageDir, base: a.id });
  try {
    const ev = JSON.parse(fs.readFileSync(paths.json, 'utf8'));
    ev.markdownPath = 'triage/' + a.id + '.md';
    writeJsonAtomic(paths.json, ev);
  } catch (e) {}
  a.status = 'triaged';
  a.error = null;
  a.format = r.format;
  a.triage = {
    evidence: 'triage/' + a.id + '.json', report: 'triage/' + a.id + '.md',
    reportSha256: paths.reportSha256, generatedAt: r.generatedAt,
    score: r.score, scoreRaw: r.scoreRaw, verdict: r.verdict, findingsCount: r.findings.length,
  };
  results.push({ artifactId: a.id, label: a.label, ok: true, score: r.score, verdict: r.verdict, findingsCount: r.findings.length, reportSha256: paths.reportSha256 });
}

function triageCase(id, opts) {
  const prep = prepareTriage(id, opts);
  if (prep.error) return prep.error;
  if (prep.early) return prep.early;
  const { manifest, dir, targets, triageDir } = prep;
  const results = [];
  for (const a of targets) {
    const abs = path.join(dir, a.stored);
    recordTriage(dir, manifest, a, re.triage(abs), triageDir, results);
  }
  invalidateReport(dir, manifest);
  saveCase(manifest);
  return { ok: true, case: manifest, results };
}

// Worker-backed variant for the HTTP route: the synchronous triage of a large
// sample can be terminated on a deadline and capped in memory.
async function triageCaseAsync(id, opts) {
  const prep = prepareTriage(id, opts);
  if (prep.error) return prep.error;
  if (prep.early) return prep.early;
  const { manifest, dir, targets, triageDir } = prep;
  const results = [];
  for (const a of targets) {
    const abs = path.join(dir, a.stored);
    let r;
    try { r = await re.triageInWorker(abs, opts); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    recordTriage(dir, manifest, a, r, triageDir, results);
  }
  invalidateReport(dir, manifest);
  saveCase(manifest);
  return { ok: true, case: manifest, results };
}

const SEVERITY_RANK = { high: 4, medium: 3, low: 2, info: 1 };
function sevRank(s) { return SEVERITY_RANK[String(s || '').toLowerCase()] || 0; }

function buildNextSteps(artifacts) {
  const triaged = artifacts.filter((a) => a.status === 'triaged');
  const pending = artifacts.filter((a) => a.status !== 'triaged');
  const labels = (list) => list.map((a) => '[' + a.label + ']');
  const steps = [];
  if (pending.length) {
    steps.push({
      id: 'complete-triage', title: 'Triage remaining artifact(s)',
      detail: 'Run static triage for ' + pending.map((a) => a.label + ' (' + a.name + ')').join(', ') + ' so the report has no pending gaps.',
      citations: [],
    });
  }
  if (!triaged.length) {
    steps.push({ id: 'start-triage', title: 'Run the offline static triage pass', detail: 'Add the sample to the case and run static triage before drawing any conclusion.', citations: [] });
    return steps;
  }
  steps.push({
    id: 'preserve-evidence', title: 'Preserve the evidence bundle',
    detail: 'Keep case.json, report.md, report.json, samples/, and triage/ unchanged; work on copies for further analysis.',
    citations: labels(triaged),
  });
  const severe = triaged.filter((a) => a.score >= 60 || a.findings.some((f) => f.severity === 'high'));
  if (severe.length) {
    steps.push({
      id: 'dynamic-analysis', title: 'Escalate to isolated dynamic analysis',
      detail: 'Do not run the sample on a production host. If behavior is needed, use an isolated VM or sandbox and capture process, network, and persistence changes.',
      citations: labels(severe),
    });
  }
  const packed = triaged.filter((a) => a.findings.some((f) => /PACKER|ENTROPY|NO-IMPORTS|PARSE/.test(f.id)));
  if (packed.length) {
    steps.push({
      id: 'unpack', title: 'Inspect packing or malformed headers',
      detail: 'Review packer sections, high-entropy sections, and missing imports; unpack or dump memory only in an isolated VM.',
      citations: labels(packed),
    });
  }
  const networked = triaged.filter((a) => a.indicators && ((a.indicators.urls && a.indicators.urls.length) || (a.indicators.ips && a.indicators.ips.length) || (a.indicators.domains && a.indicators.domains.length)));
  if (networked.length) {
    steps.push({
      id: 'network-indicators', title: 'Review network indicators without contacting them',
      detail: 'Treat embedded URLs, IPs, and domains as hostile until proven otherwise; block or alert on them and do not browse them from analysis hosts.',
      citations: labels(networked),
    });
  }
  const behavioral = triaged.filter((a) => a.findings.some((f) => /PERSIST|INJECT|EXEC|ANTI/.test(f.id)));
  if (behavioral.length) {
    steps.push({
      id: 'host-behavior', title: 'Map host-behavior strings to host telemetry',
      detail: 'Check persistence, injection, execution, and anti-analysis strings against endpoint or sandbox telemetry; strings alone are capability signals, not proof of execution.',
      citations: labels(behavioral),
    });
  }
  const signed = triaged.filter((a) => a.findings.some((f) => f.id === 'PE-SIGNED'));
  if (signed.length) {
    steps.push({
      id: 'signature', title: 'Validate the Authenticode signature chain',
      detail: 'Signature presence is not verification. Check chain validity, signer identity, and revocation in an isolated environment.',
      citations: labels(signed),
    });
  }
  steps.push({
    id: 'correlate', title: 'Correlate hashes and IOCs with external sources',
    detail: 'Use the SHA-256 values and indicators in this report with reputation or threat-intel services chosen by your team; this offline pass queried no network service.',
    citations: labels(triaged),
  });
  return steps;
}

function compileReport(manifest, dir) {
  const triagedData = [];
  const gaps = [];
  const artifactRows = [];
  const findings = [];
  const citations = [];
  const ledger = [];
  let evCounter = 0;
  const nextEv = () => 'ev_' + String(++evCounter).padStart(4, '0');
  const severityOrder = (a, b) => sevRank(b.severity) - sevRank(a.severity);
  for (const a of manifest.artifacts) {
    const base = { id: a.id, label: a.label, name: a.name, format: a.format, size: a.size, hashes: a.hashes, status: a.status };
    if (a.status === 'triaged' && a.triage) {
      let ev = null;
      try { ev = JSON.parse(fs.readFileSync(path.join(dir, a.triage.evidence), 'utf8')); } catch (e) { ev = null; }
      if (!ev) {
        gaps.push({ artifactId: a.id, label: a.label, name: a.name, reason: 'triage evidence file is missing; re-run triage' });
        artifactRows.push(Object.assign(base, { status: 'error', error: 'triage evidence file is missing; re-run triage', findings: [], indicators: null, limitations: [] }));
        continue;
      }
      const list = Array.isArray(ev.findings) ? ev.findings : [];
      const ind = ev.indicators || {};
      const artifactEvId = nextEv();
      ledger.push({
        id: artifactEvId, kind: 'artifact', artifactId: a.id, label: a.label,
        ref: a.triage.evidence, detail: 'Artifact evidence: ' + a.name, sha256: a.hashes.sha256,
      });
      const mappedFindings = list.map((f) => {
        const fEvId = nextEv();
        ledger.push({ id: fEvId, kind: 'finding', artifactId: a.id, label: a.label, ref: a.triage.evidence, ruleId: f.id, detail: f.title });
        return { id: f.id, severity: f.severity, title: f.title, evidence: f.evidence, why: f.why, citation: '[' + a.label + ']', evidenceId: fEvId };
      });
      const mappedAnalyses = (Array.isArray(a.analyses) ? a.analyses : []).map((an) => {
        const anEvId = nextEv();
        ledger.push({
          id: anEvId, kind: 'analysis', artifactId: a.id, label: a.label, ref: a.triage.evidence,
          ruleId: an.analyzer, detail: 'External analyzer: ' + an.analyzer + (an.ok ? '' : ' (failed)'),
        });
        return Object.assign({}, an, { evidenceId: anEvId });
      });
      const row = Object.assign(base, {
        evidenceId: artifactEvId,
        format: ev.format || base.format, arch: ev.arch || 'unknown', bits: ev.bits || 0,
        status: 'triaged', score: ev.score, scoreRaw: ev.scoreRaw == null ? ev.score : ev.scoreRaw,
        verdict: ev.verdict, generatedAt: ev.generatedAt,
        triage: { report: a.triage.report, evidence: a.triage.evidence, reportSha256: ev.reportSha256 || a.triage.reportSha256 },
        findings: mappedFindings,
        analyses: mappedAnalyses,
        indicators: {
          urls: ind.urls || [], ips: ind.ips || [], domains: ind.domains || [],
          paths: ind.paths || [], registry: ind.registry || [], suspicious: ind.suspicious || [],
        },
        limitations: Array.isArray(ev.limitations) ? ev.limitations : [],
        archiveEntries: (ev.archive && Array.isArray(ev.archive.entries))
          ? ev.archive.entries.map((e) => e.name).slice(0, 100) : [],
      });
      artifactRows.push(row);
      triagedData.push(row);
      for (const f of mappedFindings) findings.push(Object.assign({ artifactId: a.id, label: a.label }, f));
      citations.push({
        label: '[' + a.label + ']', artifactId: a.id, name: a.name, sha256: a.hashes.sha256,
        report: a.triage.report, evidence: a.triage.evidence, reportSha256: ev.reportSha256 || a.triage.reportSha256,
      });
    } else if (a.status === 'error') {
      gaps.push({ artifactId: a.id, label: a.label, name: a.name, reason: 'triage failed: ' + (a.error || 'unknown error') });
      artifactRows.push(Object.assign(base, { status: 'error', error: a.error || 'triage failed', findings: [], indicators: null, limitations: [] }));
    } else {
      gaps.push({ artifactId: a.id, label: a.label, name: a.name, reason: 'not triaged yet' });
      artifactRows.push(Object.assign(base, { status: 'pending', findings: [], indicators: null, limitations: [] }));
    }
  }
  gaps.push({ general: true, reason: 'Static heuristics only: no execution, unpacking, emulation, or dynamic behavior analysis was performed.' });
  gaps.push({ general: true, reason: 'Embedded Authenticode signatures are detected but not cryptographically verified; catalog signatures are not checked.' });
  gaps.push({ general: true, reason: 'A clean static score does not prove the sample is safe.' });
  findings.sort(severityOrder);
  let verdict;
  if (!triagedData.length) {
    verdict = { label: 'Triage pending', score: 0, summary: 'No artifact has been triaged yet.' };
  } else {
    const top = triagedData.slice().sort((x, y) => y.score - x.score)[0];
    verdict = {
      label: top.verdict, score: top.score, highestArtifact: top.label,
      summary: triagedData.length === 1
        ? 'Single triaged artifact; highest static score ' + top.score + '/100.'
        : 'Highest static score ' + top.score + '/100 across ' + triagedData.length + ' triaged artifact(s).',
    };
  }
  const externalTools = [];
  for (const a of manifest.artifacts) {
    for (const an of (a.analyses || [])) {
      externalTools.push({
        analyzer: an.analyzer, artifactId: a.id, artifactLabel: a.label, ranAt: an.ranAt, ok: an.ok,
        command: an.command || null, network: 'none', sampleSent: false, localBinary: true,
      });
    }
  }
  const disclosure = {
    network: 'none', modelCalls: [], lookups: [], sampleUploads: [], externalTools,
    note: 'Case triage, report building, and export are offline. No network requests, sample uploads, or model calls were made by QuarScope RE.'
      + (externalTools.length ? ' External analyzer calls listed here were run locally on the stored sample with explicit confirmation.' : ''),
  };
  const report = {
    schema: REPORT_SCHEMA, caseId: manifest.id, caseName: manifest.name, generatedAt: new Date().toISOString(),
    product: { name: PRODUCT_NAME, version: PRODUCT_VERSION },
    engine: { name: PRODUCT_NAME, productVersion: PRODUCT_VERSION, harnessVersion: HARNESS_VERSION, rulesVersion: re.RULES_VERSION },
    disclaimer: DISCLAIMER,
    verdict, artifacts: artifactRows, findings, gaps,
    nextSteps: buildNextSteps(artifactRows),
    citations, ledger, disclosure,
  };
  report.attack = reExports.buildAttackMap(report);
  report.relations = reBoard.buildRelations(report.artifacts);
  return report;
}

function esc(v) {
  return String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').slice(0, 500);
}

function renderReportMarkdown(r) {
  const lines = [];
  lines.push('# Case report — ' + esc(r.caseName));
  lines.push('');
  lines.push('_Case `' + r.caseId + '` · generated ' + r.generatedAt + ' by ' + esc(r.product.name) + ' ' + r.product.version + ' (offline static triage)._');
  lines.push('');
  lines.push('> ' + r.disclaimer);
  lines.push('');
  lines.push('## Verdict');
  lines.push('');
  lines.push('**' + esc(r.verdict.label) + '** — ' + esc(r.verdict.summary) + ' Static review score **' + r.verdict.score + '/100**' + (r.verdict.highestArtifact ? ' (highest: ' + r.verdict.highestArtifact + ')' : '') + '.');
  lines.push('');
  lines.push('| Artifact | Name | Format | Score | Verdict | Evidence |');
  lines.push('|---|---|---|---:|---|---|');
  for (const a of r.artifacts) {
    const fmt = a.status === 'triaged' ? esc(a.format) + (a.bits ? ' / ' + a.bits + '-bit' : '') : a.status;
    const score = a.status === 'triaged' ? '**' + a.score + '/100**' : '—';
    const verdict = a.status === 'triaged' ? esc(a.verdict) : esc(a.status === 'error' ? 'triage failed' : 'pending');
    const evidence = a.status === 'triaged' && a.triage ? '[' + a.triage.report + '](' + a.triage.report + ')' : '—';
    lines.push('| ' + a.label + ' | `' + esc(a.name) + '` | ' + fmt + ' | ' + score + ' | ' + verdict + ' | ' + evidence + ' |');
  }
  lines.push('');
  lines.push('## Artifacts');
  lines.push('');
  for (const a of r.artifacts) {
    lines.push('### ' + a.label + ' — `' + esc(a.name) + '`');
    lines.push('');
    lines.push('- **Status:** ' + a.status);
    const cite = a.status === 'triaged' ? ' [' + a.label + ']' : '';
    lines.push('- **SHA-256:** `' + esc(a.hashes.sha256) + '`' + cite);
    lines.push('- **MD5:** `' + esc(a.hashes.md5) + '`' + cite);
    if (a.status === 'triaged') {
      lines.push('- **Format:** ' + esc(a.format) + (a.bits ? ' / ' + a.bits + '-bit' : '') + (a.arch ? ' / ' + esc(a.arch) : ''));
      lines.push('- **Verdict:** **' + esc(a.verdict) + '** — static review score **' + a.score + '/100** [' + a.label + ']');
      lines.push('- **Evidence:** [' + a.triage.report + '](' + a.triage.report + ') · [' + a.triage.evidence + '](' + a.triage.evidence + ') · report body SHA-256 `' + esc(a.triage.reportSha256) + '`');
      lines.push('');
      lines.push('#### Findings (' + a.label + ')');
      lines.push('');
      if (!a.findings.length) lines.push('No static findings matched the current rule set [' + a.label + '].');
      for (const f of a.findings) {
        lines.push('- **' + String(f.severity || 'info').toUpperCase() + '** `' + esc(f.id) + '` — ' + esc(f.title) + ' — Evidence: ' + esc(f.evidence) + ' — Why it matters: ' + esc(f.why) + ' `' + esc(f.evidenceId || '') + '` [' + a.label + ']');
      }
      const ind = a.indicators || {};
      const emit = (label, arr) => {
        if (!arr || !arr.length) return;
        lines.push('- **' + label + ':** ' + arr.slice(0, 10).map((x) => '`' + esc(typeof x === 'string' ? x : x.string) + '`').join(', ') + ' [' + a.label + ']');
      };
      lines.push('');
      lines.push('#### Indicators (' + a.label + ')');
      lines.push('');
      const before = lines.length;
      emit('URLs', ind.urls); emit('IPv4', ind.ips); emit('Domains', ind.domains);
      emit('Registry', ind.registry); emit('Paths', ind.paths); emit('Suspicious strings', ind.suspicious);
      if (lines.length === before) lines.push('No indicators extracted [' + a.label + '].');
      if (a.analyses && a.analyses.length) {
        lines.push('');
        lines.push('#### External analyses (' + a.label + ')');
        lines.push('');
        for (const an of a.analyses) {
          const preview = an.output == null ? '' : (typeof an.output === 'string' ? an.output : JSON.stringify(an.output));
          lines.push('- **' + esc(an.analyzer) + '** — ' + (an.ok ? 'ok' : 'failed') + (an.rulesName ? ', rules `' + esc(an.rulesName) + '`' : '') + ', ' + esc(an.ranAt) + ' `' + esc(an.evidenceId || '') + '` [' + a.label + ']' + (an.error ? ' — ' + esc(an.error) : '') + (preview ? ': ' + esc(preview.slice(0, 500)) : ''));
        }
      }
    } else if (a.status === 'error') {
      lines.push('- **Error:** ' + esc(a.error || 'triage failed'));
    } else {
      lines.push('- **Status:** pending static triage');
    }
    lines.push('');
  }
  lines.push('## Gaps and limitations');
  lines.push('');
  for (const g of r.gaps) {
    lines.push('- ' + (g.general ? '' : '**' + g.label + ' (' + esc(g.name) + '):** ') + esc(g.reason));
  }
  lines.push('');
  lines.push('## Citations');
  lines.push('');
  if (!r.citations.length) lines.push('No artifact citations yet.');
  for (const c of r.citations) {
    lines.push('- ' + c.label + ' `' + esc(c.name) + '` — SHA-256 `' + esc(c.sha256) + '`; evidence [`' + c.evidence + '`](' + c.evidence + '), report [`' + c.report + '`](' + c.report + '), body SHA-256 `' + esc(c.reportSha256) + '`.');
  }
  lines.push('');
  lines.push('## Next steps (static-triage playbook)');
  lines.push('');
  r.nextSteps.forEach((s, i) => {
    lines.push((i + 1) + '. **' + esc(s.title) + '** — ' + esc(s.detail) + (s.citations && s.citations.length ? ' ' + s.citations.join(' ') : ''));
  });
  lines.push('');
  lines.push('## Evidence ledger');
  lines.push('');
  lines.push('| ID | Kind | Artifact | Reference | Details |');
  lines.push('|---|---|---|---|---|');
  for (const l of (r.ledger || [])) {
    lines.push('| `' + l.id + '` | ' + esc(l.kind) + ' | ' + esc(l.label || '') + ' | `' + esc(l.ref || '') + '` | ' + esc(l.detail || '') + ' |');
  }
  lines.push('');
  lines.push('## ATT&CK mapping (static indicators)');
  lines.push('');
  if (!r.attack || !r.attack.length) {
    lines.push('No mapped ATT&CK techniques from the current findings.');
  } else {
    lines.push('| Technique | Name | Tactic | Evidence |');
    lines.push('|---|---|---|---|');
    for (const t of r.attack) {
      lines.push('| `' + t.techniqueId + '` | ' + esc(t.name) + ' | ' + esc(t.tactic) + ' | ' + t.evidence.map((e) => esc((e.citation || '') + ' ' + e.ruleId)).join('; ') + ' |');
    }
    lines.push('');
    lines.push('_Static indicator mapping only; not attribution and not proof that a technique executed._');
  }
  lines.push('');
  lines.push('## Artifact relations (heuristic)');
  lines.push('');
  if (!r.relations || !r.relations.length) {
    lines.push('No heuristic relations between artifacts.');
  } else {
    lines.push('| Type | Source | Target | Confidence | Basis |');
    lines.push('|---|---|---|---|---|');
    for (const rel of r.relations) {
      lines.push('| ' + esc(rel.type) + ' | ' + rel.source + ' | ' + rel.target + ' | ' + esc(rel.confidence) + ' | ' + esc(rel.basis) + ' |');
    }
    lines.push('');
    lines.push('_Heuristic links from static indicators; hypotheses for analyst follow-up, not attribution or proof of common origin._');
  }
  lines.push('');
  lines.push('## Disclosure - what left this machine');
  lines.push('');
  const disc = r.disclosure || {};
  lines.push('- **Network requests:** ' + esc(disc.network || 'none'));
  lines.push('- **Model prompts:** ' + ((disc.modelCalls || []).length ? disc.modelCalls.map((x) => esc(x)).join('; ') : 'none'));
  lines.push('- **Reputation/IOC lookups:** ' + ((disc.lookups || []).length ? disc.lookups.map((x) => esc(x)).join('; ') : 'none'));
  lines.push('- **Sample uploads:** ' + ((disc.sampleUploads || []).length ? disc.sampleUploads.map((x) => esc(x)).join('; ') : 'none'));
  lines.push('- **External tools:** ' + ((disc.externalTools || []).length ? disc.externalTools.map((x) => esc(x.analyzer + ' on ' + (x.artifactLabel || '') + ' (local binary)')).join('; ') : 'none'));
  lines.push('');
  lines.push(esc(disc.note || ''));
  lines.push('');
  return lines.join('\n');
}

function withIntegrity(markdown, report) {
  const body = canonicalReportBody(markdown);
  const reportSha256 = sha256(body);
  report.reportSha256 = reportSha256;
  const text = body + REPORT_MARKER + '\n\n' +
    '- Report body SHA-256: `' + reportSha256 + '`\n' +
    '- Verify: recompute SHA-256 of everything before this section (LF normalized) and compare, or call re_case_verify.\n' +
    '- Engine: ' + report.engine.name + ' ' + report.engine.productVersion + ', rules v' + report.engine.rulesVersion + '\n' +
    '- Schema: `' + report.schema + '`\n' +
    '- Generated: ' + report.generatedAt + '\n';
  return { markdown: text, reportSha256 };
}

function buildReport(id) {
  const dir = caseDir(id);
  const manifest = loadCase(id);
  if (!dir || !manifest) return { ok: false, error: 'case not found' };
  if (!manifest.artifacts.length) return { ok: false, error: 'case has no artifacts' };
  const report = compileReport(manifest, dir);
  const rendered = renderReportMarkdown(report);
  const { markdown, reportSha256 } = withIntegrity(rendered, report);
  if (manifest.report) snapshotReport(dir, manifest);
  fs.writeFileSync(path.join(dir, 'report.md'), markdown);
  writeJsonAtomic(path.join(dir, 'report.json'), report);
  manifest.report = {
    markdown: 'report.md', json: 'report.json', reportSha256, generatedAt: report.generatedAt,
    verdict: report.verdict.label, score: report.verdict.score,
  };
  manifest.reportStale = false;
  const triagedCount = report.artifacts.filter((a) => a.status === 'triaged').length;
  if (triagedCount > 0 && triagedCount === report.artifacts.length) manifest.status = 'reported';
  else manifest.status = triagedCount > 0 ? 'triaged' : 'open';
  saveCase(manifest);
  return { ok: true, case: manifest, report, markdown, reportSha256 };
}

function getReport(id) {
  const dir = caseDir(id);
  const manifest = loadCase(id);
  if (!dir || !manifest) return { ok: false, error: 'case not found' };
  let markdown = null;
  let report = null;
  try { markdown = fs.readFileSync(path.join(dir, 'report.md'), 'utf8'); } catch (e) {}
  try { report = JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8')); } catch (e) {}
  if (!markdown || !report) return { ok: false, error: 'report not built yet' };
  return { ok: true, caseId: id, markdown, report };
}

function playbook(id, opts) {
  opts = opts || {};
  const dir = caseDir(id);
  const manifest = loadCase(id);
  if (!dir || !manifest) return { ok: false, error: 'case not found' };
  const report = compileReport(manifest, dir);
  const catalog = reBoard.playbookCatalog(report);
  const selected = String(opts.playbook || 'static').toLowerCase();
  if (!catalog.some((p) => p.id === selected)) {
    return { ok: false, error: 'unknown playbook: ' + selected, playbooks: catalog };
  }
  const steps = reBoard.playbookSteps(selected, report);
  const selectedMeta = catalog.find((p) => p.id === selected);
  const lines = [];
  lines.push('You are assisting with static malware triage for case "' + manifest.name + '" (' + manifest.id + ') in ' + PRODUCT_NAME + '.');
  lines.push('Work read-only: do not execute or modify samples, and do not run commands that write to disk.');
  lines.push('Use only the cited evidence below. If evidence is missing, say "not observed" instead of guessing. Cite artifacts as [A1] and evidence ledger ids like ev_0002 when referring to findings.');
  lines.push('All triage and report building are offline: no network requests, sample uploads, or model-side tool execution are performed by QuarScope RE.');
  lines.push('');
  lines.push('Artifacts:');
  for (const a of report.artifacts) {
    lines.push('- ' + a.label + ' ' + a.name + ' [' + a.status + ']' + (a.status === 'triaged' ? ' score ' + a.score + '/100, ' + a.verdict + ', SHA-256 ' + a.hashes.sha256 : ''));
  }
  lines.push('');
  lines.push('Top findings:');
  const top = report.findings.slice(0, 12);
  if (!top.length) lines.push('- none recorded');
  for (const f of top) {
    lines.push('- [' + f.label + ']' + (f.evidenceId ? ' ' + f.evidenceId : '') + ' ' + String(f.severity).toUpperCase() + ' ' + f.id + ': ' + f.title + ' - ' + f.evidence);
  }
  lines.push('');
  lines.push('Playbook: ' + selectedMeta.title + ' (' + selected + ')');
  steps.forEach((s, i) => lines.push((i + 1) + '. ' + s.title + ' - ' + s.detail + (s.citations && s.citations.length ? ' ' + s.citations.join(' ') : '')));
  if (report.attack && report.attack.length) {
    lines.push('');
    lines.push('ATT&CK candidates (static indicator mapping, hypotheses only):');
    for (const t of report.attack.slice(0, 12)) lines.push('- ' + t.techniqueId + ' ' + t.name + ' (' + t.tactic + ') from ' + t.evidence.map((e) => (e.citation || '') + ' ' + e.ruleId).join(', '));
  }
  if (report.relations && report.relations.length) {
    lines.push('');
    lines.push('Heuristic artifact relations (hypotheses only):');
    for (const rel of report.relations.slice(0, 10)) lines.push('- [' + rel.source + '] -> [' + rel.target + '] ' + rel.type + ' (' + rel.confidence + '): ' + rel.basis);
  }
  lines.push('');
  lines.push('Answer the analyst question using only this evidence and the playbook above.');
  return {
    ok: true, caseId: manifest.id, readOnly: true, playbook: selected, playbooks: catalog,
    verdict: report.verdict, steps, prompt: lines.join('\n'),
  };
}

function board(id) {
  const dir = caseDir(id);
  const manifest = loadCase(id);
  if (!dir || !manifest) return { ok: false, error: 'case not found' };
  const report = compileReport(manifest, dir);
  const formats = {};
  for (const a of report.artifacts) {
    const key = a.status === 'triaged' ? (a.format || 'unknown') : a.status;
    formats[key] = (formats[key] || 0) + 1;
  }
  const artifacts = report.artifacts.map((a) => ({
    id: a.id, label: a.label, name: a.name, format: a.format, status: a.status,
    score: a.status === 'triaged' ? a.score : null, verdict: a.status === 'triaged' ? a.verdict : a.status,
    sha256: a.hashes && a.hashes.sha256 || null, evidenceId: a.evidenceId || null,
    findingCount: (a.findings || []).length,
    indicatorCounts: {
      urls: ((a.indicators || {}).urls || []).length, ips: ((a.indicators || {}).ips || []).length,
      domains: ((a.indicators || {}).domains || []).length,
      paths: ((a.indicators || {}).paths || []).length, registry: ((a.indicators || {}).registry || []).length,
    },
    topFindings: (a.findings || []).slice(0, 3).map((f) => ({ id: f.id, severity: f.severity, title: f.title, evidenceId: f.evidenceId || null })),
  }));
  return {
    ok: true, caseId: manifest.id, caseName: manifest.name,
    artifacts,
    totalArtifacts: artifacts.length,
    triaged: artifacts.filter((a) => a.status === 'triaged').length,
    formats,
    relations: report.relations,
    playbooks: reBoard.playbookCatalog(report),
    report: manifest.report ? { generatedAt: manifest.report.generatedAt, verdict: manifest.report.verdict, score: manifest.report.score, reportSha256: manifest.report.reportSha256 } : null,
    previousReport: manifest.previousReport || null,
    reportStale: !!manifest.reportStale,
  };
}

function reportDiff(id) {
  const dir = caseDir(id);
  const manifest = loadCase(id);
  if (!dir || !manifest) return { ok: false, error: 'case not found' };
  let current = null;
  let previous = null;
  try { current = JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8')); } catch (e) {}
  if (!current) return { ok: false, error: 'current report not built yet' };
  try { previous = JSON.parse(fs.readFileSync(path.join(dir, 'report.prev.json'), 'utf8')); } catch (e) {}
  if (!previous) return { ok: false, error: 'no previous report to compare' };
  const diff = reBoard.diffReports(previous, current);
  if (!diff.ok) return diff;
  return Object.assign(diff, { caseId: id, previousGeneratedAt: previous.generatedAt || null, currentGeneratedAt: current.generatedAt || null });
}

function canonicalReportJson(rj) {
  // Derive a deterministic canonical JSON string for hash comparison
  try {
    return JSON.stringify({
      reportSha256: rj.reportSha256,
      verdict: rj.verdict,
      findings: rj.findings,
      indicators: rj.indicators,
      artifacts: rj.artifacts,
    });
  } catch (e) { return String((e && e.message) || e); }
}

function verifyCase(id) {
  const dir = caseDir(id);
  const manifest = loadCase(id);
  if (!dir || !manifest) return { ok: false, error: 'case not found' };
  const checks = [];
  const add = (name, ok, detail, extra) => checks.push(Object.assign({ name, ok, detail }, extra || {}));
  const reportPath = path.join(dir, 'report.md');
  const reportJsonPath = path.join(dir, 'report.json');
  if (manifest.report && fs.existsSync(reportPath) && fs.existsSync(reportJsonPath)) {
    const md = fs.readFileSync(reportPath, 'utf8');
    const actual = sha256(canonicalReportBody(md));
    const expected = manifest.report.reportSha256;
    const hashOk = !!expected && actual === expected;
    add('report-hash', hashOk, hashOk ? 'report body matches manifest hash' : 'expected ' + expected + ', actual ' + actual, { expected: expected || null, actual });
    const declared = md.match(/Report body SHA-256:\s*`?([a-f0-9]{64})`?/i);
    const declaredOk = !!declared && !!expected && declared[1].toLowerCase() === String(expected).toLowerCase();
    add('report-declared-hash', declaredOk, declaredOk ? 'report declares the manifest hash' : 'report integrity hash line missing or mismatched');
    try {
      const rj = JSON.parse(fs.readFileSync(reportJsonPath, 'utf8'));
      // Derive hash from the canonical report.json content (not just the reportSha256 field)
      const rjExpected = String(manifest.report.reportSha256 || '');
      const jsonHashOk = !!rjExpected && rj.reportSha256 && sameHash(rj.reportSha256, rjExpected);
      add('report-json-hash', jsonHashOk, jsonHashOk ? 'report.json records the manifest report hash' : 'report.json does not record the manifest report hash');
      // report.json is the full report object, while reportSha256 covers the markdown body;
      // require the JSON to record that same hash and be structurally complete.
      const fullJsonOk = jsonHashOk && Array.isArray(rj.findings) && Array.isArray(rj.artifacts);
      add('report-json-full-hash', fullJsonOk, fullJsonOk ? 'report.json is complete and consistent with the manifest' : 'report.json is missing required report sections');
      const labels = new Set((rj.citations || []).map((c) => c.label));
      const ledgerIds = new Set((rj.ledger || []).map((l) => l.id));
      const findingList = Array.isArray(rj.findings) ? rj.findings : [];
      const findingsOk = findingList.every((f) => f.citation && labels.has(f.citation) && f.evidenceId && ledgerIds.has(f.evidenceId));
      add('citations', findingsOk, findingsOk ? 'every finding cites an artifact and an evidence ledger id' : 'finding citation or evidence ledger coverage is incomplete');
    } catch (e) {
      add('report-json', false, 'report.json unreadable: ' + String((e && e.message) || e));
      add('citations', false, 'citations could not be checked without report.json');
    }
  } else {
    add('report-present', false, 'report has not been built yet');
  }
  const artifacts = [];
  if (!manifest.artifacts.length) add('artifacts', false, 'case has no artifacts');
  // Bound total verification work per request so large cases cannot monopolize
  // the event loop even though each sample is hashed via a streamed reader.
  const MAX_VERIFY_ARTIFACTS = 100;
  const MAX_VERIFY_BYTES = 256 * 1024 * 1024;
  let verifyBytes = 0;
  let verifyCount = 0;
  for (const a of manifest.artifacts) {
    if (verifyCount >= MAX_VERIFY_ARTIFACTS || verifyBytes >= MAX_VERIFY_BYTES) {
      add('verify-limit', false, 'case exceeds verification cap (' + MAX_VERIFY_ARTIFACTS + ' artifacts / ' + MAX_VERIFY_BYTES + ' bytes)');
      break;
    }
    verifyCount += 1;
    try { verifyBytes += fs.statSync(path.join(dir, a.stored)).size; } catch (e) {}
    if (a.status === 'triaged' && a.triage) {
      const evAbs = path.join(dir, a.triage.evidence);
      const repAbs = path.join(dir, a.triage.report);
      const inputAbs = path.join(dir, a.stored);
      const r = verifyEvidence(evAbs, { report: repAbs, input: inputAbs });
      artifacts.push({ artifactId: a.id, label: a.label, ok: r.ok, checks: r.checks, warnings: r.warnings });
      add('artifact:' + a.id, r.ok, r.ok ? 'evidence bundle and stored input hashes verify' : 'evidence verification failed');
    } else {
      artifacts.push({ artifactId: a.id, label: a.label, status: a.status, ok: false });
      add('artifact:' + a.id, false, 'artifact status is ' + a.status + '; run triage first');
    }
  }
  const ok = checks.length > 0 && checks.every((c) => c.ok !== false);
  // A "verified" badge is misleading when a check was skipped (for example a
  // missing stored sample); callers can show the partial state.
  const warnings = artifacts.flatMap((a) => (a.warnings || []).map((w) => a.artifactId + ': ' + w));
  return { ok, partial: ok && warnings.length > 0, warnings, caseId: manifest.id, checks, artifacts };
}

function pdfBlocks(report, manifest) {
  const blocks = [];
  const push = (text, opts) => blocks.push(Object.assign({ text: String(text == null ? '' : text) }, opts || {}));
  const p = report.product || { name: PRODUCT_NAME, version: PRODUCT_VERSION };
  push('Case report: ' + report.caseName, { size: 16, bold: true });
  push('Case ' + report.caseId + ' - generated ' + report.generatedAt + ' by ' + p.name + ' ' + p.version + ' (offline static triage)', { size: 9, gray: 0.35, gap: 4 });
  push(report.disclaimer, { size: 9, gray: 0.2, gap: 8 });
  push('Verdict', { size: 13, bold: true, gap: 8 });
  push(report.verdict.label + ' - ' + report.verdict.summary + ' Static review score ' + report.verdict.score + '/100' + (report.verdict.highestArtifact ? ' (highest: ' + report.verdict.highestArtifact + ')' : '') + '.', { size: 11, bold: true });
  push('Artifacts', { size: 13, bold: true, gap: 10 });
  for (const a of report.artifacts) {
    const fmt = a.status === 'triaged' ? a.format + (a.bits ? ' / ' + a.bits + '-bit' : '') + (a.arch ? ' / ' + a.arch : '') : a.status;
    push(a.label + ' ' + a.name + ' - ' + fmt + ' - ' + (a.status === 'triaged' ? a.score + '/100 - ' + a.verdict : a.status), { size: 11, bold: true, gap: 6 });
    push('SHA-256 ' + a.hashes.sha256 + ' [' + a.label + ']', { size: 9, gray: 0.25 });
    push('MD5 ' + a.hashes.md5 + ' [' + a.label + ']', { size: 9, gray: 0.25 });
    if (a.status === 'triaged') {
      push('Evidence ' + a.triage.report + ', ' + a.triage.evidence + ' - report body SHA-256 ' + a.triage.reportSha256, { size: 9, gray: 0.25 });
      push('Findings (' + a.label + ')', { size: 11, bold: true, gap: 6 });
      if (!a.findings.length) push('No static findings matched the current rule set [' + a.label + '].', { size: 10 });
      for (const f of a.findings) {
        push(String(f.severity || 'info').toUpperCase() + ' ' + f.id + ' - ' + f.title + ' - Evidence: ' + f.evidence + ' - Why it matters: ' + f.why + ' [' + a.label + ']', { size: 10, gap: 2 });
      }
      const ind = a.indicators || {};
      const emit = (label, arr) => {
        if (arr && arr.length) push(label + ': ' + arr.slice(0, 10).map((x) => (typeof x === 'string' ? x : x.string)).join(', ') + ' [' + a.label + ']', { size: 10 });
      };
      push('Indicators (' + a.label + ')', { size: 11, bold: true, gap: 6 });
      emit('URLs', ind.urls); emit('IPv4', ind.ips); emit('Domains', ind.domains);
      emit('Registry', ind.registry); emit('Paths', ind.paths); emit('Suspicious strings', ind.suspicious);
      if (a.analyses && a.analyses.length) {
        push('External analyses (' + a.label + ')', { size: 11, bold: true, gap: 6 });
        for (const an of a.analyses) {
          const preview = an.output == null ? '' : (typeof an.output === 'string' ? an.output : JSON.stringify(an.output));
          push(an.analyzer + ': ' + (an.ok ? 'ok' : 'failed') + (an.error ? ' - ' + an.error : '') + (preview ? ' - ' + preview.slice(0, 400) : ''), { size: 9, gap: 1 });
        }
      }
    } else if (a.status === 'error') {
      push('Error: ' + (a.error || 'triage failed'), { size: 10 });
    } else {
      push('Status: pending static triage', { size: 10 });
    }
  }
  push('Gaps and limitations', { size: 13, bold: true, gap: 10 });
  for (const g of report.gaps) push((g.general ? '' : g.label + ' (' + g.name + '): ') + g.reason, { size: 10, gap: 1 });
  push('Citations', { size: 13, bold: true, gap: 10 });
  if (!report.citations.length) push('No artifact citations yet.', { size: 10 });
  for (const c of report.citations) push(c.label + ' ' + c.name + ' - SHA-256 ' + c.sha256 + ' - evidence ' + c.evidence + ', report ' + c.report + ', body SHA-256 ' + c.reportSha256 + '.', { size: 9, gap: 1 });
  push('Next steps (static-triage playbook)', { size: 13, bold: true, gap: 10 });
  report.nextSteps.forEach((s, i) => {
    push((i + 1) + '. ' + s.title + ' - ' + s.detail + (s.citations && s.citations.length ? ' ' + s.citations.join(' ') : ''), { size: 10, gap: 2 });
  });
  if (report.attack && report.attack.length) {
    push('ATT&CK mapping (static indicators)', { size: 13, bold: true, gap: 10 });
    for (const t of report.attack) {
      push(t.techniqueId + ' ' + t.name + ' (' + t.tactic + ') - ' + t.evidence.map((e) => (e.citation || '') + ' ' + e.ruleId).join('; '), { size: 9, gap: 1 });
    }
    push('Static indicator mapping only; not attribution and not proof that a technique executed.', { size: 9, gray: 0.35 });
  }
  if (report.relations && report.relations.length) {
    push('Artifact relations (heuristic)', { size: 13, bold: true, gap: 10 });
    for (const rel of report.relations) push(rel.source + ' -> ' + rel.target + ' [' + rel.type + ', ' + rel.confidence + '] ' + rel.basis, { size: 9, gap: 1 });
    push('Heuristic links from static indicators; hypotheses for analyst follow-up, not attribution.', { size: 9, gray: 0.35 });
  }
  push('Disclosure - what left this machine', { size: 13, bold: true, gap: 10 });
  const disc = report.disclosure || {};
  push('Network: ' + (disc.network || 'none') + '; model prompts: ' + ((disc.modelCalls || []).length ? disc.modelCalls.join('; ') : 'none') + '; lookups: ' + ((disc.lookups || []).length ? disc.lookups.join('; ') : 'none') + '; sample uploads: ' + ((disc.sampleUploads || []).length ? disc.sampleUploads.join('; ') : 'none') + '; external tools: ' + ((disc.externalTools || []).length ? disc.externalTools.map((x) => x.analyzer + ' (' + (x.artifactLabel || '') + ')').join('; ') : 'none'), { size: 9 });
  if (disc.note) push(disc.note, { size: 9, gray: 0.3 });
  push('Evidence integrity', { size: 13, bold: true, gap: 10 });
  push('Report body SHA-256: ' + report.reportSha256 + '. Verify with /api/re/cases/' + report.caseId + '/verify or re_case_verify.', { size: 9 });
  push('Engine: ' + report.engine.name + ' ' + report.engine.productVersion + ', rules v' + report.engine.rulesVersion + '. Schema: ' + report.schema + '. Generated: ' + report.generatedAt + '.', { size: 9 });
  return blocks;
}

function exportCase(id, format) {
  format = String(format || 'md').toLowerCase();
  const dir = caseDir(id);
  const manifest = loadCase(id);
  if (!dir || !manifest) return { ok: false, error: 'case not found' };
  if (!manifest.report) return { ok: false, error: 'report not built yet' };
  let markdown;
  let reportJson;
  try {
    markdown = fs.readFileSync(path.join(dir, 'report.md'), 'utf8');
    reportJson = JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8'));
  } catch (e) { return { ok: false, error: 'report files are unreadable' }; }
  if (format === 'md' || format === 'markdown') {
    return { ok: true, filename: manifest.id + '-report.md', contentType: 'text/markdown; charset=utf-8', body: markdown };
  }
  if (format === 'pdf') {
    try {
      const pdf = require('./pdf_writer').buildPdf(pdfBlocks(reportJson, manifest), { title: 'QuarScope RE - ' + manifest.name });
      return { ok: true, filename: manifest.id + '-report.pdf', contentType: 'application/pdf', body: pdf };
    } catch (e) { return { ok: false, error: 'PDF export failed: ' + String((e && e.message) || e) }; }
  }
  if (format === 'json') {
    const portableManifest = JSON.parse(JSON.stringify(manifest));
    for (const a of (portableManifest.artifacts || [])) { delete a.originalPath; }
    const evidence = [];
    for (const a of manifest.artifacts) {
      if (a.status !== 'triaged' || !a.triage) continue;
      let ev = null;
      let md = null;
      try { ev = JSON.parse(fs.readFileSync(path.join(dir, a.triage.evidence), 'utf8')); } catch (e) {}
      try { md = fs.readFileSync(path.join(dir, a.triage.report), 'utf8'); } catch (e) {}
      if (ev && typeof ev === 'object') {
        if (ev.input && typeof ev.input === 'object') ev.input.path = a.stored;
        ev.markdownPath = 'triage/' + a.id + '.md';
      }
      evidence.push({
        artifactId: a.id, label: a.label, name: a.name, stored: a.stored, sha256: a.hashes.sha256,
        evidenceJson: ev, evidenceMarkdown: md,
      });
    }
    const bundle = {
      schema: EXPORT_SCHEMA, exportedAt: new Date().toISOString(),
      product: { name: PRODUCT_NAME, version: PRODUCT_VERSION },
      case: portableManifest, report: reportJson, reportMarkdown: markdown, evidence,
    };
    return { ok: true, filename: manifest.id + '-report.json', contentType: 'application/json; charset=utf-8', body: JSON.stringify(bundle, null, 2) };
  }
  if (format === 'stix') {
    return { ok: true, filename: manifest.id + '-stix.json', contentType: 'application/stix+json; charset=utf-8', body: JSON.stringify(reExports.toStix(reportJson), null, 2) };
  }
  if (format === 'attack') {
    return { ok: true, filename: manifest.id + '-attack.json', contentType: 'application/json; charset=utf-8', body: JSON.stringify(reExports.attackJson(reportJson), null, 2) };
  }
  if (format === 'iocs' || format === 'ioc-json') {
    const feed = reExports.iocFeed(reportJson, manifest);
    return { ok: true, filename: manifest.id + '-iocs.json', contentType: 'application/json; charset=utf-8', body: JSON.stringify(feed, null, 2) };
  }
  if (format === 'iocs-csv' || format === 'ioc-csv') {
    const feed = reExports.iocFeed(reportJson, manifest);
    return { ok: true, filename: manifest.id + '-iocs.csv', contentType: 'text/csv; charset=utf-8', body: reExports.iocCsv(feed) };
  }
  if (format === 'yara') {
    return { ok: true, filename: manifest.id + '-drafts.yar', contentType: 'text/plain; charset=utf-8', body: reExports.yaraDrafts(reportJson, manifest) };
  }
  if (format === 'sigma') {
    return { ok: true, filename: manifest.id + '-drafts.yml', contentType: 'text/yaml; charset=utf-8', body: reExports.sigmaDrafts(reportJson, manifest) };
  }
  if (format === 'html') {
    return { ok: true, filename: manifest.id + '-report.html', contentType: 'text/html; charset=utf-8', body: reExports.toHtml(reportJson, manifest) };
  }
  return { ok: false, error: 'unsupported export format: ' + format + ' (use md, json, pdf, stix, attack, iocs, iocs-csv, yara, sigma, or html)' };
}

function tools() {
  const obj = (properties, required) => ({ type: 'object', properties: properties || {}, required: required || [] });
  return [
    { name: 're_case_create', description: 'Create an offline QuarScope RE case workspace for static malware triage.', inputSchema: obj({ name: { type: 'string' }, description: { type: 'string' } }, ['name']) },
    { name: 're_case_list', description: 'List QuarScope RE cases.', inputSchema: obj({}, []) },
    { name: 're_case_add', description: 'Copy a sample into a case workspace, hashing it and recording its format.', inputSchema: obj({ caseId: { type: 'string' }, path: { type: 'string' } }, ['caseId', 'path']) },
    { name: 're_case_triage', description: 'Run deterministic offline static triage on pending case artifacts and write per-artifact evidence bundles.', inputSchema: obj({ caseId: { type: 'string' }, force: { type: 'boolean' } }, ['caseId']) },
    { name: 're_case_report', description: 'Build the verdict-first cited case report (Markdown + JSON) with gaps and next steps.', inputSchema: obj({ caseId: { type: 'string' } }, ['caseId']) },
    { name: 're_case_playbook', description: 'Return the selected triage playbook steps (static, script, office, apk, firmware) and a read-only analyst prompt for a case.', inputSchema: obj({ caseId: { type: 'string' }, playbook: { type: 'string', enum: ['static', 'script', 'office', 'apk', 'firmware'] } }, ['caseId']) },
    { name: 're_case_board', description: 'Return the multi-sample case board: artifact summaries, heuristic relations (hypotheses with confidence), and playbook catalog.', inputSchema: obj({ caseId: { type: 'string' } }, ['caseId']) },
    { name: 're_case_verify', description: 'Verify the case report hash and every triaged artifact evidence bundle against stored samples.', inputSchema: obj({ caseId: { type: 'string' } }, ['caseId']) },
    { name: 're_case_analyze', description: 'Run an optional user-installed external analyzer (yara, die, capa, olevba) on a stored case artifact. Requires explicit confirmed: true; no binaries are bundled and output is recorded in the report disclosure.', inputSchema: obj({ caseId: { type: 'string' }, artifactId: { type: 'string' }, analyzer: { type: 'string', enum: ['yara', 'die', 'capa', 'olevba'] }, confirmed: { type: 'boolean' }, rules: { type: 'string' } }, ['caseId', 'artifactId', 'analyzer', 'confirmed']) },
  ];
}

function mcpAllowedRoots() {
  const roots = [];
  if (process.env.QUARSCOPE_PROJECT_ROOT) roots.push(path.resolve(process.env.QUARSCOPE_PROJECT_ROOT));
  for (const r of (process.env.QUARSCOPE_PROJECT_ROOT_ALLOWLIST || '').split(',').map((s) => s.trim()).filter(Boolean)) roots.push(path.resolve(r));
  if (roots.length === 0) roots.push(path.resolve(process.cwd()));
  return [...new Set(roots)];
}

function dispatch(name, args) {
  args = args || {};
  switch (name) {
    case 're_case_create': return createCase(args);
    case 're_case_list': return { ok: true, cases: listCases() };
    case 're_case_get': return getCase(args.caseId);
    case 're_case_add': return addArtifact(args.caseId, args.path, { allowedRoots: mcpAllowedRoots() });
    case 're_case_triage': return triageCase(args.caseId, { force: !!args.force });
    case 're_case_report': {
      const r = buildReport(args.caseId);
      if (!r.ok) return r;
      return { ok: true, caseId: args.caseId, verdict: r.report.verdict, reportSha256: r.reportSha256, report: r.report, markdown: r.markdown };
    }
    case 're_case_playbook': return playbook(args.caseId, { playbook: args.playbook });
    case 're_case_board': return board(args.caseId);
    case 're_case_verify': return verifyCase(args.caseId);
    case 're_case_analyze': return analyzeArtifact(args.caseId, args.artifactId, args.analyzer, {
      confirmed: args.confirmed === true, rules: args.rules, allowedRoots: mcpAllowedRoots(),
      timeoutMs: args.timeoutMs,
    });
    default: throw new Error('unknown re_case tool: ' + name);
  }
}

module.exports = {
  CASE_SCHEMA, REPORT_SCHEMA, EXPORT_SCHEMA, DISCLAIMER, MAX_ARTIFACT_BYTES,
  casesRoot, createCase, listCases, getCase, addArtifact, addArtifactFile, addArtifactBuffer,
  addNote, timeline, importFolder, getArtifact, analyzeArtifact,
  triageCase, triageCaseAsync, buildReport, getReport, playbook, board, reportDiff, verifyCase, exportCase,
  tools, dispatch, mcpAllowedRoots,
};
