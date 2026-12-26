const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
if (!process.env.QUARSCOPE_DATA_DIR) process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-re-analyst-'));

const reCases = require('../src/re_cases');
const ra = require('../src/re_analyst_tools');

function makeCase(name) {
  const r = reCases.createCase({ name });
  assert.equal(r.ok, true, r.error);
  return r.case.id;
}

test('re_analyst_tools expose read-only case readers', () => {
  const id = makeCase('Analyst Test');
  assert.equal(ra.invoke('re_analyst_case', { caseId: id }).ok, true);
  assert.equal(ra.invoke('re_analyst_board', { caseId: id }).ok, true);
  assert.equal(ra.invoke('re_analyst_timeline', { caseId: id }).ok, true);
  const verified = ra.invoke('re_analyst_verify', { caseId: id });
  assert.equal(typeof verified.ok, 'boolean');
  if (!verified.ok) assert.ok(Array.isArray(verified.checks) || verified.error);
  assert.equal(ra.invoke('re_analyst_report', { caseId: id }).ok, false);
  assert.match(ra.invoke('re_analyst_report', { caseId: id }).error, /report not built/);
  assert.equal(ra.invoke('re_analyst_case', {}).ok, false);
  assert.equal(ra.invoke('re_analyst_case', { caseId: '../etc' }).ok, false);
});

test('runAgent exposes only read-only RE tools and dispatches them', async () => {
  const id = makeCase('Tool Exposure');
  const backends = require('../src/backends');
  const { runAgent } = require('../src/agent/run');
  const orig = backends.backendChat;
  let capturedTools = null;
  let call = 0;
  backends.backendChat = async (req) => {
    call += 1;
    capturedTools = (req.tools || []).map((t) => t.function.name);
    if (call === 1) {
      return {
        data: {
          message: {
            content: '',
            tool_calls: [{ id: 'c1', type: 'function', function: { name: 're_analyst_case', arguments: JSON.stringify({ caseId: id }) } }],
          },
          prompt_eval_count: 5,
          eval_count: 2,
        },
      };
    }
    return { data: { message: { content: 'Case loaded.' }, prompt_eval_count: 7, eval_count: 3 } };
  };
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-re-tools-'));
  try {
    const res = await runAgent({
      model: 'test',
      messages: [{ role: 'user', content: 'summarize this case' }],
      projectRoot: project,
      reAnalyst: true,
      reCaseId: id,
      includeCoding: false,
      readOnly: true,
      approvalMode: 'read-only',
      autoSkills: false,
      maxIterations: 2,
    });
    assert.ok(capturedTools.includes('re_analyst_case'));
    assert.ok(!capturedTools.includes('read_file'));
    assert.ok(!capturedTools.includes('run_command'));
    assert.equal(res.final.final, 'Case loaded.');
    assert.ok(res.final.toolLog.some((t) => t.name === 're_analyst_case' && t.ok));
    assert.equal(res.final.tokenStats.total, 17);
  } finally {
    backends.backendChat = orig;
    fs.rmSync(project, { recursive: true, force: true });
  }
});