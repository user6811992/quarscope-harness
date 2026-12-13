const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-pjob-'));
const job = require('../src/pipeline_job');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasGit = (() => { try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; } catch (e) { return false; } })();
const git = (dir, args) => execFileSync('git', ['-C', dir].concat(args), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const kind = (opts) => {
  const s = opts.messages[0].content;
  if (/intake agent/.test(s)) return 'intake';
  if (/planner/.test(s)) return 'planner';
  if (/implementer/.test(s)) return 'porter';
  if (/independent reviewer/.test(s)) return 'reviewer';
  if (/validator/.test(s)) return 'validator';
  return '?';
};
const okStage = (name) => {
  if (name === 'reviewer') return { text: 'VERDICT: pass', tools: ['read_file'] };
  if (name === 'validator') return { text: 'VERDICT: pass', tools: ['run_command'] };
  if (name === 'intake') return {
    text: [
      'GOAL: do a thing',
      'IN SCOPE: the project',
      'OUT OF SCOPE: unrelated files',
      'CONSTRAINTS: minimal diff',
      'ACCEPTANCE CRITERIA: tests pass',
      'RISKS/UNKNOWNS: none',
    ].join('\n'),
    tools: ['read_file'],
  };
  if (name === 'planner') return { text: '1. edit\n2. test\nSTOP: tests pass', tools: ['read_file'] };
  return { text: name.toUpperCase() + ' text', tools: ['read_file'] };
};

test('a detached run reaches pass and persists state', async () => {
  const runner = async (opts) => {
    const k = kind(opts);
    const s = okStage(k);
    return { final: { final: s.text }, toolLog: s.tools.map((name) => ({ name })) };
  };
  job.start({ task: 'do a thing', root: process.cwd(), isolate: false, runner, autoApprove: true });
  const res = await job.whenDone();
  assert.ok(res);
  const st = job.status();
  assert.strictEqual(st.status, 'pass');
  assert.strictEqual(st.cycles, 1);
  assert.ok(st.stages.some((s) => s.stage === 'validator' && s.verdict === 'pass'));
  assert.ok(st.artifacts.length > 0);
  assert.ok(fs.existsSync(path.join(process.env.QUARSCOPE_DATA_DIR, 'pipeline.json')));
});

test('only one pipeline runs at a time', async () => {
  const runner = async (opts) => {
    const k = kind(opts);
    if (k === 'porter') await sleep(60);
    const s = okStage(k);
    return { final: { final: s.text }, toolLog: s.tools.map((name) => ({ name })) };
  };
  job.start({ task: 'first', root: process.cwd(), isolate: false, runner, autoApprove: true });
  assert.throws(() => job.start({ task: 'second', root: process.cwd(), isolate: false, runner, autoApprove: true }), /already running/);
  await job.whenDone();
});

test('a porter tool waits for the UI decision', async () => {
  let decisions = [];
  const runner = async (opts) => {
    const k = kind(opts);
    if (k === 'porter') {
      decisions.push(await opts.approvalHandler('write_file', { path: 'a.txt', content: 'x' }));
    }
    const s = okStage(k);
    return { final: { final: s.text }, toolLog: s.tools.map((name) => ({ name })) };
  };
  job.start({ task: 'write x', root: process.cwd(), isolate: false, runner });
  let st = null;
  for (let i = 0; i < 200; i++) {
    st = job.status();
    if (st.pendingApprovals && st.pendingApprovals.length) break;
    await sleep(10);
  }
  assert.strictEqual(st.pendingApprovals.length, 1);
  assert.strictEqual(st.pendingApprovals[0].name, 'write_file');
  const r = job.approve(st.pendingApprovals[0].id, true);
  assert.strictEqual(r.allowed, true);
  await job.whenDone();
  assert.deepStrictEqual(decisions, [true]);
  assert.strictEqual(job.status().status, 'pass');
  assert.strictEqual(job.status().pendingApprovals.length, 0);
});

test('a failed review keeps per-cycle stage history', async () => {
  let reviews = 0;
  const runner = async (opts) => {
    const k = kind(opts);
    if (k === 'reviewer') {
      reviews += 1;
      return { final: { final: reviews === 1 ? 'VERDICT: changes' : 'VERDICT: pass' }, toolLog: [{ name: 'read_file' }] };
    }
    if (k === 'validator') {
      return { final: { final: reviews === 1 ? 'VERDICT: fail' : 'VERDICT: pass' }, toolLog: [{ name: 'run_command' }] };
    }
    const s = okStage(k);
    return { final: { final: s.text }, toolLog: s.tools.map((name) => ({ name })) };
  };
  job.start({ task: 'loop twice', root: process.cwd(), isolate: false, runner, autoApprove: true, cycles: 2 });
  await job.whenDone();
  const st = job.status();
  assert.strictEqual(st.status, 'pass');
  assert.strictEqual(st.cycles, 2);
  assert.ok(st.stages.every((s) => s.status), 'every stage keeps a status: ' + JSON.stringify(st.stages));
  const p1 = st.stages.find((s) => s.stage === 'porter' && (s.cycle || 1) === 1);
  const p2 = st.stages.find((s) => s.stage === 'porter' && s.cycle === 2);
  assert.deepStrictEqual([p1 && p1.status, p2 && p2.status], ['done', 'done']);
  assert.strictEqual(st.stages.find((s) => s.stage === 'reviewer' && (s.cycle || 1) === 1).verdict, 'changes');
  assert.strictEqual(st.stages.find((s) => s.stage === 'validator' && (s.cycle || 1) === 1).verdict, 'fail');
  assert.strictEqual(st.stages.find((s) => s.stage === 'validator' && s.cycle === 2).verdict, 'pass');
});

test('a git run keeps the diff patch in the artifact list', { skip: !hasGit }, async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-pjob-repo-'));
  git(repo, ['init', '-q']);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'base\n');
  git(repo, ['add', '-A']);
  git(repo, ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-qm', 'base']);
  const runner = async (opts) => {
    const k = kind(opts);
    if (k === 'porter') fs.writeFileSync(path.join(opts.projectRoot, 'a.txt'), 'changed\n');
    const s = okStage(k);
    return { final: { final: s.text }, toolLog: s.tools.map((name) => ({ name })) };
  };
  try {
    job.start({ task: 'change a.txt', root: repo, runner, autoApprove: true, isolate: true });
    await job.whenDone();
    const st = job.status();
    assert.strictEqual(st.status, 'pass');
    assert.ok(st.worktree && st.branch);
    assert.ok(st.artifacts.some((f) => /diff-1\.patch$/.test(f)), 'diff kept: ' + st.artifacts.join(','));
  } finally {
    const st = job.status();
    if (st && st.worktree) { try { git(repo, ['worktree', 'remove', '--force', st.worktree]); } catch (e) {} }
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('stop aborts the run and denies its approval', async () => {
  let decision = null;
  const runner = async (opts) => {
    const k = kind(opts);
    if (k === 'porter') {
      decision = await opts.approvalHandler('write_file', { path: 'b.txt' });
      if (opts.signal && opts.signal.aborted) {
        const e = new Error('aborted by user');
        e.name = 'AbortError';
        throw e;
      }
    }
    const s = okStage(k);
    return { final: { final: s.text }, toolLog: s.tools.map((name) => ({ name })) };
  };
  job.start({ task: 'write b', root: process.cwd(), isolate: false, runner });
  let st = null;
  for (let i = 0; i < 200; i++) {
    st = job.status();
    if (st.pendingApprovals && st.pendingApprovals.length) break;
    await sleep(10);
  }
  assert.strictEqual(st.pendingApprovals.length, 1);
  job.stop();
  await job.whenDone();
  assert.strictEqual(decision, false);
  assert.strictEqual(job.status().status, 'stopped');
  assert.ok(job.status().artifacts.length >= 2, 'mid-run artifacts are listed after stop');
});
