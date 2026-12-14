// scripts/candidate-test.js
// Compare a candidate GGUF on the 1660: speed, tool calling, and whether it
// follows the pipeline's intake/planner format. Stops the server when done.
// Usage: node scripts/candidate-test.js <model.gguf> <name> [port] [ctx]
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const model = process.argv[2];
const name = process.argv[3] || path.basename(model || '', '.gguf');
const port = parseInt(process.argv[4] || '8082', 10);
const ctx = parseInt(process.argv[5] || '8192', 10);
if (!model || !fs.existsSync(model)) { console.error('model not found: ' + model); process.exit(2); }

const root = path.resolve(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'data/local.json'), 'utf8'));
const outDir = path.join(root, 'data/candidates');
fs.mkdirSync(outDir, { recursive: true });
const log = path.join(outDir, name + '.log');
const errLog = path.join(outDir, name + '.err.log');
const base = 'http://127.0.0.1:' + port;

const FACTS = [
  'PROJECT FACTS (pipe-e2e):',
  '- math.js:',
  'function add(a, b) { return a + b; }',
  'module.exports = { add };',
  '- test.js:',
  "const assert = require('assert');",
  "const { add } = require('./math');",
  'assert.strictEqual(add(2, 3), 5);',
  "console.log('ok');",
  '- package.json test script: node test.js',
  'TASK: Add subtract(a, b) to math.js and assert subtract(5, 3) === 2 in test.js. Run npm test. Keep the diff minimal. Do not change add or its existing assertion.',
].join('\n');

const INTAKE = [
  'You are the intake agent for a software change. Read the project read-only.',
  'Produce a BRIEF with these sections: GOAL, IN SCOPE, OUT OF SCOPE, CONSTRAINTS, ACCEPTANCE CRITERIA (testable), RISKS/UNKNOWNS.',
  'Be skeptical: state what you could not verify. Do not plan or implement. Keep it under 500 words.',
].join('\n');

const PLANNER = [
  'You are the planner. Given the BRIEF, produce a minimal ordered plan.',
  'For each step: what changes, which files, and how it will be verified.',
  'End with STOP: the condition under which the work is done. Do not implement. Keep it under 500 words.',
].join('\n');

const BRIEF = [
  'BRIEF',
  'GOAL: Add subtract(a, b) to math.js and assert subtract(5, 3) === 2 in test.js.',
  'IN SCOPE: math.js, test.js.',
  'OUT OF SCOPE: add(), package.json.',
  'CONSTRAINTS: minimal diff; do not change the existing add assertion.',
  'ACCEPTANCE CRITERIA: npm test exits 0; subtract(5, 3) === 2; add(2, 3) === 5.',
  'RISKS/UNKNOWNS: none.',
].join('\n');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function chat(messages, maxTokens) {
  const t = Date.now();
  const r = await fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: name, messages, max_tokens: maxTokens || 96, stream: false }),
    signal: AbortSignal.timeout(180000),
  });
  const j = await r.json();
  const m = (j.choices && j.choices[0] && j.choices[0].message) || {};
  return { sec: (Date.now() - t) / 1000, gen: j.usage && j.usage.completion_tokens, content: m.content || '', reasoning: m.reasoning_content || '' };
}

(async () => {
  const args = ['-m', model, '-ngl', '99', '-c', String(ctx), '-np', '1', '-ub', '2048', '-fa', 'on',
    '--jinja', '--reasoning', 'off', '--host', '127.0.0.1', '--port', String(port), '--device', 'Vulkan0'];
  const proc = spawn(cfg.llamaBin, args, { windowsHide: true, stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(errLog, 'w')] });
  let healthy = false;
  for (let i = 0; i < 150; i++) {
    await sleep(1000);
    if (proc.exitCode !== null) break;
    try { const r = await fetch(base + '/health', { signal: AbortSignal.timeout(1500) }); if (r.ok) { healthy = true; break; } } catch (e) {}
  }
  if (!healthy) {
    let tail = '';
    try { tail = fs.readFileSync(errLog, 'utf8').split('\n').slice(-6).join('\n'); } catch (e) {}
    console.log(JSON.stringify({ name, ok: false, error: 'did not start', tail }));
    try { proc.kill(); } catch (e) {}
    process.exit(1);
  }

  const vram = execFileSync('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader'], { encoding: 'utf8' }).trim();
  const speeds = [];
  try {
    await chat([{ role: 'user', content: 'Say ok.' }], 8);
    for (let i = 0; i < 3; i++) {
      const s = await chat([{ role: 'user', content: 'Explain in one paragraph how a TCP three-way handshake works.' }], 96);
      if (s.gen) speeds.push(s.gen / s.sec);
    }
    const median = speeds.length ? speeds.slice().sort((a, b) => a - b)[Math.floor(speeds.length / 2)] : null;

    await require('../src/backends').detectBackend();
    const { runAgent } = require('../src/agent/run');
    const calls = [];
    const toolRes = await runAgent({
      model: name,
      endpoint: { type: 'llamacpp', url: base, apiKey: '' },
      messages: [{ role: 'user', content: 'Use the list_files tool on the current directory. Return only the file names.' }],
      projectRoot: path.resolve(root, '../pipe-e2e'),
      autoApprove: true,
      allowedTools: ['list_files', 'read_file'],
      maxIterations: 4,
      onEvent: (e) => { if (e.type === 'tool_call') calls.push(e.name); },
    });

    const brief = await chat([{ role: 'system', content: INTAKE }, { role: 'user', content: FACTS + '\n\nProduce the BRIEF now.' }], 700);
    const plan = await chat([{ role: 'system', content: PLANNER }, { role: 'user', content: BRIEF + '\n\nProduce the PLAN now.' }], 500);

    const sections = ['GOAL', 'IN SCOPE', 'OUT OF SCOPE', 'CONSTRAINTS', 'ACCEPTANCE', 'RISK'];
    const briefHit = sections.filter((s) => new RegExp(s.replace(' ', '\\s+'), 'i').test(brief.content));
    const checks = {
      mathJs: /math\.js/i.test(plan.content),
      testJs: /test\.js/i.test(plan.content),
      subtract: /subtract/i.test(plan.content),
      assertion53: /subtract\(\s*5\s*,\s*3\s*\)/.test(plan.content.replace(/\s+/g, ' ')),
      wrongAssertion52: /subtract\(\s*5\s*,\s*2\s*\)/.test(plan.content.replace(/\s+/g, ' ')),
      stop: /\bSTOP\b/.test(plan.content),
    };
    const result = {
      name, model, ctx, vramFreeMiB: parseInt(vram, 10), medianTokS: median ? +median.toFixed(2) : null, speeds: speeds.map((x) => +x.toFixed(2)),
      toolCalls: calls, toolOk: calls.includes('list_files'), toolSample: String((toolRes.final && toolRes.final.final) || '').replace(/\n/g, ' ').slice(0, 200),
      briefSections: briefHit, briefMissing: sections.filter((s) => !briefHit.includes(s)),
      briefText: brief.content, briefReasoning: brief.reasoning.slice(0, 200),
      planChecks: checks, planText: plan.content, planReasoning: plan.reasoning.slice(0, 200),
    };
    fs.writeFileSync(path.join(outDir, name + '.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
  } catch (e) {
    const fail = { name, ok: false, error: e.message, vram, speeds };
    fs.writeFileSync(path.join(outDir, name + '.json'), JSON.stringify(fail, null, 2));
    console.log(JSON.stringify(fail, null, 2));
  } finally {
    try { proc.kill(); } catch (e) {}
    await sleep(2000);
  }
})();
