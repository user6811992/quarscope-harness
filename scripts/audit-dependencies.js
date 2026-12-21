#!/usr/bin/env node
// Read-only dependency audit. npm uses `npm audit --package-lock-only`.
// Default is advisory: exit 0 unless --fail-on is set and exceeded.
const audit = require('../src/dependency_audit');

const RANK = { none: 0, low: 1, moderate: 2, high: 3, critical: 4, unknown: 0, any: 5 };

function usage() {
  console.log('Usage: node scripts/audit-dependencies.js [projectRoot] [--json] [--fail-on none|low|moderate|high|critical|any] [--enforce]');
  console.log('Default is advisory (exit 0). --fail-on high exits 1 when a high or critical finding is present.');
  console.log('--enforce exits 1 when any finding is present, including unknown severity (fail closed).');
}

function parseArgs(argv) {
  const out = { root: '.', json: false, failOn: 'none', enforce: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--fail-on') out.failOn = String(argv[++i] || 'none').toLowerCase();
    else if (a === '--enforce') out.enforce = true;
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

function thresholdReached(result, threshold) {
  if (!result || !result.ok) return true;
  if (threshold === 'none') return false;
  if (threshold === 'any') return result.total > 0;
  const rank = RANK[threshold];
  if (!rank) return false;
  return result.vulnerabilities.some((v) => (RANK[v.severity] || 0) >= rank);
}

(async () => {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }

  const r = await audit.auditProject(opts.root);
  if (!r.ok) {
    console.error('Dependency audit failed: ' + r.error);
    process.exit(2);
  }

  const effective = opts.failOn !== 'none' ? opts.failOn : (opts.enforce ? 'any' : 'none');
    const blocking = thresholdReached(r, effective);

    if (opts.json) {
      console.log(JSON.stringify(Object.assign({}, r, {
        enforced: effective !== 'none',
        failOn: effective,
        blocking,
      }), null, 2));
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
      if (effective !== 'none') {
        console.log(`Enforcement (${effective}): ${blocking ? 'BLOCKED' : 'no blocking findings'}. No packages were installed or modified.`);
      } else {
        console.log('Advisory only; no packages were installed or modified.');
      }
    }

    if (blocking) process.exitCode = 1;
})().catch((e) => {
  console.error('Dependency audit failed: ' + (e && e.message ? e.message : e));
  process.exit(2);
});