const { test } = require('node:test');
const assert = require('node:assert');

const { discover, score, words } = require('../src/tool_discovery');
const skills = require('../src/default_skills');

const mk = (name, description) => ({ type: 'function', function: { name, description: description || '' } });
const BIN = 'reverse engineer this "C:\\samples\\sample.exe"';

test('tool discovery ignores path components in the query', () => {
  assert.deepEqual(words(BIN).sort(), ['engineer', 'reverse']);
  assert.equal(score(mk('rea_cutter_command'), BIN), 0);
  assert.equal(score(mk('rea_open_jeb_project'), BIN), 0);
});

test('binary prompts expose the RE core instead of web/JEB tools', () => {
  const tools = [
    'rea_observe_web_execution', 'rea_execute_rizin_command',
    'rea_project_managed_application_graph', 'rea_open_jeb_project',
    'rea_open_binary', 'rea_binary_session', 'rea_procedure_pseudo_code',
    'rea_inspect_pe_imports', 'rea_batch_decompile', 'rea_decompile_all',
    'rea_list_documents', 'rea_project_android_application_graph',
    'rea_xrefs', 'rea_procedure_callers',
  ].map((n) => mk(n));
  const got = discover(tools, BIN, 6).map((t) => t.function.name);
  for (const need of ['rea_open_binary', 'rea_binary_session', 'rea_inspect_pe_imports', 'rea_procedure_pseudo_code']) {
    assert.ok(got.includes(need), need + ' missing from ' + got.join(','));
  }
  assert.ok(!got.includes('rea_open_jeb_project'));
  assert.ok(!got.includes('rea_observe_web_execution'));
  const wider = discover(tools, BIN, 12).map((t) => t.function.name);
  assert.ok(wider.includes('rea_xrefs'), 'xrefs missing from ' + wider.join(','));
  assert.ok(wider.includes('rea_procedure_callers'), 'callers missing from ' + wider.join(','));
});

test('non-binary queries do not get the RE core boost', () => {
  const tools = ['rea_open_binary', 'rea_observe_web_execution'].map((n) => mk(n));
  const got = discover(tools, 'summarize this web page', 1).map((t) => t.function.name);
  assert.deepEqual(got, ['rea_observe_web_execution']);
});

test('reverse-native skill wins a binary prompt', () => {
  const m = skills.match(BIN, 1);
  assert.equal(m[0] && m[0].name, 'reverse-native');
  assert.match(m[0].body, /rea_open_binary/);
  assert.match(m[0].body, /rea_procedure_pseudo_code/);
});
