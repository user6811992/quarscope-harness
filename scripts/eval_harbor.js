#!/usr/bin/env node
// scripts/eval_harbor.js
// Run Harbor-style golden evaluation tasks for QuarScope RE.
// Usage: node scripts/eval_harbor.js --set evals/re_golden.json [--json]
const fs = require('fs');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const setIdx = args.indexOf('--set');
const setPath = setIdx >= 0 && args[setIdx + 1] ? args[setIdx + 1] : path.join(__dirname, '..', 'evals', 're_golden.json');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-harbor-data-'));
process.env.QUARSCOPE_DATA_DIR = dataDir;
try {
  const harbor = require('../src/eval_harbor');
  const result = harbor.runSuite(setPath);
  if (args.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else {
    console.log('Harbor suite: ' + result.name + ' — ' + result.passed + '/' + result.total + ' passed');
    for (const t of result.tasks) {
      console.log((t.ok ? 'PASS ' : 'FAIL ') + t.id + ' (' + t.durationMs + 'ms)');
      for (const c of t.checks) if (!c.ok) console.log('  [' + c.name + '] ' + c.detail);
    }
  }
  process.exitCode = result.ok ? 0 : 1;
} catch (e) {
  console.error('Harbor eval failed: ' + String((e && e.message) || e));
  process.exitCode = 2;
} finally {
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) {}
}
