const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-wt-data-'));
const worktrees = require('../src/worktrees');

const hasGit = (() => { try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; } catch (e) { return false; } })();
const git = (dir, args) => execFileSync('git', ['-C', dir].concat(args), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-wt-repo-'));
  git(dir, ['init', '-q']);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'base\n');
  git(dir, ['add', '-A']);
  git(dir, ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-qm', 'base']);
  return dir;
}
function addWorktree(repo, id) {
  const dir = path.join(process.env.QUARSCOPE_DATA_DIR, 'worktrees', id);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  git(repo, ['worktree', 'add', '-b', 'pipeline/' + id, dir, 'HEAD']);
  return dir;
}

test('clean worktrees are pruned but their branches stay', { skip: !hasGit }, () => {
  const repo = makeRepo();
  const dir = addWorktree(repo, 'pl_clean');
  assert.strictEqual(worktrees.list().length, 1);
  assert.strictEqual(worktrees.list()[0].dirty, false);
  const r = worktrees.prune();
  assert.strictEqual(r.removed, 1);
  assert.strictEqual(fs.existsSync(dir), false);
  assert.match(git(repo, ['branch', '--list', 'pipeline/pl_clean']), /pipeline\/pl_clean/);
  fs.rmSync(repo, { recursive: true, force: true });
});

test('a worktree with uncommitted changes is kept until forced', { skip: !hasGit }, () => {
  const repo = makeRepo();
  const dir = addWorktree(repo, 'pl_dirty');
  fs.writeFileSync(path.join(dir, 'scratch.txt'), 'wip\n');
  const r = worktrees.prune();
  assert.strictEqual(r.removed, 0);
  assert.strictEqual(r.kept, 1);
  assert.strictEqual(worktrees.remove(dir, false).ok, false);
  assert.strictEqual(worktrees.remove(dir, true).ok, true);
  assert.strictEqual(fs.existsSync(dir), false);
  fs.rmSync(repo, { recursive: true, force: true });
});

test('a passing branch can be merged explicitly', { skip: !hasGit }, () => {
  const repo = makeRepo();
  const dir = addWorktree(repo, 'pl_merge');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'fixed\n');
  git(dir, ['add', '-A']);
  git(dir, ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-qm', 'fix']);
  const commit = worktrees.merge(repo, 'pipeline/pl_merge');
  assert.ok(commit);
  assert.strictEqual(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8').replace(/\r\n/g, '\n'), 'fixed\n');
  fs.rmSync(repo, { recursive: true, force: true });
});

test('merge refuses a dirty main tree', { skip: !hasGit }, () => {
  const repo = makeRepo();
  const dir = addWorktree(repo, 'pl_dirty_main');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'fixed\n');
  git(dir, ['add', '-A']);
  git(dir, ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-qm', 'fix']);
  fs.writeFileSync(path.join(repo, 'local.txt'), 'uncommitted\n');
  assert.throws(() => worktrees.merge(repo, 'pipeline/pl_dirty_main'), /uncommitted changes/);
  fs.rmSync(repo, { recursive: true, force: true });
});

test('merged pipeline branches are pruned, unmerged ones kept', { skip: !hasGit }, () => {
  const repo = makeRepo();
  const main = git(repo, ['branch', '--show-current']).trim();
  git(repo, ['checkout', '-q', '-b', 'pipeline/merged']);
  fs.writeFileSync(path.join(repo, 'merged.txt'), 'x\n');
  git(repo, ['add', '-A']);
  git(repo, ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-qm', 'merged work']);
  git(repo, ['checkout', '-q', main]);
  git(repo, ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'merge', '--no-ff', 'pipeline/merged', '-m', 'merge it']);
  git(repo, ['checkout', '-q', '-b', 'pipeline/unmerged']);
  fs.writeFileSync(path.join(repo, 'unmerged.txt'), 'y\n');
  git(repo, ['add', '-A']);
  git(repo, ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-qm', 'unmerged work']);
  git(repo, ['checkout', '-q', main]);

  const list = worktrees.branches(repo);
  assert.deepStrictEqual(list.map((b) => b.branch).sort(), ['pipeline/merged', 'pipeline/unmerged']);
  assert.strictEqual(list.find((b) => b.branch === 'pipeline/merged').merged, true);
  assert.strictEqual(list.find((b) => b.branch === 'pipeline/unmerged').merged, false);

  const r = worktrees.pruneBranches(repo);
  assert.deepStrictEqual(r.deleted, ['pipeline/merged']);
  assert.deepStrictEqual(r.kept, ['pipeline/unmerged']);
  assert.doesNotMatch(git(repo, ['branch', '--list', 'pipeline/merged']), /pipeline\/merged/);
  assert.match(git(repo, ['branch', '--list', 'pipeline/unmerged']), /pipeline\/unmerged/);
  fs.rmSync(repo, { recursive: true, force: true });
});

test('remove rejects paths outside the pipeline worktree root', () => {
  const r = worktrees.remove(path.join(os.tmpdir(), 'not-a-worktree'), true);
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /not a pipeline worktree/);
});
