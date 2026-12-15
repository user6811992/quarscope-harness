// scripts/make-re-demo.js
// Builds a synthetic, non-executable PE fixture for QuarScope RE demos. It has an
// RWX section, high entropy, no imports, and suspicious strings on purpose.
// NOT malware, and it is not meant to run.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const re = require('../src/re_triage');

const OUT_DIR = path.join(__dirname, '..', 'quarscope-re', 'demo');
const OUT = path.join(OUT_DIR, 'suspicious-demo.exe');

function build() {
  const buf = Buffer.alloc(0x400);
  buf.write('MZ', 0, 'latin1');
  buf.writeUInt32LE(0x40, 0x3c);
  buf.write('PE\u0000\u0000', 0x40, 'latin1');
  const coff = 0x44;
  buf.writeUInt16LE(0x8664, coff);
  buf.writeUInt16LE(1, coff + 2);
  buf.writeUInt32LE(0, coff + 4);
  buf.writeUInt16LE(0xf0, coff + 16);
  buf.writeUInt16LE(0x22, coff + 18);
  const opt = coff + 20;
  buf.writeUInt16LE(0x20b, opt);
  buf.writeUInt32LE(0x200, opt + 4);
  buf.writeUInt32LE(0x1000, opt + 16);
  buf.writeUInt32LE(0x1000, opt + 20);
  buf.writeBigUInt64LE(0x140000000n, opt + 24);
  buf.writeUInt32LE(0x1000, opt + 32);
  buf.writeUInt32LE(0x200, opt + 36);
  buf.writeUInt16LE(6, opt + 40);
  buf.writeUInt16LE(6, opt + 48);
  buf.writeUInt32LE(0x2000, opt + 56);
  buf.writeUInt32LE(0x200, opt + 60);
  buf.writeUInt16LE(3, opt + 68);
  buf.writeBigUInt64LE(0x100000n, opt + 72);
  buf.writeBigUInt64LE(0x1000n, opt + 80);
  buf.writeBigUInt64LE(0x100000n, opt + 88);
  buf.writeBigUInt64LE(0x1000n, opt + 96);
  buf.writeUInt32LE(16, opt + 108);
  const sec = opt + 0xf0;
  buf.write('.text\u0000\u0000\u0000', sec, 'latin1');
  buf.writeUInt32LE(0x200, sec + 8);
  buf.writeUInt32LE(0x1000, sec + 12);
  buf.writeUInt32LE(0x200, sec + 16);
  buf.writeUInt32LE(0x200, sec + 20);
  buf.writeUInt32LE(0xe0000060, sec + 36);

  // Deterministic pseudo-random body so the section scores as high entropy.
  let seed = Buffer.from('quarscope-re-demo');
  for (let i = 0x200; i < 0x400; i += 32) {
    seed = crypto.createHash('sha256').update(seed).digest();
    seed.copy(buf, i);
  }
  const clues = [
    'http://demo.invalid/gate.php',
    'powershell -enc SQBFAFgA',
    'CreateRemoteThread',
    'WriteProcessMemory',
    'schtasks /create /tn Updater',
    'C:\\Users\\Public\\drop.exe',
  ];
  let off = 0x240;
  for (const s of clues) {
    buf.write(s, off, 'latin1');
    buf[off + s.length] = 0;
    buf[off + s.length + 1] = 0xff;
    off += s.length + 2;
  }
  return buf;
}

if (require.main === module) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT, build());
  const r = re.triage(OUT);
  if (!r.ok) { console.error(r.error); process.exit(1); }
  if (r.score < 60) { console.error('fixture did not score high enough: ' + r.score); process.exit(1); }
  console.log(OUT);
  console.log('score=' + r.score + ' verdict="' + r.verdict + '" findings=' + r.findings.map((f) => f.id).join(','));
}

module.exports = { build, OUT_DIR, OUT };
