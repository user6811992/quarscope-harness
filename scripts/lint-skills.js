#!/usr/bin/env node
// scripts/lint-skills.js
// Lint bundled skills and any project/user skill directories for trigger and shape issues.
// Usage: node scripts/lint-skills.js [--json] [--project <root>]
const lint = require('../src/skill_lint');

function main() {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const rootIdx = args.indexOf('--project');
  const projectRoot = rootIdx >= 0 && args[rootIdx + 1] ? args[rootIdx + 1] : process.cwd();
  const results = [lint.lintBundled(), lint.lintCatalog(projectRoot)];
  let totalErrors = 0;
  let totalWarnings = 0;
  for (const r of results) {
    const sum = lint.summarize(r.issues);
    totalErrors += sum.errors;
    totalWarnings += sum.warnings;
  }
  if (json) {
    console.log(JSON.stringify({ ok: totalErrors === 0, errors: totalErrors, warnings: totalWarnings, results }, null, 2));
  } else {
    for (const r of results) {
      const sum = lint.summarize(r.issues);
      console.log(r.source + ': ' + r.skills + ' skill(s), ' + sum.errors + ' error(s), ' + sum.warnings + ' warning(s)');
      for (const i of r.issues) console.log('  [' + i.severity + '] ' + i.skill + ' ' + i.code + ': ' + i.message);
    }
  }
  process.exitCode = totalErrors ? 1 : 0;
}
main();
