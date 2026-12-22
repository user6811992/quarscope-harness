#!/usr/bin/env node
// scripts/trajectory-audit.js
// Audit an agent/tool trajectory (JSON array or JSONL) for unsafe tool use,
// secret exposure, exfiltration, read-only violations and approval bypasses.
// Usage: node scripts/trajectory-audit.js <file> [--sarif] [--readonly] [--json]
const audit = require('../src/trajectory_audit');

function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) { console.error('usage: trajectory-audit.js <events.json|events.jsonl> [--sarif] [--readonly] [--json]'); process.exitCode = 2; return; }
  let r;
  try { r = audit.auditFile(file, { readOnly: args.includes('--readonly') }); }
  catch (e) { console.error('failed to read events: ' + String((e && e.message) || e)); process.exitCode = 2; return; }
  if (args.includes('--sarif')) console.log(JSON.stringify(audit.toSarif(r.findings), null, 2));
  else if (args.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    console.log('trajectory: ' + r.toolCalls + ' tool call(s), ' + r.summary.total + ' finding(s), verdict ' + r.summary.verdict);
    for (const f of r.findings) console.log('  [' + f.severity + '] events[' + f.index + '] ' + f.ruleId + ': ' + f.message + ' — ' + f.excerpt);
  }
  process.exitCode = r.summary.verdict === 'fail' ? 1 : 0;
}
main();
