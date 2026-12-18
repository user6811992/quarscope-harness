const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-pipe-'));
const pipeline = require('../src/pipeline');

const kind = (opts) => {
  const s = opts.messages[0].content;
  if (/intake agent/.test(s)) return 'intake';
  if (/planner/.test(s)) return 'planner';
  if (/implementer/.test(s)) return 'porter';
  if (/independent reviewer/.test(s)) return 'reviewer';
  if (/validator/.test(s)) return 'validator';
  return '?';
};

const fake = (plan) => {
  const counts = {};
  const calls = [];
  return {
    calls,
    runner: async (opts) => {
      const k = kind(opts);
      counts[k] = (counts[k] || 0) + 1;
      calls.push({ stage: k, prompt: opts.messages[1].content, allowedTools: opts.allowedTools });
      const step = plan[k](counts[k]);
      return {
        final: { final: step.text },
        toolLog: (step.tools || []).map((name) => ({ name })),
        counts,
      };
    },
  };
};

const passPlan = {
  intake: () => ({
    text: [
      'GOAL: change x',
      'IN SCOPE: src/x.js',
      'OUT OF SCOPE: unrelated files',
      'CONSTRAINTS: minimal diff',
      'ACCEPTANCE CRITERIA: tests pass',
      'RISKS/UNKNOWNS: none',
    ].join('\n'),
    tools: ['read_file'],
  }),
  planner: () => ({ text: '1. edit src/x.js\n2. npm test\nSTOP: tests pass', tools: ['read_file'] }),
  porter: () => ({ text: 'REPORT: changed src/x.js; npm test passed', tools: ['write_file', 'run_command'] }),
  reviewer: () => ({ text: '1. no findings\nVERDICT: pass', tools: ['read_file'] }),
  validator: () => ({ text: '$ npm test\nok\nVERDICT: pass', tools: ['run_command'] }),
};

test('a passing pipeline stops after one cycle and saves artifacts', async () => {
  const { runner } = fake(passPlan);
  const res = await pipeline.run({ task: 'change x', projectRoot: process.cwd(), isolate: false, runner });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.cycles, 1);
  assert.strictEqual(res.stages.length, 5); // intake, planner, porter, reviewer, validator
  for (const f of ['brief', 'plan', 'porter-1', 'reviewer-1', 'validator-1', 'summary']) {
    assert.ok(fs.existsSync(path.join(res.dir, f + '.md')), 'missing ' + f);
  }
});

test('failed review loops back with findings and can pass on cycle two', async () => {
  const plan = Object.assign({}, passPlan, {
    reviewer: (n) => (n === 1 ? { text: '1. missing test\nVERDICT: changes', tools: ['read_file'] } : { text: 'VERDICT: pass', tools: ['read_file'] }),
  });
  const { runner, calls } = fake(plan);
  const res = await pipeline.run({ task: 'change x', projectRoot: process.cwd(), isolate: false, runner });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.cycles, 2);
  const secondPorter = calls.filter((c) => c.stage === 'porter')[1];
  assert.match(secondPorter.prompt, /FINDINGS FROM THE PREVIOUS ATTEMPT/);
  assert.match(secondPorter.prompt, /missing test/);
});

test('a validator that runs nothing cannot pass', async () => {
  const plan = Object.assign({}, passPlan, {
    validator: () => ({ text: 'looks fine\nVERDICT: pass', tools: [] }),
  });
  const { runner } = fake(plan);
  const res = await pipeline.run({ task: 'change x', projectRoot: process.cwd(), isolate: false, runner, maxCycles: 2 });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.cycles, 2);
  const v = res.stages.filter((s) => s.stage === 'validator');
  assert.ok(v.every((s) => s.verdict === 'fail' && s.ranCommand === false));
});

test('a reviewer that never reads a file cannot pass', async () => {
  const plan = Object.assign({}, passPlan, {
    reviewer: () => ({ text: 'VERDICT: pass', tools: [] }),
  });
  const { runner } = fake(plan);
  const res = await pipeline.run({ task: 'change x', projectRoot: process.cwd(), isolate: false, runner, maxCycles: 1 });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.stages.find((s) => s.stage === 'reviewer').verdict, 'changes');
});

test('stages get their own tool permissions and contexts', async () => {
  const { runner, calls } = fake(passPlan);
  await pipeline.run({ task: 'change x', projectRoot: process.cwd(), isolate: false, runner });
  const intake = calls.find((c) => c.stage === 'intake');
  const porter = calls.find((c) => c.stage === 'porter');
  const reviewer = calls.find((c) => c.stage === 'reviewer');
  assert.ok(intake.allowedTools.includes('read_file'));
  assert.ok(!intake.allowedTools.includes('write_file'));
  assert.strictEqual(porter.allowedTools, undefined);
  assert.ok(!reviewer.allowedTools.includes('write_file'));
  assert.ok(!reviewer.allowedTools.includes('run_command'));
  assert.ok(calls.find((c) => c.stage === 'validator').allowedTools.includes('run_command'));
});

test('dry run exposes the five role prompts without calling a model', async () => {
  const res = await pipeline.run({ task: 'change x', projectRoot: process.cwd(), isolate: false, dryRun: true });
  assert.strictEqual(res.ok, null);
  assert.deepStrictEqual(Object.keys(res.prompts), ['intake', 'planner', 'porter', 'reviewer', 'validator']);
  assert.match(res.prompts.reviewer, /VERDICT: pass/);
  assert.strictEqual(res.dir, null);
});

test('stage models can target a different endpoint', async () => {
  const seen = {};
  const runner = async (opts) => {
    const k = kind(opts);
    seen[k] = { model: opts.model, endpoint: opts.endpoint, deniedTools: opts.deniedTools };
    const s = passPlan[k]();
    return { final: { final: s.text }, toolLog: (s.tools || []).map((name) => ({ name })) };
  };
  const endpoint = { type: 'openai', url: 'https://cloud.example', apiKey: 'sk-test' };
  await pipeline.run({
    task: 'change x', projectRoot: process.cwd(), isolate: false, runner,
    model: 'local-model',
    stageModels: { reviewer: { endpoint, model: 'cloud-model', cloud: true } },
  });
  assert.deepStrictEqual(seen.reviewer, { model: 'cloud-model', endpoint, deniedTools: ['*'] });
  assert.strictEqual(seen.porter.model, 'local-model');
  assert.strictEqual(seen.porter.endpoint, undefined);
  assert.strictEqual(seen.validator.model, 'local-model');
});

test('a missing verdict fails closed', () => {
  assert.strictEqual(pipeline.verdict('no verdict here', 'changes'), 'changes');
  assert.strictEqual(pipeline.verdict('VERDICT: pass', 'fail'), 'pass');
  assert.strictEqual(pipeline.verdict('VERDICT: fail\nmore text', 'pass'), 'fail');
});

test('an intake brief missing required sections fails closed', async () => {
  const plan = Object.assign({}, passPlan, {
    intake: () => ({ text: 'GOAL: do it\nACCEPTANCE: tests pass', tools: ['read_file'] }),
  });
  const { runner } = fake(plan);
  await assert.rejects(
    pipeline.run({ task: 'change x', projectRoot: process.cwd(), isolate: false, runner }),
    /intake brief missing sections: IN SCOPE, OUT OF SCOPE, CONSTRAINTS, RISKS/
  );
});

test('a planner without a STOP condition fails closed', async () => {
  const plan = Object.assign({}, passPlan, {
    planner: () => ({ text: '1. edit src/x.js\n2. npm test', tools: ['read_file'] }),
  });
  const { runner } = fake(plan);
  await assert.rejects(
    pipeline.run({ task: 'change x', projectRoot: process.cwd(), isolate: false, runner }),
    /planner output missing STOP condition/
  );
});
