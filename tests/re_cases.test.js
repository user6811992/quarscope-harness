// tests/re_cases.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-re-cases-'));
process.env.QUARSCOPE_DATA_DIR = dataDir;
const cases = require('../src/re_cases');
const { canonicalReportBody, sha256 } = require('../src/re_triage_verify');

function suspiciousSample() {
  const header = Buffer.alloc(0x58);
  header.write('MZ', 0);
  header.writeUInt32LE(0x40, 0x3c);
  header.write('PE\u0000\u0000', 0x40, 'latin1');
  const strings = Buffer.from([
    'http://evil.example/gate.php',
    'schtasks /create /tn Updater /tr C:\\Users\\Public\\drop.exe',
    'C:\\Windows\\Temp\\drop.exe',
    'powershell -enc SQBFAFgA',
  ].join('\n'));
  return Buffer.concat([header, Buffer.from('\n'), strings]);
}

function reportFiles(dir) {
  return {
    md: path.join(dir, 'report.md'),
    json: path.join(dir, 'report.json'),
    evidence: path.join(dir, 'triage', 'a1.json'),
    artifactMd: path.join(dir, 'triage', 'a1.md'),
  };
}

test('case workspace: create, list, get and reopen from disk', () => {
  const created = cases.createCase({ name: 'Invoice lure 2026-12', description: 'Email attachment triage' });
  assert.equal(created.ok, true);
  const id = created.case.id;
  assert.match(id, /^invoice-lure-2026-12-[a-f0-9]{6}$/);
  assert.equal(created.case.schema, 'quarscope.re-case/1');
  assert.equal(created.case.product.name, 'QuarScope RE');
  assert.match(created.case.product.version, /^\d+\.\d+\.\d+/);
  assert.equal(created.case.status, 'open');

  const list = cases.listCases();
  assert.ok(list.some((c) => c.id === id && c.artifactCount === 0));
  assert.equal(cases.createCase({ name: '   ' }).ok, false);
  assert.equal(cases.getCase('../../../etc').ok, false);
  assert.equal(cases.getCase('not-a-real-case').ok, false);

  delete require.cache[require.resolve('../src/re_cases')];
  const reopened = require('../src/re_cases');
  const got = reopened.getCase(id);
  assert.equal(got.ok, true);
  assert.equal(got.case.name, 'Invoice lure 2026-12');
  assert.equal(fs.existsSync(path.join(cases.casesRoot(), id, 'case.json')), true);
  fs.rmSync(path.join(cases.casesRoot(), id), { recursive: true, force: true });
});

test('case artifacts: copy, hash, format, duplicate and traversal guards', () => {
  const created = cases.createCase({ name: 'Artifact case' });
  const id = created.case.id;
  const dir = path.join(cases.casesRoot(), id);
  const samplePath = path.join(dataDir, 'drop.exe');
  const sample = suspiciousSample();
  fs.writeFileSync(samplePath, sample);

  const added = cases.addArtifact(id, samplePath);
  assert.equal(added.ok, true);
  assert.equal(added.duplicate, false);
  assert.equal(added.artifact.label, 'A1');
  assert.equal(added.artifact.format, 'PE');
  assert.equal(added.artifact.hashes.sha256, crypto.createHash('sha256').update(sample).digest('hex'));
  assert.equal(added.artifact.originalPath, undefined);
  assert.equal('originalPath' in JSON.parse(fs.readFileSync(path.join(dir, 'case.json'), 'utf8')).artifacts[0], false);
  assert.equal(fs.existsSync(path.join(dir, added.artifact.stored)), true);

  const dupe = cases.addArtifact(id, samplePath);
  assert.equal(dupe.ok, true);
  assert.equal(dupe.duplicate, true);
  assert.equal(dupe.artifact.id, 'a1');

  const bufAdded = cases.addArtifactBuffer(id, '../../notes.txt', Buffer.from('plain text sample'));
  assert.equal(bufAdded.ok, true);
  assert.equal(bufAdded.artifact.label, 'A2');
  assert.equal(bufAdded.artifact.name, 'notes.txt');
  assert.equal(path.dirname(path.resolve(dir, bufAdded.artifact.stored)), path.join(dir, 'samples'));

  assert.equal(cases.addArtifact('../../escape', samplePath).ok, false);
  assert.equal(cases.addArtifact(id, path.join(dataDir, 'missing.bin')).ok, false);
  assert.equal(cases.addArtifact(id, '').ok, false);

  const otherRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-other-root-'));
  try {
    const blocked = cases.addArtifact(id, samplePath, { allowedRoots: [otherRoot] });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'outside_roots');
    const allowed = cases.addArtifact(id, samplePath, { allowedRoots: [dataDir] });
    assert.equal(allowed.ok, true);
    assert.equal(allowed.duplicate, true);
  } finally { fs.rmSync(otherRoot, { recursive: true, force: true }); }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('triage pass writes per-artifact evidence and report verifier roundtrips', () => {
  const created = cases.createCase({ name: 'Triage case' });
  const id = created.case.id;
  const dir = path.join(cases.casesRoot(), id);
  const samplePath = path.join(dataDir, 'lure.exe');
  fs.writeFileSync(samplePath, suspiciousSample());
  const added = cases.addArtifact(id, samplePath);
  assert.equal(added.ok, true);

  const first = cases.triageCase(id);
  assert.equal(first.ok, true);
  assert.equal(first.results.length, 1);
  assert.equal(first.results[0].ok, true);
  assert.equal(first.case.status, 'triaged');
  const again = cases.triageCase(id);
  assert.equal(again.ok, true);
  assert.deepEqual(again.results, []);

  const files = reportFiles(dir);
  assert.equal(fs.existsSync(files.evidence), true);
  assert.equal(fs.existsSync(files.artifactMd), true);
  const ev = JSON.parse(fs.readFileSync(files.evidence, 'utf8'));
  assert.equal(ev.schema, 'quarscope.re-triage/1');
  assert.equal(ev.input.path, added.artifact.stored);
  assert.equal(ev.markdownPath, 'triage/a1.md');
  assert.equal(JSON.stringify(ev).includes(dataDir), false, 'case evidence must not contain host paths');
  assert.equal(fs.readFileSync(files.artifactMd, 'utf8').includes(dataDir), false, 'per-artifact report must not contain host paths');
  assert.ok(ev.findings.some((f) => f.id === 'PE-NO-IMPORTS'));
  assert.ok(ev.findings.some((f) => f.id === 'STR-PERSIST'));
  assert.ok(ev.findings.some((f) => f.id === 'IOC-URL'));

  const built = cases.buildReport(id);
  assert.equal(built.ok, true);
  assert.equal(built.report.schema, 'quarscope.re-case-report/1');
  assert.equal(built.report.verdict.score, built.report.artifacts[0].score);
  assert.equal(built.report.verdict.label, built.report.artifacts[0].verdict);
  assert.equal(built.report.reportSha256, sha256(canonicalReportBody(built.markdown)));
  assert.match(built.markdown, /## Verdict/);
  assert.match(built.markdown, /Not a malware verdict/);
  assert.match(built.markdown, /## Evidence integrity/);
  assert.equal(built.markdown.includes(dataDir), false, 'case report must not contain host paths');
  assert.equal(JSON.parse(fs.readFileSync(files.json, 'utf8')).reportSha256, built.reportSha256);

  const verified = cases.verifyCase(id);
  assert.equal(verified.ok, true, JSON.stringify(verified.checks));
  assert.ok(verified.checks.some((c) => c.name === 'report-hash' && c.ok));
  assert.ok(verified.checks.some((c) => c.name === 'artifact:a1' && c.ok));

  // Tampered per-artifact evidence fails verification.
  const originalEvidenceMd = fs.readFileSync(files.artifactMd, 'utf8');
  fs.writeFileSync(files.artifactMd, originalEvidenceMd.replace('## Findings', '## Findings\n\nTampered'));
  assert.equal(cases.verifyCase(id).ok, false);
  fs.writeFileSync(files.artifactMd, originalEvidenceMd);
  assert.equal(cases.verifyCase(id).ok, true);

  // Tampered case report fails verification.
  const originalReport = fs.readFileSync(files.md, 'utf8');
  fs.writeFileSync(files.md, originalReport.replace('## Verdict', '## Verdict\n\nTampered'));
  const badReport = cases.verifyCase(id);
  assert.equal(badReport.ok, false);
  assert.ok(badReport.checks.some((c) => c.name === 'report-hash' && c.ok === false));
  fs.writeFileSync(files.md, originalReport);

  // Tampered stored sample fails input hash verification.
  fs.appendFileSync(path.join(dir, added.artifact.stored), 'x');
  assert.equal(cases.verifyCase(id).ok, false);

  // Export formats.
  const md = cases.exportCase(id, 'md');
  assert.equal(md.ok, true);
  assert.match(md.filename, /-report\.md$/);
  assert.match(md.body, /# Case report/);
  const bundle = cases.exportCase(id, 'json');
  assert.equal(bundle.ok, true);
  assert.equal(bundle.body.includes(dataDir), false, 'export bundle must not leak absolute host paths');
  assert.equal(md.body.includes(dataDir), false);
  const parsed = JSON.parse(bundle.body);
  assert.equal(parsed.schema, 'quarscope.re-case-export/1');
  assert.equal(parsed.evidence.length, 1);
  assert.equal(parsed.case.artifacts[0].originalPath, undefined);
  assert.equal(parsed.evidence[0].evidenceJson.input.path, parsed.evidence[0].stored);
  assert.equal(parsed.evidence[0].evidenceJson.markdownPath, 'triage/a1.md');
  assert.equal(parsed.evidence[0].evidenceMarkdown.includes(dataDir), false);
  assert.equal(parsed.evidence[0].evidenceJson.schema, 'quarscope.re-triage/1');
  assert.equal(parsed.report.caseId, id);
  assert.equal(cases.exportCase(id, 'xml').ok, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('cited report covers every finding, records gaps, and playbook cites evidence', () => {
  const created = cases.createCase({ name: 'Cited report case' });
  const id = created.case.id;
  const dir = path.join(cases.casesRoot(), id);
  const samplePath = path.join(dataDir, 'cited.exe');
  fs.writeFileSync(samplePath, suspiciousSample());
  cases.addArtifact(id, samplePath);
  cases.triageCase(id);
  cases.addArtifactBuffer(id, 'pending.txt', Buffer.from('not triaged yet'));
  const built = cases.buildReport(id);
  assert.equal(built.ok, true);
  const report = built.report;
  assert.equal(report.artifacts.length, 2);
  assert.equal(report.verdict.highestArtifact, 'A1');

  // Every finding carries a citation that resolves to an existing artifact entry.
  assert.ok(report.findings.length >= 3);
  const citationLabels = new Set(report.citations.map((c) => c.label));
  for (const f of report.findings) {
    assert.equal(f.citation, '[A1]');
    assert.ok(citationLabels.has(f.citation), 'missing citation entry for ' + f.citation);
  }
  for (const c of report.citations) {
    assert.equal(fs.existsSync(path.join(dir, c.evidence)), true, c.evidence);
    assert.equal(fs.existsSync(path.join(dir, c.report)), true, c.report);
    assert.equal(c.reportSha256.length, 64);
  }

  // Markdown: every finding bullet in artifact sections ends with a citation.
  const lines = built.markdown.split('\n');
  const findingLines = lines.filter((l) => /^- \*\*(HIGH|MEDIUM|LOW|INFO)\*\* `/.test(l));
  assert.ok(findingLines.length >= 3);
  for (const line of findingLines) assert.match(line, /\[A1\]$/);
  for (const m of built.markdown.matchAll(/\[A\d+\]/g)) assert.ok(citationLabels.has(m[0]), 'unresolved citation ' + m[0]);

  // Pending artifact appears as a gap and in next steps.
  assert.ok(report.gaps.some((g) => g.label === 'A2' && /not triaged/.test(g.reason)));
  assert.match(built.markdown, /\*\*A2 \(pending\.txt\):\*\* not triaged yet/);
  assert.ok(report.gaps.some((g) => g.general && /Static heuristics only/.test(g.reason)));
  assert.ok(report.gaps.some((g) => g.general && /does not prove the sample is safe/.test(g.reason)));

  const stepIds = report.nextSteps.map((s) => s.id);
  assert.ok(stepIds.includes('complete-triage'));
  assert.ok(stepIds.includes('preserve-evidence'));
  assert.ok(stepIds.includes('network-indicators'));
  assert.ok(stepIds.includes('host-behavior'));
  assert.ok(stepIds.includes('correlate'));
  for (const step of report.nextSteps) {
    for (const c of step.citations) assert.ok(/^\[A\d+\]$/.test(c));
  }

  const pb = cases.playbook(id);
  assert.equal(pb.ok, true);
  assert.equal(pb.readOnly, true);
  assert.ok(pb.steps.length >= 3);
  assert.match(pb.prompt, /Work read-only/);
  assert.match(pb.prompt, new RegExp(id));
  assert.match(pb.prompt, /\[A1\]/);

  // Adding an artifact after a report invalidates the report.
  const added = cases.addArtifactBuffer(id, 'late.bin', Buffer.from('late'));
  assert.equal(added.ok, true);
  assert.equal(added.case.report, null);
  assert.equal(fs.existsSync(path.join(dir, 'report.md')), false);
  assert.equal(cases.exportCase(id, 'md').ok, false);
  assert.equal(cases.getReport(id).ok, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('workspace 3A: notes, timeline, folder import, artifact viewer, PDF export and stale notice', () => {
  const created = cases.createCase({ name: 'Workspace 3A case' });
  const id = created.case.id;
  const dir = path.join(cases.casesRoot(), id);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-folder-'));
  try {
    fs.writeFileSync(path.join(folder, 'a.exe'), suspiciousSample());
    fs.mkdirSync(path.join(folder, 'sub'));
    fs.writeFileSync(path.join(folder, 'sub', 'b.txt'), 'plain text');
    fs.writeFileSync(path.join(folder, 'readme.md'), '# notes');
    const imp = cases.importFolder(id, folder);
    assert.equal(imp.ok, true);
    assert.equal(imp.added.length, 3);
    assert.equal(imp.case.artifacts.length, 3);
    const imp2 = cases.importFolder(id, folder);
    assert.equal(imp2.ok, true);
    assert.equal(imp2.added.length, 0);
    assert.equal(imp2.duplicates.length, 3);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-outside-folder-'));
    try {
      const blocked = cases.importFolder(id, outside, { allowedRoots: [folder] });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.code, 'outside_roots');
    } finally { fs.rmSync(outside, { recursive: true, force: true }); }

    const note = cases.addNote(id, '  analyst note  ');
    assert.equal(note.ok, true);
    assert.equal(note.note.text, 'analyst note');
    assert.equal(note.case.notes.length, 1);
    assert.equal(cases.addNote(id, '   ').ok, false);

    const triaged = cases.triageCase(id);
    assert.equal(triaged.ok, true);
    const built = cases.buildReport(id);
    assert.equal(built.ok, true);
    assert.equal(built.case.reportStale, false);

    const tl = cases.timeline(id);
    assert.equal(tl.ok, true);
    const types = tl.events.map((e) => e.type);
    for (const t of ['case-created', 'note', 'artifact-added', 'artifact-triaged', 'report-built']) assert.ok(types.includes(t), 'missing timeline event ' + t);
    assert.ok(tl.events.some((e) => e.text.includes('analyst note')));

    const art = cases.getArtifact(id, 'A1');
    assert.equal(art.ok, true);
    assert.ok(art.evidence && art.evidence.schema === 'quarscope.re-triage/1');
    assert.ok(art.markdown && art.markdown.includes('Static triage'));
    assert.equal(art.evidence.input.path, 'samples/' + art.artifact.id + '-' + art.artifact.name);
    assert.equal(cases.getArtifact(id, 'a99').ok, false);

    const pdf = cases.exportCase(id, 'pdf');
    assert.equal(pdf.ok, true);
    assert.equal(pdf.contentType, 'application/pdf');
    assert.match(pdf.filename, /-report\.pdf$/);
    assert.ok(Buffer.isBuffer(pdf.body));
    assert.equal(pdf.body.slice(0, 8).toString('latin1'), '%PDF-1.4');
    const pdfText = pdf.body.toString('latin1');
    assert.ok(pdfText.includes('Case report'));
    assert.ok(pdfText.includes(built.reportSha256));
    assert.equal(pdfText.includes(dataDir), false);

    // Adding an artifact after a report marks it stale and clears the old report.
    const late = cases.addArtifactBuffer(id, 'late.bin', Buffer.from('late'));
    assert.equal(late.ok, true);
    assert.equal(late.case.report, null);
    assert.equal(late.case.reportStale, true);
    assert.equal(cases.timeline(id).reportStale, true);
    assert.equal(cases.exportCase(id, 'pdf').ok, false);
    const rebuilt = cases.buildReport(id);
    assert.equal(rebuilt.ok, true);
    assert.equal(rebuilt.case.reportStale, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('case MCP tools are registered and fail cleanly on bad arguments', async () => {
  const mcp = require('../src/mcp_server');
  const names = mcp.toolsList().map((t) => t.name);
  for (const n of ['re_case_create', 're_case_list', 're_case_add', 're_case_triage', 're_case_report', 're_case_playbook', 're_case_board', 're_case_verify', 're_case_analyze']) {
    assert.ok(names.includes(n), 'missing MCP tool ' + n);
  }
  const bad = await mcp.callTool('re_case_create', {});
  assert.equal(bad.isError, true);
  const list = await mcp.callTool('re_case_list', {});
  assert.equal(list.isError, false);
  assert.ok(Array.isArray(JSON.parse(list.content[0].text).cases));
  const created = await mcp.callTool('re_case_create', { name: 'MCP analyze gate' });
  assert.equal(created.isError, false);
  const caseId = JSON.parse(created.content[0].text).case.id;
  const fixture = path.join(dataDir, 'mcp-analyze.bin');
  fs.writeFileSync(fixture, 'MZ fixture');
  const prevAllow = process.env.QUARSCOPE_PROJECT_ROOT_ALLOWLIST;
  process.env.QUARSCOPE_PROJECT_ROOT_ALLOWLIST = dataDir;
  try {
    const added = await mcp.callTool('re_case_add', { caseId, path: fixture });
    assert.equal(added.isError, false);
    // Paths outside the configured roots must be rejected by the MCP surface.
    const outside = path.join(os.tmpdir(), 'mcp-outside-' + Date.now() + '.bin');
    fs.writeFileSync(outside, 'outside');
    const rejected = await mcp.callTool('re_case_add', { caseId, path: outside });
    assert.equal(rejected.isError, true);
    try { fs.unlinkSync(outside); } catch (e) {}
  } finally {
    if (prevAllow === undefined) delete process.env.QUARSCOPE_PROJECT_ROOT_ALLOWLIST;
    else process.env.QUARSCOPE_PROJECT_ROOT_ALLOWLIST = prevAllow;
  }
  const prevAdmin = process.env.QUARSCOPE_MCP_ALLOW_ADMIN;
  process.env.QUARSCOPE_MCP_ALLOW_ADMIN = 'true';
  try {
    const denied = await mcp.callTool('re_case_analyze', { caseId, artifactId: 'A1', analyzer: 'die' });
    assert.equal(denied.isError, true);
    assert.equal(JSON.parse(denied.content[0].text).code, 'CONFIRMATION_REQUIRED');
  } finally {
    if (prevAdmin === undefined) delete process.env.QUARSCOPE_MCP_ALLOW_ADMIN;
    else process.env.QUARSCOPE_MCP_ALLOW_ADMIN = prevAdmin;
  }
  const board = await mcp.callTool('re_case_board', { caseId });
  assert.equal(board.isError, false);
  assert.ok(Array.isArray(JSON.parse(board.content[0].text).artifacts));
  const pb = await mcp.callTool('re_case_playbook', { caseId, playbook: 'office' });
  assert.equal(pb.isError, false);
  assert.equal(JSON.parse(pb.content[0].text).playbook, 'office');
});
