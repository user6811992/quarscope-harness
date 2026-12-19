// scripts/make-re-sample-docs.js
// Regenerates the QuarScope RE sample report, evidence bundle, and sample case
// report/export in docs/quarscope-re/ using the current product version.
// Uses a synthetic non-executable fixture; no real malware, no network.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-re-docs-'));
process.env.QUARSCOPE_DATA_DIR = dataDir;

const ROOT = path.join(__dirname, '..');
const DOCS = path.join(ROOT, 'docs', 'quarscope-re');
const { build } = require('./make-re-demo');
const re = require('../src/re_triage');
const reCases = require('../src/re_cases');

function assertNoHostPaths(label, text) {
  for (const leak of [ROOT, dataDir, os.tmpdir()]) {
    if (leak && text.includes(leak)) throw new Error(label + ' leaked a host path: ' + leak);
  }
}

function main() {
  fs.mkdirSync(DOCS, { recursive: true });
  const fixtureDir = path.join(ROOT, 'quarscope-re', 'demo');
  fs.mkdirSync(fixtureDir, { recursive: true });
  const fixture = path.join(fixtureDir, 'suspicious-demo.exe');
  fs.writeFileSync(fixture, build());

  // 1) Standalone triage sample (portable relative input path).
  const r = re.triage(fixture);
  if (!r.ok) throw new Error(r.error || 'fixture triage failed');
  const display = Object.assign({}, r, { input: Object.assign({}, r.input, { path: 'quarscope-re/demo/suspicious-demo.exe' }) });
  const reportMd = re.toMarkdown(display);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-re-docs-out-'));
  try {
    const paths = re.writeEvidence(display, reportMd, { dir: scratch, base: 'sample' });
    const evidence = JSON.parse(fs.readFileSync(paths.json, 'utf8'));
    evidence.markdownPath = 'docs/quarscope-re/sample-report.md';
    assertNoHostPaths('sample report', reportMd);
    const evidenceText = JSON.stringify(evidence, null, 2) + '\n';
    assertNoHostPaths('sample evidence', evidenceText);
    fs.writeFileSync(path.join(DOCS, 'sample-report.md'), reportMd);
    fs.writeFileSync(path.join(DOCS, 'sample-evidence.json'), evidenceText);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }

  // 2) Sample case workspace report + sanitized JSON export.
  const created = reCases.createCase({
    name: 'Sample triage case',
    description: 'Synthetic demo sample showing the QuarScope RE case workspace, cited report, and portable export.',
  });
  if (!created.ok) throw new Error(created.error);
  const id = created.case.id;
  const added = reCases.addArtifact(id, fixture);
  if (!added.ok) throw new Error(added.error);
  const triaged = reCases.triageCase(id);
  if (!triaged.ok) throw new Error(triaged.error);
  const built = reCases.buildReport(id);
  if (!built.ok) throw new Error(built.error);
  const md = reCases.exportCase(id, 'md');
  const json = reCases.exportCase(id, 'json');
  if (!md.ok || !json.ok) throw new Error('export failed');
  assertNoHostPaths('sample case report', md.body);
  assertNoHostPaths('sample case export', json.body);
  fs.writeFileSync(path.join(DOCS, 'sample-case-report.md'), md.body);
  fs.writeFileSync(path.join(DOCS, 'sample-case-export.json'), json.body + '\n');

  console.log('fixture: ' + fixture);
  console.log('cases: ' + id);
  console.log('score: ' + r.score + ' (' + r.verdict + ')');
  console.log('wrote: sample-report.md, sample-evidence.json, sample-case-report.md, sample-case-export.json');
}

try {
  main();
} finally {
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) {}
}
