// tests/re_triage_parsers.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-re-parsers-'));
process.env.QUARSCOPE_DATA_DIR = tmp;
const re = require('../src/re_triage');

let seq = 0;
function triage(buf) {
  const file = path.join(tmp, 'case-' + (seq++) + '.bin');
  fs.writeFileSync(file, buf);
  return re.triage(file);
}

function peHeader(sectionCount, size) {
  const buf = Buffer.alloc(size || 0x20000);
  buf.write('MZ', 0);
  buf.writeUInt32LE(0x40, 0x3c);
  buf.write('PE\u0000\u0000', 0x40, 'latin1');
  const coff = 0x44;
  buf.writeUInt16LE(0x8664, coff);
  buf.writeUInt16LE(sectionCount, coff + 2);
  buf.writeUInt32LE(0x5f000000, coff + 4);
  buf.writeUInt16LE(0xf0, coff + 16);
  const opt = coff + 20;
  buf.writeUInt16LE(0x20b, opt);
  buf.writeUInt32LE(0x1000, opt + 16);
  buf.writeBigUInt64LE(0x140000000n, opt + 24);
  buf.writeUInt32LE(0x400, opt + 60);
  buf.writeUInt16LE(3, opt + 68);
  buf.writeUInt16LE(0x8160, opt + 70);
  buf.writeUInt32LE(16, opt + 108);
  const sec = opt + 0xf0;
  for (let i = 0; i < Math.min(sectionCount, 512); i += 1) {
    const o = sec + i * 40;
    if (o + 40 > buf.length) break;
    buf.write(('S' + i).slice(0, 8), o, 'latin1');
    buf.writeUInt32LE(0x1000, o + 8);
    buf.writeUInt32LE(0x1000 + i * 0x1000, o + 12);
    buf.writeUInt32LE(0xffffffff, o + 16);
    buf.writeUInt32LE(0, o + 20);
    buf.writeUInt32LE(0xe0000020, o + 36);
  }
  return buf;
}

test('truncated PE/ELF/Mach-O headers return findings instead of throwing', () => {
  const pe = Buffer.alloc(0x58);
  pe.write('MZ', 0);
  pe.writeUInt32LE(0x40, 0x3c);
  pe.write('PE\u0000\u0000', 0x40, 'latin1');
  const peResult = triage(pe);
  assert.equal(peResult.ok, true);
  assert.equal(peResult.format, 'PE');
  assert.equal(peResult.technical.pe.ok, false);
  assert.ok(peResult.findings.some((f) => f.id === 'PE-PARSE'));

  const elf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 62, 0]);
  const elfResult = triage(elf);
  assert.equal(elfResult.ok, true);
  assert.equal(elfResult.format, 'ELF');
  assert.equal(elfResult.technical.elf.ok, false);
  assert.ok(elfResult.findings.some((f) => f.id === 'ELF-PARSE'));

  const macho = Buffer.from([0xfe, 0xed, 0xfa, 0xce]);
  const machoResult = triage(macho);
  assert.equal(machoResult.ok, true);
  assert.equal(machoResult.format, 'Mach-O');
  assert.equal(machoResult.technical.macho.ok, false);
  assert.ok(machoResult.findings.some((f) => f.id === 'MACHO-PARSE'));
});

test('PE header with an out-of-range e_lfanew stays DOS, not a crash', () => {
  const buf = Buffer.alloc(64);
  buf.write('MZ', 0);
  buf.writeUInt32LE(0xfffffff0, 0x3c);
  const result = triage(buf);
  assert.equal(result.ok, true);
  assert.equal(result.format, 'DOS');
  assert.ok(result.findings.some((f) => f.id === 'DOS-ONLY'));
});

test('empty and random files return an unknown-format finding', () => {
  const empty = triage(Buffer.alloc(0));
  assert.equal(empty.ok, true);
  assert.equal(empty.format, 'unknown');
  assert.ok(empty.findings.some((f) => f.id === 'FORMAT-UNKNOWN'));

  const random = triage(Buffer.from('this is not an executable'));
  assert.equal(random.ok, true);
  assert.equal(random.format, 'unknown');
  assert.ok(random.findings.some((f) => f.id === 'FORMAT-UNKNOWN'));
});

test('a huge PE section count is capped and bounded', () => {
  const started = Date.now();
  const result = triage(peHeader(0xffff, 0x20000));
  const elapsed = Date.now() - started;
  assert.equal(result.ok, true);
  assert.equal(result.format, 'PE');
  assert.equal(result.technical.pe.ok, true);
  assert.equal(result.technical.pe.sectionsCapped, true);
  assert.ok(result.technical.pe.sections.length <= 512);
  assert.ok(elapsed < 5000, 'PE section cap took ' + elapsed + 'ms');
});

test('ELF with huge table offsets and counts does not throw', () => {
  const buf = Buffer.alloc(64);
  buf.set([0x7f, 0x45, 0x4c, 0x46], 0);
  buf[4] = 2;
  buf[5] = 1;
  buf.writeUInt16LE(2, 16);
  buf.writeUInt16LE(62, 18);
  buf.writeBigUInt64LE(0x1000n, 24);
  buf.writeBigUInt64LE(0xffffffffn, 40);
  buf.writeUInt16LE(64, 58);
  buf.writeUInt16LE(0xffff, 60);
  buf.writeUInt16LE(0xffff, 62);
  const result = triage(buf);
  assert.equal(result.ok, true);
  assert.equal(result.format, 'ELF');
  assert.equal(result.technical.elf.ok, true);
  assert.deepEqual(result.technical.elf.sections, []);
});

test('Mach-O fat header with a huge arch count is capped', () => {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(0xcafebabe, 0);
  buf.writeUInt32BE(0xffffffff, 4);
  const result = triage(buf);
  assert.equal(result.ok, true);
  assert.equal(result.format, 'Mach-O');
  assert.equal(result.technical.macho.ok, true);
  assert.deepEqual(result.technical.macho.arches, []);
});
