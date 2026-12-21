#!/usr/bin/env node
// Read-only dependency audit. npm uses `npm audit --package-lock-only`.
// Default is advisory: exit 0 unless --fail-on is set and exceeded.
const audit = require('../src/dependency_audit');

const RANK = { none: 0, low: 1, moderate: 2, high: 3, critical: 4, unknown: 0 };

function usage() {
  console.log('Usage: node scripts/audit-dependencies.js [projectRoot] [--json] [--fail-on none|low|moderate|high|critical]');
  console.log('Default is advisory (exit 0). --fail-on high exits 1 when a vulnerability at that severity or worse is found.');
}

function parseArgs(argv) {
  const out = { root: '.', json: false, failOn: 'none' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--fail-on') out.failOn = argv[++i] || 'none';
    else if (a === '--help' || a === '-h') out.help = true;
    else if (!a.startsWith('-')) out.root = a;
    else { console.error('Unknown argument: ' + a); process.exit(2); }
  }
  if (!(out.failOn in RANK)) {
    console.error('Invalid --fail-on value: ' + out.failOn);
    process.exit(2);
  }
  return out;
}

(async () => {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }

  const r = await audit.auditProject(opts.root);
  if (!r.ok) {
    console.error('Dependency audit failed: ' + r.error);
    process.exit(2);
  }

  if (opts.json) {
    console.log(JSON.stringify(r, null, 2));
  } else {
    console.log(`Dependency audit (${r.ecosystem}): ${r.root}`);
    if (r.total === 0) {
      console.log('No vulnerabilities found.');
    } else {
      const c = r.counts;
      const summary = [`${c.critical} critical`, `${c.high} high`, `${c.moderate} moderate`, `${c.low} low`];
      if (c.unknown) summary.push(`${c.unknown} unknown`);
      console.log(`Found ${r.total} vulnerability/ies: ${summary.join(', ')}.`);
      const ordered = r.vulnerabilities.slice().sort((a, b) => {
        const ar = RANK[a.severity] || 0;
        const br = RANK[b.severity] || 0;
        return (br - ar) || (a.package || a.name || '').localeCompare(b.package || b.name || '');
      });
      for (const v of ordered) {
        const label = v.package || v.name || '(unknown package)';
        const detail = v.range ? `range: ${v.range}` : (v.version ? `version: ${v.version}` : '');
        console.log(`  ${v.severity.toUpperCase().padEnd(8)} ${label}${v.isDirect ? ' (direct)' : ''}  ${detail}`);
        if (v.url) console.log(`           ${v.url}`);
        if (v.fixed && v.fixed.length) console.log(`           fixed: ${v.fixed.join(', ')}`);
      }
    }
    console.log('Advisory only; no packages were installed or modified.');
  }

  const worst = r.vulnerabilities.reduce((max, v) => Math.max(max, RANK[v.severity] || 0), 0);
  if (opts.failOn !== 'none' && worst >= RANK[opts.failOn]) process.exitCode = 1;
})().catch((e) => {
  console.error('Dependency audit failed: ' + (e && e.message ? e.message : e));
  process.exit(2);
});