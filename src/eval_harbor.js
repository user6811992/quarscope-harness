// src/eval_harbor.js
// Harbor-style task adapter for deterministic golden eval tasks (Wave 3D).
// A task declares a synthetic input (text content or a built-in generator) and
// expected format/findings; the runner exercises the full QuarScope RE case
// workflow: create -> add -> triage -> report -> citations -> verify -> exports.
const fs = require('fs');
const os = require('os');
const path = require('path');

function taskFixture(task) {
  const input = task.input || {};
  if (input.generator === 'make-re-demo') return require('../scripts/make-re-demo').build();
  if (typeof input.content === 'string') return Buffer.from(input.content, 'utf8');
  if (typeof input.base64 === 'string') return Buffer.from(input.base64, 'base64');
  throw new Error('task ' + task.id + ' has no input content/base64/generator');
}

function runTask(task, opts) {
  opts = opts || {};
  const started = Date.now();
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: detail || '' });
  const cases = opts.cases || require('./re_cases');
  const expect = task.expected || {};
  let tmpDir = null;
  let caseDir = null;
  try {
    if (!task || !task.id) throw new Error('task id is required');
    const fixture = taskFixture(task);
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-harbor-'));
    const inputName = (task.input && task.input.name) || 'sample.bin';
    const fixturePath = path.join(tmpDir, inputName);
    fs.writeFileSync(fixturePath, fixture);
    const created = cases.createCase({ name: 'Harbor ' + task.id });
    if (!created.ok) throw new Error('createCase failed: ' + created.error);
    const caseId = created.case.id;
    caseDir = path.join(cases.casesRoot(), caseId);
    const added = cases.addArtifact(caseId, fixturePath);
    if (!added.ok) throw new Error('addArtifact failed: ' + added.error);
    const triaged = cases.triageCase(caseId);
    if (!triaged.ok) throw new Error('triageCase failed: ' + triaged.error);
    const built = cases.buildReport(caseId);
    if (!built.ok) throw new Error('buildReport failed: ' + built.error);
    const r = built.report;
    const row = r.artifacts[0] || {};
    add('format', row.format === expect.format, 'expected ' + expect.format + ', got ' + row.format);
    const ids = (row.findings || []).map((f) => f.id);
    const missing = (expect.findings || []).filter((id) => !ids.includes(id));
    add('findings', missing.length === 0, missing.length ? 'missing: ' + missing.join(', ') : 'matched: ' + (expect.findings || []).join(', '));
    if (expect.minScore != null) add('min-score', Number(row.score) >= Number(expect.minScore), 'score ' + row.score + ' >= ' + expect.minScore);
    if (expect.maxScore != null) add('max-score', Number(row.score) <= Number(expect.maxScore), 'score ' + row.score + ' <= ' + expect.maxScore);
    const labels = new Set((r.citations || []).map((c) => c.label));
    const ledgerIds = new Set((r.ledger || []).map((l) => l.id));
    const citationOk = (r.findings || []).every((f) => f.citation && labels.has(f.citation) && f.evidenceId && ledgerIds.has(f.evidenceId));
    add('citations', citationOk, citationOk ? 'every finding has [label] + ev_ id' : 'missing citation or ledger id');
    const verified = cases.verifyCase(caseId);
    add('verify', verified.ok === true, verified.ok ? 'case verifier passed' : JSON.stringify((verified.checks || []).filter((c) => !c.ok)));
    const noLeak = [built.markdown, JSON.stringify(r)].every((t) => !t.includes(tmpDir) && !t.includes(caseDir));
    add('no-host-paths', noLeak, noLeak ? 'no host paths in report/markdown' : 'host path leaked');
    add('disclosure', r.disclosure && r.disclosure.network === 'none' && Array.isArray(r.disclosure.externalTools) && r.disclosure.externalTools.length === 0, 'offline disclosure present');
    if (Array.isArray(task.checks)) for (const extra of task.checks) if (extra === 'stix') {
      const ex = cases.exportCase(caseId, 'stix');
      let ok = ex.ok; try { ok = ok && JSON.parse(ex.body).type === 'bundle'; } catch (e) { ok = false; }
      add('stix', ok, ok ? 'STIX bundle exported' : 'STIX export failed');
    }
    const failed = checks.filter((c) => !c.ok);
    return { id: task.id, name: task.name || task.id, ok: failed.length === 0, checks, durationMs: Date.now() - started };
  } catch (e) {
    add('error', false, String((e && e.message) || e));
    return { id: (task && task.id) || '<invalid>', name: (task && task.name) || '', ok: false, checks, durationMs: Date.now() - started };
  } finally {
    try { if (caseDir) fs.rmSync(caseDir, { recursive: true, force: true }); } catch (e) {}
    try { if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  }
}

function loadSuite(filePath) {
  const set = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!set || set.schema !== 'quarscope.harbor-tasks/1' || !Array.isArray(set.tasks)) throw new Error('invalid Harbor task set');
  return set;
}

function runSuite(filePath, opts) {
  const set = loadSuite(filePath);
  const tasks = set.tasks.map((t) => runTask(t, opts));
  const passed = tasks.filter((t) => t.ok).length;
  return { schema: set.schema, name: set.name || path.basename(filePath), total: tasks.length, passed, failed: tasks.length - passed, ok: passed === tasks.length, tasks };
}

module.exports = { runTask, runSuite, loadSuite, taskFixture };
