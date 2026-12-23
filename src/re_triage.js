// src/re_triage.js
// QuarScope RE — deterministic, offline static triage with an evidence bundle.
// No network, no child processes, no external tools. Parses PE/ELF/Mach-O
// headers, hashes the sample, extracts strings/indicators, scores findings,
// and writes a Markdown report plus JSON evidence.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('./core/config');
const { VERSION } = require('./version');
const { VERSION: PRODUCT_VERSION } = require('./re_product');
const ioc = require('./ioc_import');
const { canonicalReportBody } = require('./re_triage_verify');
const formats = require('./re_triage_formats');

const SCHEMA = 'quarscope.re-triage/1';
const RULES_VERSION = 2;
const MAX_FILE_BYTES = 256 * 1024 * 1024;
const MAX_STRING_SCAN = 64 * 1024 * 1024;
const MAX_STRINGS = 20000;
const MAX_STRING_LEN = 300;
const MAX_PE_SECTIONS = 512;
const MAX_SECTION_ENTROPY_BYTES = 64 * 1024 * 1024;
const BENIGN_URL_PREFIXES = [
  'http://www.microsoft.com/pkiops/',
  'https://www.microsoft.com/pkiops/',
  'http://www.microsoft.com/pki/',
  'https://www.microsoft.com/pki/',
  'http://www.microsoft.com/windows',
  'https://www.microsoft.com/windows',
  'http://crl.microsoft.com/',
  'https://crl.microsoft.com/',
  'http://schemas.microsoft.com/',
  'https://schemas.microsoft.com/',
  'http://go.microsoft.com/',
  'https://go.microsoft.com/',
];

const KEYWORDS = {
  persistence: ['schtasks', 'currentversion\\run', 'currentversion\\runonce', 'startup\\', '\\startup', 'startup folder', 'reg add', 'sc create', 'new-service'],
  execution: ['cmd.exe', 'powershell', 'pwsh', 'wscript', 'cscript', 'mshta', 'rundll32', 'regsvr32', 'certutil', 'bitsadmin'],
  injection: ['writeprocessmemory', 'createremotethread', 'ntunmapviewofsection', 'setthreadcontext', 'queueuserapc'],
  network: ['winhttp', 'wininet', 'internetopen', 'urldownloadtofile', 'wsastartup', 'socket', 'connect'],
  crypto: ['cryptencrypt', 'cryptdecrypt', 'bcrypt', 'chacha20', 'salsa20', 'aes-', 'rsa'],
  antiAnalysis: ['isdebuggerpresent', 'checkremotedebuggerpresent', 'vmware', 'virtualbox', 'sandboxie', 'wine_get_unix_file_name'],
};

// High-signal APIs only: ubiquitous imports such as GetProcAddress, LoadLibrary,
// CreateProcess, and RegSetValueEx are intentionally excluded to keep the score
// useful on ordinary signed software.
const SUSPICIOUS_IMPORTS = [
  'WriteProcessMemory', 'CreateRemoteThread', 'NtUnmapViewOfSection',
  'SetThreadContext', 'QueueUserAPC', 'WinExec',
  'URLDownloadToFileA', 'URLDownloadToFileW',
];

const PACKER_SECTIONS = ['upx0', 'upx1', 'upx2', '.aspack', '.adata', '.themida', '.vmp0', '.vmp1', 'enigma'];

function sha(algo, buf) {
  try { return crypto.createHash(algo).update(buf).digest('hex'); } catch (e) { return null; }
}

function entropy(buf) {
  if (!buf || !buf.length) return 0;
  const counts = new Uint32Array(256);
  for (let i = 0; i < buf.length; i++) counts[buf[i]]++;
  let h = 0;
  for (let i = 0; i < 256; i++) {
    if (!counts[i]) continue;
    const p = counts[i] / buf.length;
    h -= p * Math.log2(p);
  }
  return Math.round(h * 1000) / 1000;
}

function detectFormat(buf, filePath) {
  if (buf.length >= 64 && buf[0] === 0x4d && buf[1] === 0x5a) {
    const peOff = buf.readUInt32LE(0x3c);
    if (peOff + 24 <= buf.length && buf.toString('latin1', peOff, peOff + 4) === 'PE\u0000\u0000') return { format: 'PE' };
    return { format: 'DOS' };
  }
  if (buf.length >= 20 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return { format: 'ELF' };
  if (buf.length >= 4) {
    const m = buf.readUInt32BE(0);
    if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(m)) return { format: 'Mach-O' };
  }
  const extra = formats.detectAdditionalFormat(buf, filePath);
  if (extra) return { format: extra };
  return { format: 'unknown' };
}

function readCString(buf, off, max) {
  if (off == null || off < 0 || off >= buf.length) return '';
  const end = Math.min(buf.length, off + (max || 256));
  let s = '';
  for (let i = off; i < end; i++) {
    if (buf[i] === 0) break;
    s += String.fromCharCode(buf[i]);
  }
  return s.replace(/[^\x20-\x7e]/g, '.');
}

function sectionFlags(c) {
  return {
    read: !!(c & 0x40000000),
    write: !!(c & 0x80000000),
    execute: !!(c & 0x20000000),
  };
}

function rvaToOffset(rva, sections, sizeOfHeaders) {
  if (rva < sizeOfHeaders) return rva;
  for (const s of sections) {
    const span = Math.max(s.virtualSize || 0, s.rawSize || 0);
    if (rva >= s.virtualAddress && rva < s.virtualAddress + span) {
      const delta = rva - s.virtualAddress;
      if (delta < s.rawSize) return s.rawPointer + delta;
      return null;
    }
  }
  return null;
}

function parsePE(buf) {
  try {
    const peOff = buf.readUInt32LE(0x3c);
    if (peOff + 24 > buf.length || buf.toString('latin1', peOff, peOff + 4) !== 'PE\u0000\u0000') {
      return { ok: false, error: 'PE signature not found' };
    }
    const coff = peOff + 4;
    const machine = buf.readUInt16LE(coff);
    const numberOfSections = buf.readUInt16LE(coff + 2);
    const timestamp = buf.readUInt32LE(coff + 4);
    const sizeOfOptionalHeader = buf.readUInt16LE(coff + 16);
    const characteristics = buf.readUInt16LE(coff + 18);
    const optOff = coff + 20;
    const magic = buf.readUInt16LE(optOff);
    const bits = magic === 0x20b ? 64 : 32;
    const entryPoint = buf.readUInt32LE(optOff + 16);
    const imageBase = bits === 64 ? Number(buf.readBigUInt64LE(optOff + 24)) : buf.readUInt32LE(optOff + 28);
    const sizeOfHeaders = buf.readUInt32LE(optOff + 60);
    const subsystem = buf.readUInt16LE(optOff + 68);
    const dllCharacteristics = buf.readUInt16LE(optOff + 70);
    const numberOfRvaAndSizes = buf.readUInt32LE(optOff + (bits === 64 ? 108 : 92));
    const dataDirOff = optOff + (bits === 64 ? 112 : 96);
    const dir = (i) => {
      if (i >= numberOfRvaAndSizes || dataDirOff + i * 8 + 8 > buf.length) return { rva: 0, size: 0 };
      return { rva: buf.readUInt32LE(dataDirOff + i * 8), size: buf.readUInt32LE(dataDirOff + i * 8 + 4) };
    };

    const sections = [];
    const secOff = optOff + sizeOfOptionalHeader;
    const sectionLimit = Math.min(numberOfSections, MAX_PE_SECTIONS);
    let entropyBudget = MAX_SECTION_ENTROPY_BYTES;
    for (let i = 0; i < sectionLimit; i++) {
      const o = secOff + i * 40;
      if (o + 40 > buf.length) break;
      const name = readCString(buf, o, 8).replace(/\.+$/, '') || '<unnamed>';
      const virtualSize = buf.readUInt32LE(o + 8);
      const virtualAddress = buf.readUInt32LE(o + 12);
      const rawSize = buf.readUInt32LE(o + 16);
      const rawPointer = buf.readUInt32LE(o + 20);
      const rawEnd = Math.min(buf.length, rawPointer + rawSize);
      const raw = rawSize && rawPointer < buf.length ? buf.subarray(rawPointer, Math.min(rawEnd, rawPointer + 1024 * 1024)) : Buffer.alloc(0);
      const entropyBytes = Math.min(raw.length, entropyBudget);
      const sectionEntropy = entropyBytes ? entropy(raw.subarray(0, entropyBytes)) : 0;
      entropyBudget -= entropyBytes;
      sections.push({
        name, virtualAddress, virtualSize, rawSize, rawPointer,
        entropy: sectionEntropy,
        characteristics: buf.readUInt32LE(o + 36),
        flags: sectionFlags(buf.readUInt32LE(o + 36)),
      });
    }

    const importDir = dir(1);
    const imports = { dlls: [], total: 0 };
    if (importDir.rva) {
      const seen = new Set();
      for (let i = 0; i < 64; i++) {
        const off = rvaToOffset(importDir.rva + i * 20, sections, sizeOfHeaders);
        if (off == null || off + 20 > buf.length) break;
        const nameRva = buf.readUInt32LE(off + 12);
        const thunkRva = buf.readUInt32LE(off) || buf.readUInt32LE(off + 16);
        if (!nameRva && !thunkRva) break;
        const dllName = readCString(buf, rvaToOffset(nameRva, sections, sizeOfHeaders), 256) || '<unnamed>';
        if (seen.has(dllName)) continue;
        seen.add(dllName);
        const functions = [];
        if (thunkRva) {
          const step = bits === 64 ? 8 : 4;
          for (let j = 0; j < 512; j++) {
            const toff = rvaToOffset(thunkRva + j * step, sections, sizeOfHeaders);
            if (toff == null || toff + step > buf.length) break;
            if (bits === 64) {
              const val = buf.readBigUInt64LE(toff);
              if (val === 0n) break;
              if (val & (1n << 63n)) { functions.push('#' + String(val & 0xffffn)); continue; }
              const nameOff = rvaToOffset(Number(val & 0x7fffffffn), sections, sizeOfHeaders);
              functions.push(nameOff == null ? '<bad-rva>' : (readCString(buf, nameOff + 2, 128) || '<unnamed>'));
            } else {
              const val = buf.readUInt32LE(toff);
              if (!val) break;
              if (val & 0x80000000) { functions.push('#' + (val & 0xffff)); continue; }
              const nameOff = rvaToOffset(val & 0x7fffffff, sections, sizeOfHeaders);
              functions.push(nameOff == null ? '<bad-rva>' : (readCString(buf, nameOff + 2, 128) || '<unnamed>'));
            }
          }
        }
        imports.dlls.push({ name: dllName, functions });
      }
      imports.total = imports.dlls.reduce((a, d) => a + d.functions.length, 0);
    }

    const exports = [];
    const exportDir = dir(0);
    if (exportDir.rva && exportDir.size) {
      const expOff = rvaToOffset(exportDir.rva, sections, sizeOfHeaders);
      if (expOff != null && expOff + 40 <= buf.length) {
        const numberOfNames = buf.readUInt32LE(expOff + 24);
        const namesOff = rvaToOffset(buf.readUInt32LE(expOff + 32), sections, sizeOfHeaders);
        if (namesOff != null) {
          const nameLimit = Math.min(numberOfNames, 4096);
          for (let i = 0; i < nameLimit; i++) {
            const entry = namesOff + i * 4;
            if (entry + 4 > buf.length) break;
            const nameOff = rvaToOffset(buf.readUInt32LE(entry), sections, sizeOfHeaders);
            if (nameOff == null) continue;
            const name = readCString(buf, nameOff, 128);
            if (name) exports.push(name);
          }
        }
      }
    }

    const timestampDate = timestamp ? new Date(timestamp * 1000) : null;
    const timestampIso = timestampDate && !isNaN(timestampDate) && timestampDate.getFullYear() >= 1990 && timestampDate.getFullYear() <= 2100
      ? timestampDate.toISOString() : null;
    const security = dir(4);

    return {
      ok: true,
      bits,
      arch: machineName(machine),
      machine,
      numberOfSections,
      sectionsCapped: numberOfSections > sectionLimit,
      timestamp: { raw: timestamp, iso: timestampIso },
      characteristics,
      subsystem: subsystemName(subsystem),
      dllCharacteristics: dllFlags(dllCharacteristics),
      entryPoint: '0x' + entryPoint.toString(16),
      imageBase: '0x' + imageBase.toString(16),
      sizeOfHeaders,
      sections,
      imports,
      exports,
      dotnet: dir(14).rva > 0,
      signed: security.rva > 0 && security.size > 0,
      signatureSize: security.size,
      parseError: null,
    };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

function parseELF(buf) {
  try {
    const bits = buf[4] === 2 ? 64 : 32;
    const le = buf[5] === 1;
    const r16 = (o) => le ? buf.readUInt16LE(o) : buf.readUInt16BE(o);
    const r32 = (o) => le ? buf.readUInt32LE(o) : buf.readUInt32BE(o);
    const r64 = (o) => le ? buf.readBigUInt64LE(o) : buf.readBigUInt64BE(o);
    const type = r16(16);
    const machine = r16(18);
    const entry = bits === 64 ? r64(24) : BigInt(r32(24));
    const shoff = bits === 64 ? Number(r64(40)) : r32(32);
    const shentsize = r16(bits === 64 ? 58 : 46);
    const shnum = r16(bits === 64 ? 60 : 48);
    const shstrndx = r16(bits === 64 ? 62 : 50);
    const sections = [];
    let shstrOff = 0, shstrSize = 0;
    if (shoff && shnum && shoff + shnum * shentsize <= buf.length) {
      const secAt = (i) => shoff + i * shentsize;
      const sh = (i) => {
        const o = secAt(i);
        if (bits === 64) {
          return { nameOff: r32(o), type: r32(o + 4), flags: Number(r64(o + 8)), addr: Number(r64(o + 16)), offset: Number(r64(o + 24)), size: Number(r64(o + 32)) };
        }
        return { nameOff: r32(o), type: r32(o + 4), flags: r32(o + 8), addr: r32(o + 12), offset: r32(o + 16), size: r32(o + 20) };
      };
      const strSec = shstrndx < shnum ? sh(shstrndx) : null;
      if (strSec) { shstrOff = strSec.offset; shstrSize = strSec.size; }
      const nameAt = (off) => {
        if (!shstrOff || off >= shstrSize) return '';
        return readCString(buf, shstrOff + off, 128);
      };
      for (let i = 0; i < shnum && sections.length < 64; i++) {
        const s = sh(i);
        if (!s || s.offset + s.size > buf.length) continue;
        const name = nameAt(s.nameOff) || '<unnamed>';
        const raw = s.type === 1 && s.size ? buf.subarray(s.offset, Math.min(buf.length, s.offset + Math.min(s.size, 1024 * 1024))) : Buffer.alloc(0);
        sections.push({
          name, type: s.type, flags: s.flags, address: s.addr, offset: s.offset, size: s.size,
          access: { read: true, write: !!(s.flags & 1), execute: !!(s.flags & 4) },
          entropy: raw.length ? entropy(raw) : 0,
        });
      }
    }
    return {
      ok: true,
      bits,
      arch: elfMachine(machine),
      machine,
      type: elfType(type),
      entryPoint: '0x' + entry.toString(16),
      sections,
      parseError: null,
    };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

function parseMachO(buf) {
  try {
    const magic = buf.readUInt32BE(0);
    const fat = magic === 0xcafebabe;
    if (fat) {
      const count = buf.readUInt32BE(4);
      const arches = [];
      for (let i = 0; i < Math.min(count, 8); i++) {
        const o = 8 + i * 20;
        if (o + 20 > buf.length) break;
        arches.push({ cputype: buf.readUInt32BE(o), cpusubtype: buf.readUInt32BE(o + 4) });
      }
      return { ok: true, fat: true, bits: 0, arch: 'universal', arches, sections: [], parseError: null };
    }
    const le = magic === 0xcefaedfe || magic === 0xcffaedfe;
    const is64 = magic === 0xfeedfacf || magic === 0xcffaedfe;
    const r32 = (o) => le ? buf.readUInt32LE(o) : buf.readUInt32BE(o);
    const cputype = r32(4);
    const filetype = r32(12);
    const ncmds = r32(16);
    return {
      ok: true,
      fat: false,
      bits: is64 ? 64 : 32,
      arch: machoArch(cputype),
      cputype,
      filetype,
      ncmds,
      sections: [],
      parseError: null,
    };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

function extractStrings(buf, opts) {
  opts = opts || {};
  const deadline = opts.deadline || 0;
  const over = () => Boolean(deadline) && Date.now() > deadline;
  const end = Math.min(buf.length, MAX_STRING_SCAN);
  const ascii = [];
  const utf16 = [];
  const seen = new Set();
  let cur = '';
  for (let i = 0; i < end; i++) {
    if ((i & 0xffff) === 0 && over()) break;
    const b = buf[i];
    if (b >= 0x20 && b <= 0x7e) {
      if (cur.length < MAX_STRING_LEN) cur += String.fromCharCode(b);
    } else {
      // Only retain strings while the cap allows: an unbounded seen set
      // defeats the caps and can exhaust memory.
      if (cur.length >= 5 && ascii.length < MAX_STRINGS && !seen.has(cur)) { seen.add(cur); ascii.push(cur); }
      cur = '';
    }
  }
  if (cur.length >= 5 && ascii.length < MAX_STRINGS && !seen.has(cur)) { seen.add(cur); ascii.push(cur); }

  let u = '';
  for (let i = 0; i + 1 < end;) {
    if ((i & 0xffff) === 0 && over()) break;
    const lo = buf[i], hi = buf[i + 1];
    if (hi === 0 && lo >= 0x20 && lo <= 0x7e) {
      if (u.length < MAX_STRING_LEN) u += String.fromCharCode(lo);
      i += 2;
    } else {
      if (u.length >= 5 && utf16.length < MAX_STRINGS && !seen.has(u)) { seen.add(u); utf16.push(u); }
      u = '';
      i++;
    }
  }
  if (u.length >= 5 && utf16.length < MAX_STRINGS && !seen.has(u)) utf16.push(u);
  return { ascii, utf16, scannedBytes: end, capped: buf.length > end };
}

function analyzeStrings(strings, opts) {
  opts = opts || {};
  const sampleStem = opts.sampleName ? path.parse(opts.sampleName).name.toLowerCase() : '';
  const exclude = opts.exclude instanceof Set ? opts.exclude : new Set();
  const all = strings.ascii.concat(strings.utf16).filter((s) => {
    const low = s.toLowerCase();
    return !exclude.has(low) && !low.startsWith('api-ms-win-');
  });
  const joined = all.join('\n');
  const iocs = ioc.extract(joined.slice(0, 2 * 1024 * 1024));
  iocs.url = iocs.url.filter((u) => !BENIGN_URL_PREFIXES.some((prefix) => u.toLowerCase().startsWith(prefix)));
  // Version strings and ASN.1 OIDs look like IPv4; keep addresses only when a
  // URL or network-context string mentions them.
  const netWords = ['http://', 'https://', 'ftp://', 'connect', 'socket', 'host', 'server', 'address', 'gate', 'remote'];
  // One pass over network-context strings instead of (ips x strings):
  // collect every IPv4-shaped token once, then intersect with the extracted IOC list.
  const netContext = all.filter((s) => /^https?:\/\//i.test(s) || netWords.some((w) => s.toLowerCase().includes(w)));
  const seenIps = new Set();
  const ipTokenRe = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
  const netJoined = netContext.join('\n');
  let ipm;
  while ((ipm = ipTokenRe.exec(netJoined))) seenIps.add(ipm[0]);
  iocs.ipv4 = iocs.ipv4.filter((v) => {
    if (/\.(0\.0|255)$/.test(v) || v.startsWith('0.')) return false;
    return seenIps.has(v);
  });
  const deadline = opts.deadline || 0;
  const over = () => Boolean(deadline) && Date.now() > deadline;
  const groups = {};
  const suspicious = [];
  const seen = new Set();
  for (const [group, tokens] of Object.entries(KEYWORDS)) {
    groups[group] = [];
    for (const s of all) {
      if (over()) break;
      const low = s.toLowerCase();
      // The sample's own name is baseline context, not a suspicious string.
      if (sampleStem.length >= 4 && low.includes(sampleStem)) continue;
      const hit = tokens.find((t) => low.includes(t));
      if (!hit) continue;
      if (groups[group].length < 40) groups[group].push({ string: s.slice(0, 200), token: hit });
      const key = group + ':' + s;
      if (!seen.has(key) && suspicious.length < 120) { seen.add(key); suspicious.push({ group, token: hit, string: s.slice(0, 200) }); }
    }
  }
  const paths = [];
  const registry = [];
  const pathRe = /\b[A-Za-z]:\\(?:[^\\/:*?"<>|\r\n]+\\){0,6}[^\\/:*?"<>|\r\n]{1,120}/g;
  const regRe = /\b(?:HKEY_[A-Z_]+|HKLM|HKCU|HKCR)\\[^\r\n"]{3,180}/g;
  let m;
  let guard = 0;
  while ((m = pathRe.exec(joined)) && guard++ < 500 && paths.length < 30) paths.push(m[0]);
  guard = 0;
  while ((m = regRe.exec(joined)) && guard++ < 500 && registry.length < 30) registry.push(m[0]);
  return { iocs, groups, suspicious, paths: [...new Set(paths)], registry: [...new Set(registry)] };
}

function severityWeight(s) { return s === 'high' ? 25 : s === 'medium' ? 10 : s === 'low' ? 4 : 0; }

function scoreBreakdown(findings) {
  return (findings || []).map((f) => ({
    rule: f.id,
    severity: f.severity,
    weight: severityWeight(f.severity),
  }));
}

function buildFindings(r) {
  const findings = [];
  const ids = new Set();
  const add = (id, severity, title, evidence, why) => {
    if (ids.has(id)) return;
    ids.add(id);
    findings.push({ id, severity, title, evidence: String(evidence || ''), why: String(why || '') });
  };

  if (r.format === 'PE') {
    const pe = r.technical.pe;
    if (!pe.ok) add('PE-PARSE', 'medium', 'PE header could not be parsed', pe.error, 'Malformed or non-standard headers can indicate tampering or packing.');
    if (pe.ok) {
      const rwx = pe.sections.filter((s) => s.flags.write && s.flags.execute);
      if (rwx.length) add('PE-RWX', 'high', 'Writable and executable section(s)', rwx.map((s) => s.name + ' entropy=' + s.entropy).join(', '), 'RWX sections are uncommon in normal builds and are used for runtime code injection or unpacking.');
      const packed = pe.sections.filter((s) => PACKER_SECTIONS.includes(s.name.toLowerCase().replace(/\.+$/, '')));
      if (packed.length) add('PE-PACKER', 'high', 'Packer section name(s) observed', packed.map((s) => s.name).join(', '), 'Known packer section names usually mean the original code is compressed or encrypted.');
      const highEntropy = pe.sections.filter((s) => s.rawSize >= 4096 && s.entropy >= 7.2);
      if (highEntropy.length) add('PE-ENTROPY', 'medium', 'High-entropy section(s)', highEntropy.map((s) => s.name + '=' + s.entropy).join(', '), 'High entropy suggests compressed or encrypted content; confirm with unpacking or dynamic analysis.');
      const names = pe.imports.dlls.flatMap((d) => d.functions.map((f) => d.name + '!' + f));
      const exportSet = new Set((pe.exports || []).map((name) => name.toLowerCase()));
      const hits = names
        .filter((n) => SUSPICIOUS_IMPORTS.some((s) => n.toLowerCase().includes(s.toLowerCase())))
        .filter((n) => !exportSet.has(String(n.split('!').pop() || '').toLowerCase()));
      if (hits.length) add('PE-IMPORTS', 'medium', 'Security-relevant imports', hits.slice(0, 12).join(', ') + (hits.length > 12 ? ' …' : ''), 'These APIs can allocate/execute memory, inject into processes, persist, or download content. Legitimate software uses them too.');
      if (!pe.imports.total) add('PE-NO-IMPORTS', 'low', 'No import table', 'The import directory is empty or unreadable.', 'Packers and shellcode loaders often resolve APIs dynamically instead of importing them.');
      if (!pe.signed) add('PE-UNSIGNED', 'info', 'No embedded Authenticode signature', 'Security directory is absent or empty.', 'Windows catalog signatures are not checked here; absence of an embedded signature is context, not proof of malice.');
      if (pe.signed) add('PE-SIGNED', 'info', 'Embedded Authenticode signature present', 'Signature presence is not verification.', 'Signed binaries can still be malicious; treat this as context, not trust.');
      if (pe.timestamp.raw === 0 || !pe.timestamp.iso) add('PE-TIMESTAMP', 'low', 'Missing or implausible PE timestamp', 'raw=' + pe.timestamp.raw, 'A zero or impossible timestamp can indicate a manipulated or generated PE.');
      if (pe.dotnet) add('PE-DOTNET', 'info', 'Managed .NET assembly', 'COM descriptor directory is present.', 'Managed binaries need a .NET-aware decompiler such as dnSpy or ILSpy.');
    }
  } else if (r.format === 'ELF') {
    const elf = r.technical.elf;
    if (!elf.ok) add('ELF-PARSE', 'medium', 'ELF header could not be parsed', elf.error, 'Malformed headers can indicate corruption or deliberate obfuscation.');
    if (elf.ok) {
      const rwx = elf.sections.filter((s) => (s.flags & 1) && (s.flags & 4));
      if (rwx.length) add('ELF-RWX', 'high', 'Writable and executable ELF section(s)', rwx.map((s) => s.name).join(', '), 'RWX sections are used for runtime code patching or injection.');
      const highEntropy = elf.sections.filter((s) => s.type === 1 && s.size >= 4096 && s.entropy >= 7.2);
      if (highEntropy.length) add('ELF-ENTROPY', 'medium', 'High-entropy ELF section(s)', highEntropy.map((s) => s.name + '=' + s.entropy).join(', '), 'Compressed or encrypted content; confirm with unpacking or dynamic analysis.');
    }
  } else if (r.format === 'Mach-O') {
    if (!r.technical.macho.ok) add('MACHO-PARSE', 'medium', 'Mach-O header could not be parsed', r.technical.macho.error, 'Malformed headers can indicate corruption or obfuscation.');
  } else if (r.format === 'DOS') {
    add('DOS-ONLY', 'low', 'DOS executable without a PE header', 'MZ signature present, PE signature absent.', 'Legacy or intentionally stubbed executable; confirm the file type before running it.');
  } else if (r.technical.script) {
    // Script formats are covered by SCRIPT-* findings below.
  } else if (r.technical.archive || r.format === 'ZIP' || r.format === 'APK' || r.format === 'OOXML') {
    // Archive / Office / APK formats are covered by ARCHIVE-*, OOXML-*, APK-* findings below.
  } else if (r.format === 'OLE') {
    // OLE macro/embedded findings are covered below.
  } else if (r.format === 'DEX') {
    // DEX metadata is covered below.
  } else {
    add('FORMAT-UNKNOWN', 'low', 'Unrecognized file format', 'Magic bytes do not match PE, ELF, Mach-O, scripts, archives, Office, or DEX formats.', 'This build triages executables, scripts, archives, Office documents, APK/DEX, and OLE files; other formats are not parsed.');
  }
  for (const f of formats.buildFormatFindings(r)) add(f.id, f.severity, f.title, f.evidence, f.why);

  const s = r.indicators;
  if (s.groups.persistence.length) add('STR-PERSIST', 'medium', 'Persistence-related strings', s.groups.persistence.slice(0, 6).map((x) => x.string).join(' | '), 'Strings referencing scheduled tasks, Run keys, or service creation can indicate persistence setup.');
  if (s.groups.injection.length) add('STR-INJECT', 'medium', 'Injection-related strings', s.groups.injection.slice(0, 6).map((x) => x.string).join(' | '), 'These strings align with process injection or memory manipulation workflows.');
  if (s.groups.execution.length) add('STR-EXEC', 'low', 'Command/interpreter strings', s.groups.execution.slice(0, 6).map((x) => x.string).join(' | '), 'Scripting and command interpreters are common in installers and also in loaders.');
  if (s.groups.antiAnalysis.length) add('STR-ANTI', 'low', 'Anti-analysis strings', s.groups.antiAnalysis.slice(0, 6).map((x) => x.string).join(' | '), 'Debugger/VM checks are used by both protectors and malware.');
  if (s.urls.length) add('IOC-URL', 'low', 'Embedded URL(s)', s.urls.slice(0, 5).join(', '), 'URLs in a binary may be update endpoints, telemetry, or command-and-control; correlate before judging.');
  if (s.ips.length) add('IOC-IP', 'low', 'Embedded IPv4 address(es)', s.ips.slice(0, 5).join(', '), 'Hard-coded IPs are worth checking against threat intelligence.');

  return findings;
}

function scoreFindings(findings) {
  return Math.min(100, (findings || []).reduce((a, f) => a + severityWeight(f.severity), 0));
}

function verdictFor(score) {
  if (score >= 60) return 'High-risk static indicators';
  if (score >= 30) return 'Suspicious static indicators';
  if (score >= 10) return 'Review recommended';
  return 'No strong static indicators';
}

function triage(filePath, opts) {
  opts = opts || {};
  const deadline = Date.now() + (Number(opts.timeoutMs) || Number(process.env.QUARSCOPE_RE_TRIAGE_TIMEOUT_MS) || 20000);
  const abs = path.resolve(String(filePath || ''));
  let st;
  try { st = fs.statSync(abs); } catch (e) { return { ok: false, error: 'file not found: ' + abs }; }
  if (!st.isFile()) return { ok: false, error: 'not a file: ' + abs };
  if (st.size > MAX_FILE_BYTES) return { ok: false, error: 'file too large for this build (max 256 MB): ' + abs };
  let buf;
  try { buf = fs.readFileSync(abs); } catch (e) { return { ok: false, error: 'read failed: ' + String(e.message || e) }; }

  const fmt = detectFormat(buf, abs);
  const hashes = { md5: sha('md5', buf), sha1: sha('sha1', buf), sha256: sha('sha256', buf) };
  let pe = null, elf = null, macho = null;
  let formatName = fmt.format;
  let script = null, archive = null, office = null, ole = null, dex = null, dotnet = null;
  let extraText = '';
  if (formatName === 'PE') {
    pe = parsePE(buf);
    if (pe && pe.ok && pe.dotnet) dotnet = formats.parseDotnet(buf, pe);
  } else if (formatName === 'ELF') elf = parseELF(buf);
  else if (formatName === 'Mach-O') macho = parseMachO(buf);
  else if (formatName === 'ZIP') {
    archive = formats.parseZip(buf);
    const z = formats.analyzeZip(buf, archive);
    formatName = z.format;
    office = z.office;
    extraText = z.extraText || '';
    archive = Object.assign({}, archive, { kind: archive.kind || z.format.toLowerCase() });
  } else if (formatName === 'OLE') {
    ole = formats.parseOle(buf);
  } else if (formatName === 'DEX') {
    dex = formats.parseDex(buf);
  } else if (formats.isScriptFormat(formatName)) {
    script = formats.parseScript(buf, formatName);
  }

  const rawStrings = extractStrings(buf, { deadline });
  if (extraText) {
    const extra = extractStrings(Buffer.from(extraText, 'utf8'), { deadline });
    rawStrings.ascii = rawStrings.ascii.concat(extra.ascii).slice(0, MAX_STRINGS);
    rawStrings.utf16 = rawStrings.utf16.concat(extra.utf16).slice(0, MAX_STRINGS);
  }
  const strings = rawStrings;
  const peNames = new Set();
  if (pe && pe.ok) {
    for (const name of (pe.exports || [])) peNames.add(name.toLowerCase());
    for (const dll of (pe.imports.dlls || [])) {
      for (const name of (dll.functions || [])) peNames.add(String(name).toLowerCase());
    }
  }
  const indicators = analyzeStrings(strings, { sampleName: path.basename(abs), exclude: peNames, deadline });
  const publicArchive = archive ? formats.publicArchive(archive) : null;
  const technical = {
    pe, elf, macho, script, archive: publicArchive, office, ole, dotnet, dex,
    sections: pe && pe.ok ? pe.sections : (elf && elf.ok ? elf.sections : (macho && macho.ok ? macho.sections : [])),
  };
  const result = {
    ok: true,
    schema: SCHEMA,
    generatedAt: new Date().toISOString(),
    engine: { name: 'QuarScope RE', version: PRODUCT_VERSION, harnessVersion: VERSION, rulesVersion: RULES_VERSION },
    input: { path: abs, name: path.basename(abs), size: buf.length, hashes },
    format: formatName,
    arch: (pe && pe.ok && pe.arch) || (elf && elf.ok && elf.arch) || (macho && macho.ok && macho.arch) || 'unknown',
    bits: (pe && pe.ok && pe.bits) || (elf && elf.ok && elf.bits) || (macho && macho.ok && macho.bits) || 0,
    fileEntropy: entropy(buf.subarray(0, Math.min(buf.length, 4 * 1024 * 1024))),
    technical,
    indicators: {
      urls: indicators.iocs.url.slice(0, 20),
      ips: indicators.iocs.ipv4.slice(0, 20),
      domains: indicators.iocs.domain.slice(0, 20),
      paths: indicators.paths,
      registry: indicators.registry,
      groups: indicators.groups,
      suspicious: indicators.suspicious,
    },
    strings: { asciiCount: strings.ascii.length, utf16Count: strings.utf16.length, scannedBytes: strings.scannedBytes, capped: strings.capped },
    findings: [],
    score: 0,
    verdict: '',
    limitations: [],
  };
  result.findings = buildFindings(result);
  result.scoreBreakdown = scoreBreakdown(result.findings);
  result.scoreRaw = result.scoreBreakdown.reduce((sum, item) => sum + item.weight, 0);
  result.score = Math.min(100, result.scoreRaw);
  result.verdict = verdictFor(result.score);
  result.limitations = [
    'Static heuristic triage only; this is not a malware verdict.',
    'No execution, unpacking, emulation, or dynamic behavior analysis.',
    'Embedded Authenticode signatures are detected but not cryptographically verified; catalog signatures are not checked.',
    'Imports and strings are capability signals; legitimate software can match the same patterns.',
    'A PE file\'s own exports and imports, API-set names, and common Microsoft schema/CRL URLs are excluded from string scoring; signature presence is context, not verification.',
    'Parser caps: files over 256 MB are rejected; PE sections are capped at 512; section entropy is capped at 64 MB; strings are scanned from the first 64 MB.',
    'No wall-clock timeout is imposed; use an isolated VM for hostile samples.',
  ];
  if (strings.capped) result.limitations.push('Sample is larger than 64 MB; only the first 64 MB was scanned for strings.');
  if (result.technical.script) result.limitations.push('Script triage uses static pattern matching only; encoded or obfuscated payloads are not fully decoded or executed.');
  if (result.technical.archive) result.limitations.push('Archive entries come from the ZIP central directory; nested archives are not recursively unpacked and entry content reads are capped at 8 MB.');
  if (result.format === 'OOXML') result.limitations.push('Office macro, embedded-object, and external-relationship checks are heuristic; VBA code is not decompiled or executed.');
  if (result.format === 'OLE') result.limitations.push('OLE compound-file checks use string indicators only; streams are not parsed or executed.');
  if (result.format === 'APK') result.limitations.push('APK manifest permissions and DEX header counts are parsed heuristically; code is not decompiled or executed.');
  if (result.technical.dotnet) result.limitations.push('Basic .NET metadata only (CLI header, metadata version, strings heap sample); IL is not decompiled.');
  return result;
}

function esc(v) {
  return String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').slice(0, 400);
}

function formatBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}

function toMarkdown(r) {
  if (!r || !r.ok) return '# Triage failed\n\n' + esc(r && r.error);
  const pe = r.technical.pe;
  const elf = r.technical.elf;
  const lines = [];
  lines.push('# Static triage — ' + esc(r.input.name));
  lines.push('');
  lines.push('_Generated offline by ' + esc(r.engine.name) + ' v' + esc(r.engine.version || r.engine.harnessVersion) + ' at ' + esc(r.generatedAt) + '._');
  lines.push('');
  lines.push('## Verdict');
  lines.push('');
  lines.push('**' + esc(r.verdict) + '** — static review score **' + r.score + '/100**');
  lines.push('');
  lines.push('> Static heuristics only. Not a malware verdict. A clean score does not prove the file is safe.');
  lines.push('');
  lines.push('## File');
  lines.push('');
  lines.push('| Field | Value |');
  lines.push('|---|---|');
  lines.push('| Name | `' + esc(r.input.name) + '` |');
  lines.push('| Path | `' + esc(r.input.path) + '` |');
  lines.push('| Size | ' + formatBytes(r.input.size) + ' |');
  lines.push('| Format | ' + esc(r.format) + (r.bits ? ' / ' + r.bits + '-bit' : '') + ' |');
  lines.push('| Architecture | ' + esc(r.arch) + ' |');
  lines.push('| File entropy | ' + r.fileEntropy + ' / 8 |');
  if (pe && pe.ok) {
    lines.push('| Subsystem | ' + esc(pe.subsystem) + ' |');
    lines.push('| Entry point | `' + esc(pe.entryPoint) + '` |');
    lines.push('| Image base | `' + esc(pe.imageBase) + '` |');
    lines.push('| Compile timestamp | ' + esc(pe.timestamp.iso || pe.timestamp.raw || 'not set') + ' |');
    lines.push('| Authenticode (embedded) | ' + (pe.signed ? 'present (not verified)' : 'not present; catalog signatures are not checked') + ' |');
    lines.push('| .NET | ' + (pe.dotnet ? 'yes' : 'no') + ' |');
    lines.push('| Imports | ' + pe.imports.dlls.length + ' DLL(s), ' + pe.imports.total + ' function(s) |');
  }
  if (elf && elf.ok) {
    lines.push('| ELF type | ' + esc(elf.type) + ' |');
    lines.push('| Entry point | `' + esc(elf.entryPoint) + '` |');
  }
  lines.push('');
  lines.push('## Hashes');
  lines.push('');
  lines.push('| Algorithm | Value |');
  lines.push('|---|---|');
  for (const k of ['sha256', 'sha1', 'md5']) lines.push('| ' + k.toUpperCase() + ' | `' + esc(r.input.hashes[k]) + '` |');
  lines.push('');
  const sections = r.technical.sections || [];
  if (sections.length) {
    lines.push('## Sections');
    lines.push('');
    lines.push('| Name | Virtual address | Raw size | Entropy | Flags |');
    lines.push('|---|---:|---:|---:|---|');
    for (const s of sections.slice(0, 30)) {
      const f = s.flags && typeof s.flags === 'object' ? s.flags : (s.access || {});
      const flags = [f.read && 'R', f.write && 'W', f.execute && 'X'].filter(Boolean).join('') || '-';
      lines.push('| `' + esc(s.name) + '` | `0x' + Number(s.virtualAddress || s.address || 0).toString(16) + '` | ' + formatBytes(s.rawSize || s.size || 0) + ' | ' + (s.entropy || 0) + ' | ' + flags + ' |');
    }
    if (sections.length > 30) lines.push('| _… ' + (sections.length - 30) + ' more_ | | | | |');
    lines.push('');
  }
  if (pe && pe.ok && pe.imports.dlls.length) {
    lines.push('## Imports');
    lines.push('');
    lines.push('| DLL | Functions | Security-relevant |');
    lines.push('|---|---:|---|');
    for (const d of pe.imports.dlls.slice(0, 15)) {
      const hits = d.functions.filter((f) => SUSPICIOUS_IMPORTS.some((s) => f.toLowerCase().includes(s.toLowerCase())));
      lines.push('| `' + esc(d.name) + '` | ' + d.functions.length + ' | ' + (hits.length ? '`' + esc(hits.slice(0, 6).join(', ')) + '`' : '-') + ' |');
    }
    if (pe.imports.dlls.length > 15) lines.push('| _… ' + (pe.imports.dlls.length - 15) + ' more_ | | |');
    lines.push('');
  }
  const tech = r.technical || {};
  if (tech.script && tech.script.ok) {
    lines.push('## Script details');
    lines.push('');
    lines.push('- **Language:** ' + esc(tech.script.language));
    lines.push('- **Lines:** ' + tech.script.lineCount);
    const active = Object.entries(tech.script.features || {}).filter(([, v]) => v).map(([k]) => k);
    lines.push('- **Features observed:** ' + (active.length ? active.map((x) => '`' + esc(x) + '`').join(', ') : 'none'));
    lines.push('');
  }
  if (tech.archive) {
    const a = tech.archive;
    lines.push('## Archive contents');
    lines.push('');
    lines.push('- **Kind:** ' + esc(a.kind || 'zip') + ' - **Entries:** ' + (a.totalEntries || 0) + ' - **Uncompressed:** ' + formatBytes(a.totalUncompressed || 0) + ' - **Encrypted:** ' + (a.encrypted ? 'yes' : 'no'));
    if (a.error) lines.push('- **Parse note:** ' + esc(a.error));
    if (a.kind === 'apk') {
      if (a.package) lines.push('- **Package:** `' + esc(a.package) + '`');
      lines.push('- **DEX classes:** ' + (a.dexClasses || 0) + ' - **Methods:** ' + (a.dexMethodIds || 0) + ' - **Strings:** ' + (a.dexStringIds || 0));
      if (a.riskyPermissions && a.riskyPermissions.length) lines.push('- **Risky permissions:** ' + a.riskyPermissions.map((p) => '`' + esc(p) + '`').join(', '));
      if (a.permissions && a.permissions.length) lines.push('- **Permissions (first 20):** ' + a.permissions.slice(0, 20).map((p) => '`' + esc(p) + '`').join(', '));
    }
    if (a.entries && a.entries.length) {
      lines.push('');
      lines.push('| Entry | Size | Compressed | Method | Encrypted |');
      lines.push('|---|---:|---:|---|---|');
      for (const e of a.entries.slice(0, 30)) {
        lines.push('| `' + esc(e.name) + '` | ' + formatBytes(e.size || 0) + ' | ' + formatBytes(e.compressedSize || 0) + ' | ' + esc(e.method || '-') + ' | ' + (e.encrypted ? 'yes' : 'no') + ' |');
      }
      if ((a.totalEntries || a.entries.length) > 30) lines.push('| _(... ' + ((a.totalEntries || a.entries.length) - 30) + ' more)_ | | | | |');
    }
    lines.push('');
  }
  if (tech.office && ((tech.office.macroEntries || []).length || (tech.office.embeddedEntries || []).length || (tech.office.externalTargets || []).length || (tech.office.suspiciousNames || []).length)) {
    const o = tech.office;
    lines.push('## Office document details');
    lines.push('');
    if ((o.macroEntries || []).length) lines.push('- **Macro entries:** ' + o.macroEntries.map((x) => '`' + esc(x) + '`').join(', '));
    if ((o.embeddedEntries || []).length) lines.push('- **Embedded/ActiveX entries:** ' + o.embeddedEntries.map((x) => '`' + esc(x) + '`').join(', '));
    if ((o.externalTargets || []).length) lines.push('- **External targets:** ' + o.externalTargets.map((x) => '`' + esc(x) + '`').join(', '));
    if ((o.suspiciousNames || []).length) lines.push('- **Suspicious entry names:** ' + o.suspiciousNames.map((x) => '`' + esc(x) + '`').join(', '));
    lines.push('');
  }
  if (tech.ole) {
    lines.push('## OLE document details');
    lines.push('');
    lines.push('- **Kind:** ' + esc(tech.ole.kind || 'OLE compound file'));
    if ((tech.ole.macroIndicators || []).length) lines.push('- **Macro indicators:** ' + tech.ole.macroIndicators.map((x) => '`' + esc(x) + '`').join(', '));
    if ((tech.ole.embeddedIndicators || []).length) lines.push('- **Embedded-object indicators:** ' + tech.ole.embeddedIndicators.map((x) => '`' + esc(x) + '`').join(', '));
    lines.push('');
  }
  if (tech.dex && tech.dex.ok) {
    lines.push('## DEX details');
    lines.push('');
    lines.push('- **Version:** `' + esc(tech.dex.version) + '` - **Strings:** ' + tech.dex.stringIds + ' - **Types:** ' + tech.dex.typeIds + ' - **Methods:** ' + tech.dex.methodIds + ' - **Classes:** ' + tech.dex.classDefs);
    lines.push('');
  }
  if (tech.dotnet && tech.dotnet.ok) {
    const d = tech.dotnet;
    lines.push('## .NET metadata');
    lines.push('');
    lines.push('- **Runtime:** ' + esc(d.runtimeVersion || 'unknown') + ' - **Metadata:** ' + esc(d.metadataVersion || 'unknown') + (d.versionString ? ' - **Version string:** `' + esc(d.versionString) + '`' : ''));
    if (d.streams && d.streams.length) lines.push('- **Streams:** ' + d.streams.map((x) => '`' + esc(x) + '`').join(', '));
    if (d.strings && d.strings.length) lines.push('- **Sample metadata strings (first 25):** ' + d.strings.slice(0, 25).map((x) => '`' + esc(x) + '`').join(', '));
    lines.push('');
  }
  const ind = r.indicators;
  const hasIndicators = ind.urls.length || ind.ips.length || ind.domains.length || ind.paths.length || ind.registry.length || ind.suspicious.length;
  if (hasIndicators) {
    lines.push('## Indicators');
    lines.push('');
    if (ind.urls.length) { lines.push('**URLs**'); lines.push(''); for (const u of ind.urls.slice(0, 10)) lines.push('- `' + esc(u) + '`'); lines.push(''); }
    if (ind.ips.length) { lines.push('**IPv4**'); lines.push(''); for (const u of ind.ips.slice(0, 10)) lines.push('- `' + esc(u) + '`'); lines.push(''); }
    if (ind.domains.length) { lines.push('**Domains**'); lines.push(''); lines.push(ind.domains.slice(0, 15).map((d) => '`' + esc(d) + '`').join(', ')); lines.push(''); }
    if (ind.registry.length) { lines.push('**Registry paths**'); lines.push(''); for (const u of ind.registry.slice(0, 10)) lines.push('- `' + esc(u) + '`'); lines.push(''); }
    if (ind.paths.length) { lines.push('**Filesystem paths**'); lines.push(''); for (const u of ind.paths.slice(0, 10)) lines.push('- `' + esc(u) + '`'); lines.push(''); }
    if (ind.suspicious.length) {
      lines.push('**Suspicious strings**');
      lines.push('');
      lines.push('| Group | String |');
      lines.push('|---|---|');
      for (const s of ind.suspicious.slice(0, 25)) lines.push('| ' + esc(s.group) + ' | `' + esc(s.string) + '` |');
      if (ind.suspicious.length > 25) lines.push('| _… ' + (ind.suspicious.length - 25) + ' more_ | |');
      lines.push('');
    }
  }
  const breakdown = Array.isArray(r.scoreBreakdown) ? r.scoreBreakdown : scoreBreakdown(r.findings);
  lines.push('## Score breakdown');
  lines.push('');
  if (breakdown.length) {
    lines.push('| Rule | Severity | Weight |');
    lines.push('|---|---|---:|');
    for (const item of breakdown) lines.push('| `' + esc(item.rule) + '` | ' + esc(item.severity) + ' | ' + item.weight + ' |');
    lines.push('| **Total** | | **' + r.score + '/100** |');
    if (Number(r.scoreRaw) > 100) {
      lines.push('');
      lines.push('_Raw weight ' + r.scoreRaw + ' was capped at 100._');
    }
  } else {
    lines.push('No rule weights matched.');
  }
  lines.push('');
  lines.push('## Findings');
  lines.push('');
  if (!r.findings.length) lines.push('No static findings matched the current rule set.');
  for (const f of r.findings) {
    const badge = { high: '**HIGH**', medium: '**MEDIUM**', low: '**LOW**', info: '**INFO**' }[f.severity] || f.severity;
    lines.push('### ' + badge + ' — ' + esc(f.title));
    lines.push('');
    lines.push('- **Rule:** `' + esc(f.id) + '`');
    lines.push('- **Evidence:** ' + esc(f.evidence));
    lines.push('- **Why it matters:** ' + esc(f.why));
    lines.push('');
  }
  lines.push('## Limitations');
  lines.push('');
  for (const l of r.limitations) lines.push('- ' + l);
  lines.push('');
  const body = canonicalReportBody(lines.join('\n'));
  const reportSha256 = sha('sha256', Buffer.from(body));
  r.reportSha256 = reportSha256;
  return body + [
    '',
    '## Evidence integrity',
    '',
    '- Report body SHA-256: `' + reportSha256 + '`',
    '- Verify: `quarscope-re verify <evidence.json> --report <report.md>`',
    '- Engine: ' + r.engine.name + ' ' + (r.engine.version || r.engine.harnessVersion) + ', rules v' + r.engine.rulesVersion,
    '- Schema: `' + r.schema + '`',
    '- Generated: ' + r.generatedAt,
    '',
  ].join('\n');
}

function safeName(name) {
  return String(name || 'sample').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'sample';
}

function writeEvidence(result, markdown, opts) {
  const md = markdown || toMarkdown(result);
  // Hash the report body, matching the integrity line printed in the report.
  const reportSha256 = sha('sha256', Buffer.from(canonicalReportBody(md)));
  result.reportSha256 = reportSha256;
  if (typeof opts === 'string') opts = { dir: opts };
  opts = opts || {};
  const dir = opts.dir || path.join(DATA_DIR, 're-evidence');
  fs.mkdirSync(dir, { recursive: true });
  // Keep every run in the default directory; case workspaces pass a stable base.
  const safeBase = opts.base ? String(opts.base).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) : '';
  const stamp = String(result.generatedAt || new Date().toISOString()).replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
  const base = safeBase || (safeName(result.input.name) + '-' + String(result.input.hashes.sha256 || 'nohash').slice(0, 12) + '-' + stamp);
  const jsonPath = path.join(dir, base + '.json');
  const mdPath = path.join(dir, base + '.md');
  const evidence = {
    schema: result.schema,
    generatedAt: result.generatedAt,
    engine: result.engine,
    input: result.input,
    format: result.format,
    arch: result.arch,
    bits: result.bits,
    score: result.score,
    scoreRaw: result.scoreRaw == null ? result.score : result.scoreRaw,
    scoreBreakdown: Array.isArray(result.scoreBreakdown) ? result.scoreBreakdown : [],
    verdict: result.verdict,
    findings: result.findings,
    indicators: result.indicators,
    sections: result.technical.sections,
    imports: result.technical.pe && result.technical.pe.ok ? result.technical.pe.imports : null,
    ...(result.technical.script ? { script: result.technical.script } : {}),
    ...(result.technical.archive ? { archive: result.technical.archive } : {}),
    ...(result.technical.office ? { office: result.technical.office } : {}),
    ...(result.technical.ole ? { ole: result.technical.ole } : {}),
    ...(result.technical.dotnet ? { dotnet: result.technical.dotnet } : {}),
    ...(result.technical.dex ? { dex: result.technical.dex } : {}),
    reportSha256,
    markdownPath: mdPath,
    limitations: result.limitations,
  };
  fs.writeFileSync(jsonPath, JSON.stringify(evidence, null, 2));
  fs.writeFileSync(mdPath, md);
  return { json: jsonPath, markdown: mdPath, reportSha256 };
}

let activeTriage = 0;
const triageQueue = [];
const MAX_CONCURRENT_TRIAGE = Math.max(1, Math.min(parseInt(process.env.QUARSCOPE_RE_TRIAGE_CONCURRENCY || '2', 10) || 2, 8));
function runTriageSlot(task) {
  // Bounded concurrency: each worker can hold a large sample and heap.
  return new Promise((resolve, reject) => {
    const start = () => {
      activeTriage++;
      task().then(resolve, reject).finally(() => {
        activeTriage--;
        const next = triageQueue.shift();
        if (next) next();
      });
    };
    if (activeTriage < MAX_CONCURRENT_TRIAGE) start();
    else triageQueue.push(start);
  });
}

async function triageInWorker(filePath, opts) {
  opts = opts || {};
  if (process.env.QUARSCOPE_RE_TRIAGE_WORKER === 'false') return triage(filePath, opts);
  const { Worker } = require('worker_threads');
  const path = require('path');
  const timeoutMs = Math.max(1000, Math.min(Number(opts.timeoutMs) || Number(process.env.QUARSCOPE_RE_TRIAGE_TIMEOUT_MS) || 20000, 300000));
  const maxMb = Math.max(64, Math.min(Number(opts.memoryMb) || 512, 4096));
  return runTriageSlot(() => new Promise((resolve) => {
    let settled = false;
    const w = new Worker(path.join(__dirname, 'triage_worker.js'), {
      workerData: { filePath },
      resourceLimits: { maxOldGenerationSizeMb: maxMb },
    });
    const done = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      w.terminate().catch(() => {});
      resolve(v);
    };
    const timer = setTimeout(() => done({ ok: false, error: 'triage timed out after ' + timeoutMs + 'ms' }), timeoutMs);
    w.on('message', done);
    w.on('error', (e) => done({ ok: false, error: String((e && e.message) || e) }));
    w.on('exit', (code) => { if (!settled && code !== 0) done({ ok: false, error: 'triage worker exited with ' + code }); });
  }));
}

function tools() {
  return [{
    name: 're_triage',
    description: 'Offline static triage of PE/ELF/Mach-O, scripts, ZIP/archives, APK/DEX, Office OOXML/OLE, and basic .NET metadata: hashes, indicators, findings, and a Markdown report with a JSON evidence bundle. Never executes samples or uses the network.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, write: { type: 'boolean' } }, required: ['path'] },
  }];
}

function dispatch(name, args) {
  if (name !== 're_triage') throw new Error('unknown re_triage tool: ' + name);
  const r = triage((args || {}).path);
  if (!r.ok) return r;
  const md = toMarkdown(r);
  if (!args || args.write !== false) r.evidence = writeEvidence(r, md);
  r.report = md;
  return r;
}

function machineName(m) {
  return ({ 0x14c: 'x86', 0x8664: 'x64', 0x1c0: 'ARM', 0xaa64: 'ARM64', 0x200: 'IA64' })[m] || 'machine-0x' + Number(m).toString(16);
}
function subsystemName(s) {
  return ({ 1: 'native', 2: 'GUI', 3: 'console', 9: 'Windows CE', 10: 'EFI' })[s] || 'subsystem-' + s;
}
function dllFlags(v) {
  return { aslr: !!(v & 0x40), dep: !!(v & 0x100), cfg: !!(v & 0x4000), highEntropyVa: !!(v & 0x20) };
}
function elfMachine(m) {
  return ({ 3: 'x86', 62: 'x64', 40: 'ARM', 183: 'ARM64', 8: 'MIPS', 243: 'RISC-V' })[m] || 'machine-' + m;
}
function elfType(t) {
  return ({ 1: 'relocatable', 2: 'executable', 3: 'shared object', 4: 'core' })[t] || 'type-' + t;
}
function machoArch(c) {
  return ({ 7: 'x86', 0x01000007: 'x64', 12: 'ARM', 0x0100000c: 'ARM64' })[c] || 'cpu-0x' + Number(c).toString(16);
}

module.exports = {
  SCHEMA, RULES_VERSION, MAX_FILE_BYTES, KEYWORDS,
  sha, entropy, detectFormat, extractStrings, analyzeStrings,
  buildFindings, scoreFindings, scoreBreakdown, verdictFor, triage, triageInWorker, toMarkdown,
  writeEvidence, tools, dispatch,
};
