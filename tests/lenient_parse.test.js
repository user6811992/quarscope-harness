const { test } = require('node:test');
const assert = require('node:assert');

const { parse, coerce } = require('../src/lenient_parse');

test('parses a Qwen/Hermes XML tool call', () => {
  const text = '<tool_call>\n<function=rea_open_binary>\n<parameter=path>\nC:\\samples\\sample.exe\n</parameter>\n</function>\n</tool_call>';
  const calls = parse(text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'rea_open_binary');
  assert.equal(calls[0].arguments.path, 'C:\\samples\\sample.exe');
});

test('coerces numeric and boolean parameters', () => {
  const text = '<function=rea_procedure_pseudo_code><parameter=max_output_bytes>200000</parameter><parameter=detail>true</parameter></function>';
  const calls = parse(text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].arguments.max_output_bytes, 200000);
  assert.equal(calls[0].arguments.detail, true);
  assert.equal(coerce('1.5'), 1.5);
});

test('ordinary prose is not a tool call', () => {
  assert.equal(parse('The imports are OSI.dll and SKE_Wrapper.dll. No call follows.').length, 0);
});
