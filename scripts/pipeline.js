#!/usr/bin/env node
// scripts/pipeline.js
// Run intake -> planner -> porter -> reviewer -> validator against a project.
// Usage:
//   node scripts/pipeline.js --task "Add a --json flag to the CLI" --root . --yes
//   node scripts/pipeline.js --task "..." --dry-run
const path = require('path');
const readline = require('readline/promises').createInterface({ input: process.stdin, output: process.stdout });

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const flag = (name) => process.argv.includes('--' + name);

(async () => {
  const task = arg('task', '');
  const root = path.resolve(arg('root', process.env.QUARSCOPE_PROJECT_ROOT || process.cwd()));
  const cycles = parseInt(arg('cycles', '2'), 10) || 2;
  const model = arg('model', process.env.QUARSCOPE_MODEL || '');
  const yes = flag('yes');
  const dryRun = flag('dry-run');
  if (!task) {
    console.error('need --task "what to do"');
    process.exit(2);
  }
  process.env.QUARSCOPE_PROJECT_ROOT = root;
  process.env.QUARSCOPE_PROJECT_ROOT_ALLOWLIST = root;

  try {
    await require('../src/backends').detectBackend();
  } catch (e) {
    console.error('backend not reachable:', e.message);
    process.exit(2);
  }

  const pipeline = require('../src/pipeline');
  const approvalHandler = yes ? undefined : async (name, args) => {
    const shown = JSON.stringify(args || {}).slice(0, 240);
    const a = await readline.question('Allow ' + name + ' ' + shown + ' ? [y/N] ');
    return /^y/i.test(a);
  };

  console.log('pipeline: ' + (dryRun ? 'dry run' : task));
  console.log('project:  ' + root);
  try {
    const res = await pipeline.run({
      task, projectRoot: root, maxCycles: cycles, model: model || undefined,
      autoApprove: yes, approvalHandler,
      dryRun,
      onEvent: (e) => {
        if (e.type === 'stage') {
          const parts = ['[' + e.stage + (e.cycle ? ' ' + e.cycle : '') + ']'];
          if (e.status === 'running') parts.push('...');
          else parts.push(e.status + (e.verdict ? ' (' + e.verdict + ')' : ''));
          console.log(parts.join(' '));
        } else if (e.type === 'tool') {
          console.log('  tool: ' + e.name);
        }
      },
    });
    if (dryRun) {
      for (const [k, v] of Object.entries(res.prompts)) console.log('\n===== ' + k + ' =====\n' + v);
      process.exit(0);
    }
    console.log('\n' + res.summary);
    console.log('\nartifacts: ' + res.dir);
    process.exit(res.ok ? 0 : 1);
  } finally {
    readline.close();
  }
})().catch((e) => {
  console.error('pipeline failed: ' + (e && e.message ? e.message : e));
  process.exit(2);
});
