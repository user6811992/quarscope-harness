const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-iso-data-'));
const pipeline = require('../src/pipeline');

const hasGit = (() => { try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; } catch (e) { return false; } })();
const git = (dir, args) => execFileSync('git', ['-C', dir].concat(args), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-iso-repo-'));
  git(dir, ['init', '-q']);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'base\n');
  git(dir, ['add', '-A']);
  git(dir, ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-qm', 'base']);
  return dir;
}

const kind = (opts) => {
  const s = opts.messages[0].content;
  if (/intake agent/.test(s)) return 'intake';
  if (/planner/.test(s)) return 'planner';
  if (/implementer/.test(s)) return 'porter';
  if (/independent reviewer/.test(s)) return 'reviewer';
  if (/validator/.test(s)) return 'validator';
  return '?';
};

const BRIEF = [
  'GOAL: change a.txt',
  'IN SCOPE: a.txt',
  'OUT OF SCOPE: other files',
  'CONSTRAINTS: minimal diff',
  'ACCEPTANCE CRITERIA: a.txt changes',
  'RISKS/UNKNOWNS: none',
].join('\n');
const PLAN = '1. edit a.txt\n2. run the check\nSTOP: a.txt changed';

function runnerFor(write) {
  return async (opts) => {
    const k = kind(opts);
    if (k === 'porter' && write) write(opts.projectRoot);
    let text = k.toUpperCase();
    let tools = ['read_file'];
    if (k === 'intake') text = BRIEF;
    if (k === 'planner') text = PLAN;
    if (k === 'reviewer') text = 'VERDICT: pass';
    if (k === 'validator') { text = 'VERDICT: pass'; tools = ['run_command']; }
    return { final: { final: text }, toolLog: tools.map((name) => ({ name })) };
  };
}

test('a git project runs in a worktree and the main tree stays untouched', { skip: !hasGit }, async () => {
  const repo = makeRepo();
  fs.writeFileSync(path.join(repo, '.env'), 'SECRET=1\n');
  fs.mkdirSync(path.join(repo, 'config'));
  fs.writeFileSync(path.join(repo, 'config', 'settings.json'), '{"k":1}\n');
  fs.writeFileSync(path.join(repo, 'config', 'big.bin'), Buffer.alloc(6 * 1024 * 1024));
  fs.writeFileSync(path.join(process.env.QUARSCOPE_DATA_DIR, 'local.json'), JSON.stringify({ worktreeCopy: ['config'] }));
  const res = await pipeline.run({
    task: 'change a.txt', projectRoot: repo, isolate: true,
    runner: runnerFor((root) => fs.writeFileSync(path.join(root, 'a.txt'), 'changed\n')),
  });
  try {
    assert.strictEqual(res.ok, true);
    assert.ok(res.worktree && fs.existsSync(res.worktree), 'worktree exists');
    assert.ok(res.branch.startsWith('pipeline/pl_'));
    assert.strictEqual(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'base\n', 'main tree is untouched');
    assert.strictEqual(fs.readFileSync(path.join(res.worktree, 'a.txt'), 'utf8'), 'changed\n', 'worktree has the change');
    assert.strictEqual(fs.readFileSync(path.join(res.worktree, '.env'), 'utf8').replace(/\r\n/g, '\n'), 'SECRET=1\n', 'env file copied');
    fs.writeFileSync(path.join(res.worktree, '.env'), 'CHANGED\n');
    assert.strictEqual(fs.readFileSync(path.join(repo, '.env'), 'utf8').replace(/\r\n/g, '\n'), 'SECRET=1\n', 'env copy is isolated');
    assert.strictEqual(fs.readFileSync(path.join(res.worktree, 'config', 'settings.json'), 'utf8'), '{"k":1}\n', 'configured directory copied');
    assert.strictEqual(fs.existsSync(path.join(res.worktree, 'config', 'big.bin')), false, 'oversized file skipped');
    assert.ok(res.worktreeSkipped >= 1, 'skipped files reported');
    assert.ok(res.commit, 'passing run commits on the branch');
    assert.match(git(repo, ['log', '-1', '--format=%s', res.branch]), /^pipeline: /);
    const diff = res.artifacts.find((f) => /diff-1\.patch$/.test(f));
    assert.ok(diff && fs.readFileSync(diff, 'utf8').includes('changed'), 'diff artifact recorded');
    assert.match(res.summary, /Worktree:/);
  } finally {
    try { git(repo, ['worktree', 'remove', '--force', res.worktree]); } catch (e) {}
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('a non-git project runs in place', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-iso-plain-'));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'base\n');
  const res = await pipeline.run({
    task: 'change a.txt', projectRoot: dir, isolate: true,
    runner: runnerFor((root) => fs.writeFileSync(path.join(root, 'a.txt'), 'changed\n')),
  });
  try {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.worktree, null);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'changed\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a cloud reviewer sees the diff and gets no tools', { skip: !hasGit }, async () => {
  const repo = makeRepo();
  let seen = null;
  const runner = async (opts) => {
    const k = kind(opts);
    if (k === 'porter') fs.writeFileSync(path.join(opts.projectRoot, 'a.txt'), 'changed\n');
    if (k === 'reviewer') {
      seen = { allowed: opts.allowedTools, denied: opts.deniedTools, system: opts.messages[0].content, user: opts.messages[1].content };
      return { final: { final: 'VERDICT: pass' }, toolLog: [] };
    }
    const text = k === 'intake' ? BRIEF : (k === 'planner' ? PLAN : (k === 'validator' ? 'VERDICT: pass' : k.toUpperCase()));
    const tools = k === 'validator' ? ['run_command'] : ['read_file'];
    return { final: { final: text }, toolLog: tools.map((name) => ({ name })) };
  };
  const res = await pipeline.run({
    task: 'change a.txt', projectRoot: repo, isolate: true, runner,
    stageModels: { reviewer: { endpoint: { type: 'openai', url: 'https://cloud.example' }, model: 'r', cloud: true } },
  });
  try {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(seen.allowed, undefined);
    assert.deepStrictEqual(seen.denied, ['*']);
    assert.match(seen.system, /no tools/);
    assert.match(seen.user, /DIFF:/);
    assert.match(seen.user, /changed/);
  } finally {
    try { git(repo, ['worktree', 'remove', '--force', res.worktree]); } catch (e) {}
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('isolate=false keeps the in-place behavior on a git repo', { skip: !hasGit }, async () => {
  const repo = makeRepo();
  const res = await pipeline.run({
    task: 'change a.txt', projectRoot: repo, isolate: false,
    runner: runnerFor((root) => fs.writeFileSync(path.join(root, 'a.txt'), 'changed\n')),
  });
  try {
    assert.strictEqual(res.worktree, null);
    assert.strictEqual(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'changed\n');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
