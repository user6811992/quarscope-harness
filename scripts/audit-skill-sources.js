#!/usr/bin/env node
// scripts/audit-skill-sources.js
// Audit third-party SKILL.md sources before porting.
// Usage: node scripts/audit-skill-sources.js <dir> [<dir> ...] [--pack-license MIT] [--allow-non-english] [--json] [--strict]
const fs = require('fs');
const path = require('path');
const hygiene = require('../src/skill_hygiene');

function usage() {
  console.error('usage: node scripts/audit-skill-sources.js <dir> [<dir> ...] [--pack-license MIT] [--allow-non-english] [--json] [--strict]');
}

function main() {
  const args = process.argv.slice(2);
  const dirs = [];
  let packLicense = '';
  let allowNonEnglish = false;
  let json = false;
  let strict = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--pack-license') packLicense = args[++i] || '';
    else if (a === '--allow-non-english') allowNonEnglish = true;
    else if (a === '--json') json = true;
    else if (a === '--strict') strict = true;
    else if (a === '--help' || a === '-h') { usage(); process.exit(0); }
    else if (a.startsWith('-')) { console.error('unknown option: ' + a); process.exit(2); }
    else dirs.push(a);
  }
  if (!dirs.length) { usage(); process.exit(2); }
  const reports = [];
  for (const dir of dirs) {
    const abs = path.resolve(dir);
    if (!fs.existsSync(abs)) { console.error('not found: ' + abs); process.exit(2); }
    const opts = { packLicense: packLicense || undefined, allowNonEnglish };
    const r = hygiene.auditDir(abs, opts);
    reports.push({
      dir: abs,
      summary: r.summary,
      failed: r.results.filter((x) => !x.ok).map((x) => ({
        file: path.relative(abs, x.file).replace(/\\/g, '/'),
        issues: x.issues,
        warnings: x.warnings,
      })),
    });
  }
  if (json) {
    console.log(JSON.stringify(reports, null, 2));
  } else {
    for (const r of reports) {
      const s = r.summary;
      console.log(`${r.dir}\n  skills=${s.skills} ok=${s.ok} failed=${s.failed} withWarnings=${s.withWarnings}`);
      if (Object.keys(s.issuesByCode).length) console.log('  issues: ' + JSON.stringify(s.issuesByCode));
      if (Object.keys(s.warningsByCode).length) console.log('  warnings: ' + JSON.stringify(s.warningsByCode));
      for (const f of r.failed.slice(0, 12)) {
        console.log(`  - ${f.file}: ${f.issues.map((i) => i.code + ' (' + i.message.split(';')[0] + ')').join('; ')}`);
      }
      if (r.failed.length > 12) console.log(`  ... and ${r.failed.length - 12} more`);
    }
  }
  const anyFailed = reports.some((r) => r.summary.failed > 0);
  process.exit(strict && anyFailed ? 1 : 0);
}

main();
