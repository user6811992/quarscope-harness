// tests/re_triage.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-re-test-'));
const re = require('../src/re_triage');

test('detectFormat identifies PE, ELF, Mach-O, and unknown buffers', () => {
  const pe = Buffer.alloc(0x80);
  pe.write('MZ', 0);
  pe.writeUInt32LE(0x40, 0x3c);
  pe.write('PE\u0000\u0000', 0x40, 'latin1');
  assert.equal(re.detectFormat(pe).format, 'PE');

  const elf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 62, 0]);
  assert.equal(re.detectFormat(elf).format, 'ELF');

  const macho = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0]);
  assert.equal(re.detectFormat(macho).format, 'Mach-O');

  assert.equal(re.detectFormat(Buffer.from('hello world')).format, 'unknown');
});

test('entropy is 0 for a single repeated byte and 8 for all byte values', () => {
  assert.equal(re.entropy(Buffer.alloc(1024, 0x41)), 0);
  const all = Buffer.alloc(256);
  for (let i = 0; i < 256; i++) all[i] = i;
  assert.equal(re.entropy(all), 8);
});

test('analyzeStrings keeps real IOCs and drops version-like IPv4 noise', () => {
  const r = re.analyzeStrings({
    ascii: ['http://evil.example/gate.php', 'version 6.0.0.0 build', 'C:\\Windows\\Temp\\drop.exe', 'schtasks /create /tn x'],
    utf16: [],
  });
  assert.ok(r.iocs.url.includes('http://evil.example/gate.php'));
  assert.ok(!r.iocs.ipv4.includes('6.0.0.0'));
  assert.ok(r.paths.some((p) => p.startsWith('C:\\Windows\\Temp')));
  assert.ok(r.groups.persistence.length > 0);
});

test('triage parses the running Node binary and hashes match', () => {
  const r = re.triage(process.execPath);
  assert.equal(r.ok, true);
  assert.notEqual(r.format, 'unknown');
  assert.equal(r.input.hashes.sha256, crypto.createHash('sha256').update(fs.readFileSync(process.execPath)).digest('hex'));
  assert.ok(r.input.size > 0);
  assert.ok(Array.isArray(r.findings));
  assert.ok(r.score >= 0 && r.score <= 100);
});

test('report is deterministic, includes integrity, and writes evidence files', () => {
  const r = re.triage(process.execPath);
  const md = re.toMarkdown(r);
  assert.match(md, /## Evidence integrity/);
  assert.match(md, /Not a malware verdict/);
  assert.match(md, /QuarScope RE/);
  assert.match(md, /quarscope\.re-triage\/1/);
  assert.equal(r.reportSha256, crypto.createHash('sha256').update(md.split('\n## Evidence integrity')[0]).digest('hex'));
  const paths = re.writeEvidence(r, md);
  assert.ok(fs.existsSync(paths.json));
  assert.ok(fs.existsSync(paths.markdown));
  const evidence = JSON.parse(fs.readFileSync(paths.json, 'utf8'));
  assert.equal(evidence.input.hashes.sha256, r.input.hashes.sha256);
  assert.equal(evidence.reportSha256, paths.reportSha256);
});

test('MCP dispatch returns the report and can skip writing evidence', () => {
  const r = re.dispatch('re_triage', { path: process.execPath, write: false });
  assert.equal(r.ok, true);
  assert.match(r.report, /## Evidence integrity/);
  assert.equal(r.evidence, undefined);
});

test('clean Windows system binaries stay below the suspicious threshold', { skip: process.platform !== 'win32' }, () => {
  const sample = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'kernel32.dll');
  if (!fs.existsSync(sample)) return;
  const r = re.triage(sample);
  assert.ok(r.score < 30, 'kernel32 scored ' + r.score + ': ' + r.findings.map((f) => f.id).join(','));
});

test('score caps at 100 and RWX PE findings are high severity', () => {
  const findings = re.buildFindings({
    format: 'PE',
    technical: { pe: { ok: true, sections: [{ name: '.text', rawSize: 4096, entropy: 6, flags: { read: true, write: true, execute: true } }], imports: { dlls: [], total: 0 }, signed: true, timestamp: { raw: 1, iso: '1970-01-01T00:00:01.000Z' }, dotnet: false } },
    indicators: { urls: [], ips: [], groups: { persistence: [], injection: [], execution: [], antiAnalysis: [] } },
  });
  assert.ok(findings.some((f) => f.id === 'PE-RWX' && f.severity === 'high'));
  assert.equal(re.scoreFindings(Array.from({ length: 20 }, () => ({ severity: 'high' }))), 100);
});
