// src/re_triage_formats.js
// Additional deterministic, offline format parsers for QuarScope RE:
// scripts, archives/ZIP, APK/DEX, Office OOXML/OLE, and basic .NET metadata.
// No external tools, no child processes, no network. All parsers are capped.
const path = require('path');
const zlib = require('zlib');

const MAX_ZIP_ENTRIES = 500;
const MAX_ZIP_ENTRY_READ = 8 * 1024 * 1024;
const MAX_ARCHIVE_TEXT = 2 * 1024 * 1024;
const MAX_DOTNET_STRINGS = 200;

const SCRIPT_EXT = {
  '.ps1': 'PowerShell', '.psm1': 'PowerShell', '.psd1': 'PowerShell',
  '.js': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.jsx': 'JavaScript',
  '.ts': 'JavaScript', '.tsx': 'JavaScript',
  '.vbs': 'VBScript', '.vbe': 'VBScript',
  '.bat': 'Batch', '.cmd': 'Batch',
  '.sh': 'Shell', '.bash': 'Shell', '.zsh': 'Shell',
  '.py': 'Python', '.pyw': 'Python',
};
const SCRIPT_FORMATS = new Set(Object.values(SCRIPT_EXT));
const SCRIPT_FEATURES = {
  encoded: [
    /(?:^|\s)-(?:e|en|enc|encodedcommand)\b/i, /frombase64string/i, /\[convert\]::frombase64/i,
    /\batob\s*\(/i, /base64_decode/i, /\bbytes\.frombase64/i, /from\s*\([^)]*['"]base64['"]/i,
  ],
  download: [
    /downloadstring/i, /downloadfile/i, /invoke-webrequest/i, /\biwr\b/i, /start-bitstransfer/i,
    /net\.webclient/i, /urlDownloadToFile/i, /curl\s+[^|\n]{0,200}\|\s*(?:ba)?sh/i, /wget\s+[^|\n]{0,200}\|\s*(?:ba)?sh/i,
    /certutil[^\n]*-urlcache/i, /bitsadmin[^\n]*\/transfer/i,
    /\bfetch\s*\(/i, /xmlhttprequest/i, /\bhttps?:\/\//i,
  ],
  exec: [
    /invoke-expression/i, /\biex\b/i, /start-process/i, /\bexec\s*\(/i, /\beval\s*\(/i,
    /child_process/i, /wscript\.shell/i, /createobject\s*\(/i, /shell\.application/i,
    /cmd\.exe/i, /powershell(?:\.exe)?\s+-/i, /os\.system\s*\(/i, /subprocess\./i,
  ],
  persist: [
    /schtasks/i, /currentversion\\run/i, /startup\\/i, /reg\s+add/i, /crontab/i,
    /new-service/i, /\bsc\s+create\b/i, /registry\.currentuser/i,
  ],
  tamper: [
    /set-mppreference/i, /add-mppreference/i, /disableantispyware/i, /disablerealtimemonitoring/i,
    /amsiutils/i, /amsiscanbuffer/i, /amsiinitfailed/i, /setenabled\s*\(\s*\$?false/i,
  ],
  obfuscation: [
    /fromcharcode/i, /\bchar\s*\(/i, /unescape\s*\(/i, /\\x[0-9a-f]{2}/i,
    /[a-z0-9+/]{120,}={0,2}/i,
  ],
};
const SCRIPT_FEATURE_META = {
  encoded: ['SCRIPT-ENCODED', 'high', 'Encoded or base64-decoded script content', 'Encoded commands are commonly used to hide script intent from casual review.'],
  download: ['SCRIPT-DOWNLOAD', 'medium', 'Network download capability in script', 'Download primitives can retrieve second-stage payloads or tools.'],
  exec: ['SCRIPT-EXEC', 'medium', 'Dynamic code execution or interpreter invocation', 'Dynamic execution and shell creation are common loader behaviors.'],
  persist: ['SCRIPT-PERSIST', 'medium', 'Persistence-related script commands', 'Scheduled tasks, Run keys, and services are common persistence mechanisms.'],
  tamper: ['SCRIPT-DEFENDER', 'medium', 'Security-tool tampering indicators', 'Attempts to disable AMSI or Defender can indicate defense evasion.'],
  obfuscation: ['SCRIPT-OBFUSCATION', 'medium', 'Obfuscation indicators in script', 'Char-code construction, escapes, or long encoded blobs obscure intent.'],
};

function isScriptFormat(format) { return SCRIPT_FORMATS.has(format); }

function detectAdditionalFormat(buf, filePath) {
  if (buf.length >= 8 && buf.toString('latin1', 0, 4) === 'dex\n') return 'DEX';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)) return 'ZIP';
  if (buf.length >= 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0 && buf[4] === 0xa1 && buf[5] === 0xb1 && buf[6] === 0x1a && buf[7] === 0xe1) return 'OLE';
  if (buf.length >= 2 && buf[0] === 0x23 && buf[1] === 0x21) {
    const shebang = buf.toString('latin1', 0, Math.min(buf.length, 200)).toLowerCase();
    if (/node|deno|bun/.test(shebang)) return 'JavaScript';
    if (/python/.test(shebang)) return 'Python';
    if (/powershell|pwsh/.test(shebang)) return 'PowerShell';
    if (/\b(?:sh|bash|zsh|dash)\b/.test(shebang)) return 'Shell';
  }
  if (filePath) {
    const ext = path.extname(String(filePath)).toLowerCase();
    if (SCRIPT_EXT[ext]) return SCRIPT_EXT[ext];
  }
  return null;
}

function decodeScriptText(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    // Whole UTF-16 code units only, and fully initialized: allocUnsafe here
    // left an uninitialized heap byte in the output for odd lengths.
    const n = (buf.length - 2) & ~1;
    const swapped = Buffer.alloc(n);
    for (let j = 0; j < n; j += 2) { swapped[j] = buf[j + 3]; swapped[j + 1] = buf[j + 2]; }
    return swapped.toString('utf16le');
  }
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  // Heuristic: many NUL bytes and mostly printable UTF-16LE without BOM.
  if (buf.length >= 8 && buf.length < 4 * 1024 * 1024) {
    let zeros = 0;
    const sample = buf.subarray(0, Math.min(buf.length, 4096));
    for (let i = 0; i < sample.length; i++) if (sample[i] === 0) zeros++;
    if (zeros > sample.length * 0.25) {
      const u16 = buf.toString('utf16le').replace(/\u0000+$/, '');
      if (countPrintable(u16) > countPrintable(text)) return u16;
    }
  }
  return text;
}

function countPrintable(text) {
  let n = 0;
  const limit = Math.min(String(text || '').length, 8192);
  for (let i = 0; i < limit; i++) {
    const c = text.charCodeAt(i);
    if (c === 9 || c === 10 || c === 13 || (c >= 32 && c !== 127)) n++;
  }
  return limit ? n / limit : 0;
}

function parseScript(buf, format) {
  // Script analysis is line-oriented and regex-heavy; bound the text it can
  // allocate for a 256 MB sample.
  const MAX_SCRIPT_SCAN = 8 * 1024 * 1024;
  const capped = buf.length > MAX_SCRIPT_SCAN ? buf.subarray(0, MAX_SCRIPT_SCAN) : buf;
  const text = decodeScriptText(capped);
  // Match per line with a length cap: a greedy pattern over one huge line can
  // exhaust the regexp stack even when the input itself is bounded.
  const lines = text.split(/\r?\n/).slice(0, 200000).map((l) => (l.length > 4096 ? l.slice(0, 4096) : l));
  const features = {};
  const samples = {};
  for (const [name, patterns] of Object.entries(SCRIPT_FEATURES)) {
    let hit = null;
    let sample = null;
    for (const re of patterns) {
      for (const line of lines) {
        const m = line.match(re);
        if (m) { hit = re; sample = String(m[0]).slice(0, 120); break; }
      }
      if (hit) break;
    }
    features[name] = !!hit;
    if (hit) samples[name] = sample;
  }
  const lineCount = (text.match(/\r?\n/g) || []).length + 1;
  return {
    ok: true,
    language: format,
    lineCount,
    byteLength: buf.length,
    truncated: buf.length > MAX_SCRIPT_SCAN,
    features,
    samples,
    entropy: 0,
  };
}

function readZipEntry(buf, entry, maxBytes) {
  const cap = Math.min(maxBytes || MAX_ZIP_ENTRY_READ, MAX_ZIP_ENTRY_READ);
  if (!entry || entry.encrypted || typeof entry.dataOffset !== 'number') return null;
  if (entry.dataOffset + entry.compressedSize > buf.length) return null;
  const raw = buf.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  try {
    if (entry.method === 0) return raw.subarray(0, cap);
    if (entry.method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: cap });
  } catch (e) { return null; }
  return null;
}

function parseZip(buf) {
  const entries = [];
  const warnings = [];
  try {
    if (buf.length < 22) return { ok: false, error: 'file too small to be a ZIP archive', entries, warnings };
    // Locate the end-of-central-directory record (trailing comment capped at 64 KiB).
    const minPos = Math.max(0, buf.length - 22 - 0xffff);
    let eocd = -1;
    for (let i = buf.length - 22; i >= minPos; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return { ok: false, error: 'ZIP end-of-central-directory record not found', entries, warnings };
    const totalEntries = buf.readUInt16LE(eocd + 10);
    const cdSize = buf.readUInt32LE(eocd + 12);
    const cdOffset = buf.readUInt32LE(eocd + 16);
    if (cdOffset + cdSize > buf.length) return { ok: false, error: 'ZIP central directory is out of range', entries, warnings };
    const limit = Math.min(totalEntries, MAX_ZIP_ENTRIES);
    if (totalEntries > MAX_ZIP_ENTRIES) warnings.push('ZIP entry count capped at ' + MAX_ZIP_ENTRIES + ' of ' + totalEntries);
    let pos = cdOffset;
    let totalUncompressed = 0;
    let totalCompressed = 0;
    let encrypted = false;
    for (let i = 0; i < limit; i++) {
      if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) { warnings.push('ZIP central directory ended early'); break; }
      const flags = buf.readUInt16LE(pos + 8);
      const method = buf.readUInt16LE(pos + 10);
      const compressedSize = buf.readUInt32LE(pos + 20);
      const size = buf.readUInt32LE(pos + 24);
      const nameLen = buf.readUInt16LE(pos + 28);
      const extraLen = buf.readUInt16LE(pos + 30);
      const commentLen = buf.readUInt16LE(pos + 32);
      const localOffset = buf.readUInt32LE(pos + 42);
      const nameStart = pos + 46;
      const nameEnd = Math.min(buf.length, nameStart + nameLen);
      const name = buf.toString('utf8', nameStart, nameEnd).replace(/\u0000/g, '');
      const enc = !!(flags & 1);
      if (enc) encrypted = true;
      let dataOffset = null;
      if (localOffset + 30 <= buf.length && buf.readUInt32LE(localOffset) === 0x04034b50) {
        const lNameLen = buf.readUInt16LE(localOffset + 26);
        const lExtraLen = buf.readUInt16LE(localOffset + 28);
        dataOffset = localOffset + 30 + lNameLen + lExtraLen;
      }
      entries.push({ name, size, compressedSize, method, encrypted: enc, dataOffset, crc32: buf.readUInt32LE(pos + 16) });
      totalUncompressed += size;
      totalCompressed += compressedSize;
      pos = nameStart + nameLen + extraLen + commentLen;
    }
    return { ok: true, entries, warnings, totalEntries, totalUncompressed, totalCompressed, encrypted };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), entries, warnings };
  }
}

function extractTextStrings(buf) {
  const out = new Set();
  const latin = buf.toString('latin1');
  for (const m of latin.matchAll(/[\x20-\x7e]{4,200}/g)) out.add(m[0]);
  if (buf.length >= 2) {
    const u16 = buf.subarray(0, buf.length - (buf.length % 2)).toString('utf16le');
    for (const m of u16.matchAll(/[\x20-\x7e]{4,200}/g)) out.add(m[0]);
  }
  return [...out];
}

function isOoxmlZip(archive) {
  if (!archive || !archive.ok) return false;
  const names = archive.entries.map((e) => e.name.toLowerCase());
  if (!names.includes('[content_types].xml')) return false;
  return names.some((n) => n.startsWith('word/') || n.startsWith('xl/') || n.startsWith('ppt/'));
}

function publicArchive(archive) {
  if (!archive) return null;
  const out = {
    ok: !!archive.ok, kind: archive.kind || 'zip', warnings: archive.warnings || [],
    totalEntries: archive.totalEntries == null ? (archive.entries || []).length : archive.totalEntries,
    totalUncompressed: archive.totalUncompressed || 0,
    totalCompressed: archive.totalCompressed || 0,
    encrypted: !!archive.encrypted,
    entries: (archive.entries || []).slice(0, 100).map((e) => ({
      name: e.name, size: e.size, compressedSize: e.compressedSize,
      method: e.method === 8 ? 'deflate' : (e.method === 0 ? 'store' : String(e.method)),
      encrypted: !!e.encrypted,
    })),
  };
  if (archive.error) out.error = archive.error;
  for (const k of ['package', 'permissions', 'riskyPermissions', 'dexClasses', 'dexMethodIds', 'dexStringIds', 'macroEntries', 'embeddedEntries', 'externalTargets', 'suspiciousNames', 'signedEntries']) {
    if (archive[k] !== undefined) out[k] = archive[k];
  }
  return out;
}

function analyzeZip(buf, archive) {
  if (!archive || !archive.ok) {
    return { format: 'ZIP', office: null, extraText: '' };
  }
  const entries = archive.entries;
  const lowerNames = entries.map((e) => e.name.toLowerCase());
  const extraParts = [];
  let extraBytes = 0;
  const addText = (text) => {
    if (!text) return;
    const room = MAX_ARCHIVE_TEXT - extraBytes;
    if (room <= 0) return;
    const slice = text.slice(0, room);
    extraParts.push(slice);
    extraBytes += slice.length;
  };
  const hasManifest = lowerNames.includes('androidmanifest.xml');
  const hasDex = lowerNames.some((n) => /^classes\d*\.dex$/.test(n));
  if (hasManifest && (hasDex || lowerNames.includes('resources.arsc'))) {
    archive.kind = 'apk';
    const manifestEntry = entries.find((e) => e.name.toLowerCase() === 'androidmanifest.xml');
    const manifestBuf = manifestEntry ? readZipEntry(buf, manifestEntry, 4 * 1024 * 1024) : null;
    const strings = manifestBuf ? extractTextStrings(manifestBuf) : [];
    const permissions = [...new Set(strings.filter((s) => /^android\.permission\.[A-Z0-9_]+$/.test(s)))].sort();
    const RISKY = ['SEND_SMS', 'RECEIVE_SMS', 'READ_SMS', 'BIND_ACCESSIBILITY_SERVICE', 'SYSTEM_ALERT_WINDOW', 'REQUEST_INSTALL_PACKAGES', 'BIND_DEVICE_ADMIN', 'RECEIVE_BOOT_COMPLETED', 'READ_CALL_LOG', 'READ_CONTACTS', 'RECORD_AUDIO'];
    const riskyPermissions = permissions.filter((p) => RISKY.some((r) => p.endsWith('.' + r)));
    const pkg = strings.map((s) => s.trim()).find((s) => /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/.test(s) && !s.startsWith('android.')) || null;
    const dexEntries = entries.filter((e) => /^classes\d*\.dex$/.test(e.name.toLowerCase()));
    let dexClasses = 0, dexMethodIds = 0, dexStringIds = 0;
    const firstDex = dexEntries[0] ? readZipEntry(buf, dexEntries[0], 256 * 1024) : null;
    if (firstDex && firstDex.length >= 112) {
      try {
        dexStringIds = firstDex.readUInt32LE(56);
        dexMethodIds = firstDex.readUInt32LE(88);
        dexClasses = firstDex.readUInt32LE(96);
      } catch (e) {}
    }
    const signed = lowerNames.some((n) => /^meta-inf\/.+\.(rsa|dsa|ec|sf)$/.test(n));
    archive.package = pkg;
    archive.permissions = permissions.slice(0, 100);
    archive.riskyPermissions = riskyPermissions;
    archive.dexClasses = dexClasses;
    archive.dexMethodIds = dexMethodIds;
    archive.dexStringIds = dexStringIds;
    archive.signedEntries = signed;
    if (manifestBuf) addText(manifestBuf.toString('utf16le'));
    return { format: 'APK', office: null, extraText: extraParts.join('\n') };
  }
  if (isOoxmlZip(archive)) {
    archive.kind = 'ooxml';
    const macroEntries = entries.filter((e) => /vbaproject\.bin$/i.test(e.name) || /vbadata\.xml$/i.test(e.name)).map((e) => e.name);
    const embeddedEntries = entries.filter((e) => /(^|\/)(embeddings|activex)\//i.test(e.name)).map((e) => e.name);
    const suspiciousNames = entries.filter((e) => /\.(exe|dll|scr|ps1|vbs|vbe|bat|cmd|js|jse|wsf|hta|lnk|jar)$/i.test(e.name)).map((e) => e.name);
    const externalTargets = [];
    for (const e of entries) {
      if (e.size > 1024 * 1024) continue;
      if (!/\.rels$/i.test(e.name)) continue;
      const data = readZipEntry(buf, e, 1024 * 1024);
      if (!data) continue;
      const text = data.toString('utf8');
      for (const m of text.matchAll(/<Relationship\b[^>]*>/gi)) {
        const tag = m[0];
        if (!/TargetMode\s*=\s*["']External["']/i.test(tag)) continue;
        const t = /Target\s*=\s*["']([^"']+)["']/i.exec(tag);
        if (t) externalTargets.push(t[1].slice(0, 300));
      }
    }
    for (const e of entries) {
      if (e.size > 512 * 1024) continue;
      if (!/(\.rels|\.xml|\.txt|\.bin)$/i.test(e.name)) continue;
      const data = readZipEntry(buf, e, 512 * 1024);
      if (data) addText(data.toString('utf8'));
    }
    const office = {
      ok: true, kind: 'ooxml', macroEntries, embeddedEntries,
      suspiciousNames, externalTargets: [...new Set(externalTargets)].slice(0, 20),
    };
    archive.office = { macroEntries, embeddedEntries: embeddedEntries.slice(0, 20), externalTargets: office.externalTargets, suspiciousNames: suspiciousNames.slice(0, 20) };
    archive.macroEntries = macroEntries;
    archive.embeddedEntries = embeddedEntries.slice(0, 20);
    archive.externalTargets = office.externalTargets;
    archive.suspiciousNames = suspiciousNames.slice(0, 20);
    return { format: 'OOXML', office, extraText: extraParts.join('\n') };
  }
  // Generic archive: inflate small text-like entries for string/IOC analysis.
  for (const e of entries) {
    if (e.size > 64 * 1024 || e.encrypted) continue;
    if (!/\.(txt|log|json|xml|rels|js|ps1|vbs|bat|cmd|sh|py|html?|md|csv|ini|cfg|conf|ya?ml)$/i.test(e.name)) continue;
    const data = readZipEntry(buf, e, 64 * 1024);
    if (data) addText(data.toString('utf8'));
  }
  archive.kind = 'zip';
  return { format: 'ZIP', office: null, extraText: extraParts.join('\n') };
}

function parseDex(buf) {
  try {
    if (buf.length < 112 || buf.toString('latin1', 0, 4) !== 'dex\n') return { ok: false, error: 'not a DEX file' };
    return {
      ok: true,
      version: buf.toString('latin1', 4, 7),
      fileSize: buf.readUInt32LE(32),
      headerSize: buf.readUInt32LE(36),
      stringIds: buf.readUInt32LE(56),
      typeIds: buf.readUInt32LE(64),
      protoIds: buf.readUInt32LE(72),
      fieldIds: buf.readUInt32LE(80),
      methodIds: buf.readUInt32LE(88),
      classDefs: buf.readUInt32LE(96),
    };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
}

function parseOle(buf) {
  const sample = buf.subarray(0, Math.min(buf.length, 16 * 1024 * 1024));
  const text = (sample.toString('latin1') + '\n' + sample.toString('utf16le')).toLowerCase();
  const macros = [];
  for (const [name, re] of [
    ['vba', /\bvba\b|vbaProject/i], ['macros', /macros/], ['autoopen', /autoopen/],
    ['document_open', /document_open/], ['workbook_open', /workbook_open/], ['auto_close', /auto_close/],
  ]) if (re.test(text)) macros.push(name);
  const embedded = [];
  if (/ole10native/.test(text)) embedded.push('Ole10Native');
  if (/objectpool/.test(text)) embedded.push('ObjectPool');
  if (/\.(exe|dll|scr|ps1|vbs|bat)\b/i.test(text)) embedded.push('embedded-executable-name');
  return { ok: true, kind: 'OLE compound file', macroIndicators: macros, embeddedIndicators: embedded };
}

function rvaToOffset(rva, sections, sizeOfHeaders) {
  if (rva < sizeOfHeaders) return rva;
  for (const s of sections || []) {
    const span = Math.max(s.virtualSize || 0, s.rawSize || 0);
    if (rva >= s.virtualAddress && rva < s.virtualAddress + span) {
      const delta = rva - s.virtualAddress;
      if (delta < s.rawSize) return s.rawPointer + delta;
      return null;
    }
  }
  return null;
}

function parseDotnet(buf, pe) {
  try {
    if (!pe || !pe.ok || !pe.dotnet) return null;
    const peOff = buf.readUInt32LE(0x3c);
    const coff = peOff + 4;
    const optOff = coff + 20;
    const sizeOfOptionalHeader = buf.readUInt16LE(coff + 16);
    const bits = pe.bits === 64 ? 64 : 32;
    const dataDirOff = optOff + (bits === 64 ? 112 : 96);
    const cliRva = buf.readUInt32LE(dataDirOff + 14 * 8);
    const cliSize = buf.readUInt32LE(dataDirOff + 14 * 8 + 4);
    if (!cliRva || !cliSize) return null;
    const cliOff = rvaToOffset(cliRva, pe.sections, pe.sizeOfHeaders);
    if (cliOff == null || cliOff + 72 > buf.length) return { ok: false, error: 'CLI header is out of range' };
    const major = buf.readUInt16LE(cliOff + 4);
    const minor = buf.readUInt16LE(cliOff + 6);
    const mdRva = buf.readUInt32LE(cliOff + 8);
    const mdSize = buf.readUInt32LE(cliOff + 12);
    const mdOff = rvaToOffset(mdRva, pe.sections, pe.sizeOfHeaders);
    if (mdOff == null || mdOff + 16 > buf.length) return { ok: false, error: 'metadata root is out of range' };
    if (buf.toString('latin1', mdOff, mdOff + 4) !== 'BSJB') return { ok: false, error: 'metadata signature BSJB not found' };
    const mdMajor = buf.readUInt16LE(mdOff + 4);
    const mdMinor = buf.readUInt16LE(mdOff + 6);
    const verLen = buf.readUInt32LE(mdOff + 12);
    if (verLen > 256 || mdOff + 16 + verLen > buf.length) return { ok: false, error: 'invalid metadata version length' };
    const version = buf.toString('utf8', mdOff + 16, mdOff + 16 + verLen).replace(/\u0000+$/, '');
    let pos = mdOff + 16 + ((verLen + 3) & ~3);
    if (pos + 4 > buf.length) return { ok: true, runtimeVersion: major + '.' + minor, metadataVersion: mdMajor + '.' + mdMinor, versionString: version, streams: [], strings: [] };
    pos += 2; // flags
    const streamCount = buf.readUInt16LE(pos); pos += 2;
    const streams = [];
    let stringsOff = null, stringsSize = 0;
    const limit = Math.min(streamCount, 32);
    for (let i = 0; i < limit; i++) {
      if (pos + 8 > buf.length) break;
      const off = buf.readUInt32LE(pos);
      const size = buf.readUInt32LE(pos + 4);
      let nameEnd = pos + 8;
      while (nameEnd < buf.length && buf[nameEnd] !== 0 && nameEnd - (pos + 8) < 64) nameEnd++;
      const name = buf.toString('latin1', pos + 8, nameEnd);
      streams.push(name);
      if (name === '#Strings') { stringsOff = mdOff + off; stringsSize = size; }
      const nameLen = (nameEnd - (pos + 8)) + 1;
      pos += 8 + ((nameLen + 3) & ~3);
    }
    let strings = [];
    if (stringsOff != null && stringsSize > 0) {
      const end = Math.min(buf.length, stringsOff + stringsSize);
      let s = stringsOff;
      while (s < end && strings.length < MAX_DOTNET_STRINGS) {
        let e = s;
        while (e < end && buf[e] !== 0) e++;
        if (e > s) {
          const text = buf.toString('utf8', s, Math.min(e, s + 200)).replace(/[^\x20-\x7e]/g, '');
          if (text.length >= 3) strings.push(text);
        }
        s = e + 1;
      }
    }
    return {
      ok: true,
      runtimeVersion: major + '.' + minor,
      metadataVersion: mdMajor + '.' + mdMinor,
      versionString: version,
      streams,
      strings,
    };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function buildScriptFindings(script) {
  const findings = [];
  if (!script || !script.ok) return findings;
  for (const [feature, hit] of Object.entries(script.features || {})) {
    if (!hit) continue;
    const meta = SCRIPT_FEATURE_META[feature];
    if (!meta) continue;
    const sample = script.samples && script.samples[feature] ? ' (' + script.samples[feature] + ')' : '';
    findings.push({ id: meta[0], severity: meta[1], title: meta[2], evidence: script.language + ' script' + sample, why: meta[3] });
  }
  return findings;
}

function buildFormatFindings(r) {
  const findings = [];
  const add = (id, severity, title, evidence, why) => {
    if (findings.some((f) => f.id === id)) return;
    findings.push({ id, severity, title, evidence: String(evidence || ''), why: String(why || '') });
  };
  const tech = r.technical || {};
  if (tech.script) {
    for (const f of buildScriptFindings(tech.script)) add(f.id, f.severity, f.title, f.evidence, f.why);
  }
  if (tech.archive) {
    const a = tech.archive;
    if (a.ok === false) add('ARCHIVE-PARSE', 'medium', 'Archive could not be parsed cleanly', a.error || 'central directory error', 'Malformed archives can indicate corruption or deliberate parser evasion.');
    const names = (a.entries || []).map((e) => e.name || '');
    const slip = names.filter((n) => /^([A-Za-z]:|\\|\/|.*\.\.\/)/.test(n) || /(^|[\\/])\.\.([\\/]|$)/.test(n));
    if (slip.length) add('ARCHIVE-SLIP', 'medium', 'Archive contains path traversal entry name(s)', slip.slice(0, 6).join(', '), 'Zip-slip entries can overwrite files outside the extraction directory when unpacked.');
    if (a.encrypted) add('ARCHIVE-ENCRYPTED', 'low', 'Archive contains encrypted entry/entries', 'General-purpose bit 0 set on one or more entries', 'Encrypted archives hide content from static review and are common in malware delivery.');
    const ratio = a.totalCompressed > 0 ? a.totalUncompressed / a.totalCompressed : 0;
    if (a.totalUncompressed > 100 * 1024 * 1024 || ratio > 100 || (a.totalEntries && a.totalEntries > 1000)) {
      add('ARCHIVE-BOMB', 'medium', 'Archive expansion ratio or size is extreme', 'entries=' + (a.totalEntries || names.length) + ' compressed=' + a.totalCompressed + ' uncompressed=' + a.totalUncompressed, 'High expansion ratios are typical of archive bombs or padded droppers.');
    }
    const suspicious = names.filter((n) => /\.(exe|dll|scr|ps1|vbs|vbe|bat|cmd|js|jse|wsf|hta|lnk|jar)$/i.test(n));
    if (suspicious.length) add('ARCHIVE-EXECUTABLE', 'medium', 'Executable or script files inside archive', suspicious.slice(0, 6).join(', '), 'Archives that carry executables or scripts are common droppers.');
    if (a.kind === 'ooxml') {
      const office = tech.office || a;
      if ((office.macroEntries || []).length) add('OOXML-MACRO', 'high', 'VBA macro project inside Office document', office.macroEntries.slice(0, 4).join(', '), 'Macro-enabled documents are a common phishing and loader format.');
      if ((office.embeddedEntries || []).length) add('OOXML-EMBEDDED', 'medium', 'Embedded or ActiveX object inside Office document', office.embeddedEntries.slice(0, 4).join(', '), 'Embedded objects can hide droppers or exploit payloads.');
      if ((office.externalTargets || []).length) add('OOXML-EXTERNAL', 'medium', 'External relationship(s) in Office document', office.externalTargets.slice(0, 4).join(', '), 'External templates/relationships can retrieve remote content when the document opens.');
      if ((office.suspiciousNames || []).length) add('OOXML-SUSPICIOUS-NAME', 'medium', 'Suspicious file name(s) inside Office document', office.suspiciousNames.slice(0, 4).join(', '), 'Office packages should not normally contain executables or script files.');
    }
    if (a.kind === 'apk') {
      if ((a.riskyPermissions || []).length) add('APK-RISKY-PERMISSIONS', 'medium', 'High-risk Android permission(s) requested', a.riskyPermissions.slice(0, 8).join(', '), 'SMS, accessibility, overlay, install-package, or device-admin permissions are frequently abused by Android malware.');
      if (!a.signedEntries) add('APK-UNSIGNED', 'low', 'No v1 signing entries found in APK', 'No META-INF/*.RSA, *.DSA, *.EC, or *.SF entries observed', 'Unsigned or v2-only APKs need signature verification with a dedicated tool; this check only inspects v1 entries.');
    }
  }
  if (tech.office && tech.format === 'OLE') {
    // handled in ole branch below
  }
  if (tech.ole) {
    if ((tech.ole.macroIndicators || []).length) add('OLE-MACRO', 'high', 'Office/OLE document contains macro indicators', tech.ole.macroIndicators.join(', '), 'Legacy Office documents with VBA macros are a common malware delivery format.');
    if ((tech.ole.embeddedIndicators || []).length) add('OLE-EMBEDDED', 'medium', 'Embedded object or executable indicator in OLE file', tech.ole.embeddedIndicators.join(', '), 'Embedded native objects can hide droppers.');
  }
  if (tech.dex && !tech.dex.ok) add('DEX-PARSE', 'medium', 'DEX header could not be parsed', tech.dex.error, 'Malformed DEX data can indicate tampering or truncated tooling output.');
  if (tech.dotnet && tech.dotnet.ok === false) add('DOTNET-PARSE', 'low', '.NET metadata could not be parsed', tech.dotnet.error, 'Managed binaries need a .NET-aware decompiler; metadata parsing is best-effort.');
  return findings;
}

module.exports = {
  SCRIPT_FORMATS, SCRIPT_FEATURES, SCRIPT_FEATURE_META,
  isScriptFormat, detectAdditionalFormat, parseScript, decodeScriptText,
  parseZip, readZipEntry, analyzeZip, publicArchive, parseDex, parseOle, parseDotnet,
  buildScriptFindings, buildFormatFindings,
};
