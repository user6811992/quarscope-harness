#!/usr/bin/env node
// bin/quarscope-re.js
// Standalone offline triage/verification entrypoint. Requires only the triage
// engine and verifier, not the harness (DB, MCP, updater, or agent).
const path = require('path');
const { VERSION } = require('../src/re_product');

function usage() {
  console.error([
    'QuarScope RE ' + VERSION,
    '',
    'Usage:',
    '  quarscope-re triage <file> [--out <dir>] [--json] [--no-write]',
    '  quarscope-re verify <evidence.json> [--report <file>] [--input <file>] [--json]',
    '  quarscope-re --version',
    '',
    'Verification checks the report body hash, the declared hash, the input',
    'hashes when the sample is available, and the score breakdown.',
  ].join('\n'));
}

function parse(argv) {
  const opts = { json: false, print: false, noWrite: false };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--no-write') opts.noWrite = true;
    else if (arg === '--print') opts.print = true;
    else if (arg === '--out') opts.out = argv[++i];
    else if (arg === '--report') opts.report = argv[++i];
    else if (arg === '--input') opts.input = argv[++i];
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--version' || arg === '-v') opts.version = true;
    else if (arg.startsWith('-')) opts.unknown = arg;
    else positional.push(arg);
  }
  opts.command = positional.shift();
  opts.file = positional.shift();
  return opts;
}

function fail(message, code) {
  console.error(message);
  process.exit(code || 2);
}

function main() {
  const opts = parse(process.argv.slice(2));
  if (opts.version) { console.log(VERSION); return; }
  if (opts.help || !opts.command) { usage(); process.exit(opts.help ? 0 : 2); }
  if (opts.unknown) fail('unknown option: ' + opts.unknown);
  if (!opts.file) { usage(); process.exit(2); }

  if (opts.command === 'triage') {
    if (opts.out) {
      const outDir = path.resolve(opts.out);
      process.env.QUARSCOPE_DATA_DIR = outDir;
    }
    const re = require('../src/re_triage');
    const result = re.triage(opts.file);
    if (!result.ok) fail(result.error, 1);
    const markdown = re.toMarkdown(result);
    const paths = opts.noWrite ? null : re.writeEvidence(result, markdown);
    if (opts.json) {
      console.log(JSON.stringify({
        ok: true,
        version: VERSION,
        score: result.score,
        scoreRaw: result.scoreRaw,
        verdict: result.verdict,
        reportSha256: result.reportSha256,
        evidence: paths ? paths.json : null,
        report: paths ? paths.markdown : null,
      }, null, 2));
      return;
    }
    if (opts.print || !paths) console.log(markdown);
    else console.log(result.input.name + ' - ' + result.verdict + ' (' + result.score + '/100)');
    if (paths) {
      console.error('evidence: ' + paths.json);
      console.error('report:   ' + paths.markdown);
      console.error('verify:   quarscope-re verify "' + paths.json + '"');
    }
    return;
  }

  if (opts.command === 'verify') {
    const { verifyEvidence } = require('../src/re_triage_verify');
    const result = verifyEvidence(opts.file, { report: opts.report, input: opts.input });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      for (const check of result.checks) {
        const state = check.ok === false ? 'FAIL' : (check.skipped ? 'SKIP' : 'PASS');
        console.log(state + ' ' + check.name + ': ' + check.detail);
      }
      for (const warning of result.warnings) console.log('WARN ' + warning);
      if (result.evidencePath) console.log('evidence: ' + result.evidencePath);
      if (result.reportPath) console.log('report:   ' + result.reportPath);
    }
    process.exit(result.ok ? 0 : 1);
  }

  fail('unknown command: ' + opts.command);
}

try {
  main();
} catch (error) {
  fail(String((error && error.stack) || error), 2);
}
