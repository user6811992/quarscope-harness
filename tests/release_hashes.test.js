// tests/release_hashes.test.js
// Issue #26 regression: release sidecar verification and test-script hash sync.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { syncReleaseHashes, parseSha256 } = require('../src/release_hashes');

const ROOT = path.join(__dirname, '..');

test('release hashes: syncs docs from release sidecars, verifies digests and is idempotent', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-release-hashes-'));
  const hHash = 'a'.repeat(64);
  const rHash = 'b'.repeat(64);
  const oldHarness = 'SHA-256: `' + '1'.repeat(64) + '`\n...\nInstaller SHA-256: ' + '1'.repeat(64) + '\n';
  const harnessDoc = 'Target: **v9.9.9**\nInstaller: `QuarScope-Harness-9.9.9-Setup.exe`\n' + oldHarness;
  const reDoc = 'Installer: `QuarScope-RE-0.1.0-Setup.exe`\n\nExpected SHA-256 (lowercase):\n\n```\n' + '2'.repeat(64) + '\n```\n';
  fs.mkdirSync(path.join(tmp, 'docs', 'quarscope-re'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'docs', 'WINDOWS-TEST-SCRIPT.md'), harnessDoc);
  fs.writeFileSync(path.join(tmp, 'docs', 'quarscope-re', 'WINDOWS-TEST-SCRIPT.md'), reDoc);
  fs.writeFileSync(path.join(tmp, 'docs', 'LAUNCH-WAVE3.md'), '- `QuarScope-Harness-9.9.9-Setup.exe`: `' + '3'.repeat(64) + '`\n- `QuarScope-RE-0.1.0-Setup.exe`: `' + '4'.repeat(64) + '`\n');

  const assets = [
    { name: 'QuarScope-Harness-9.9.9-Setup.exe', digest: 'sha256:' + hHash, url: 'https://api.test/assets/h' },
    { name: 'QuarScope-Harness-9.9.9-Setup.exe.sha256', url: 'https://api.test/sidecars/h' },
    { name: 'QuarScope-RE-0.1.0-Setup.exe', digest: 'sha256:' + rHash, url: 'https://api.test/assets/r' },
    { name: 'QuarScope-RE-0.1.0-Setup.exe.sha256', url: 'https://api.test/sidecars/r' },
  ];
  const fakeFetch = async (url) => {
    if (url.includes('/releases/tags/v9.9.9')) return { ok: true, json: async () => ({ assets }) };
    if (url === 'https://api.test/sidecars/h') return { ok: true, text: async () => hHash + '  QuarScope-Harness-9.9.9-Setup.exe\n' };
    if (url === 'https://api.test/sidecars/r') return { ok: true, text: async () => rHash + '  QuarScope-RE-0.1.0-Setup.exe\n' };
    return { ok: false, status: 404, text: async () => '' };
  };
  try {
    const r1 = await syncReleaseHashes({ tag: 'v9.9.9', repo: 'x/y', root: tmp, fetchImpl: fakeFetch, token: '' });
    assert.equal(r1.ok, true);
    assert.equal(r1.hashes['QuarScope-Harness-9.9.9-Setup.exe'], hHash);
    assert.deepEqual(r1.updated.sort(), ['docs/LAUNCH-WAVE3.md', 'docs/WINDOWS-TEST-SCRIPT.md', 'docs/quarscope-re/WINDOWS-TEST-SCRIPT.md'].sort());
    const hDoc = fs.readFileSync(path.join(tmp, 'docs', 'WINDOWS-TEST-SCRIPT.md'), 'utf8');
    assert.equal((hDoc.match(new RegExp(hHash.toUpperCase(), 'g')) || []).length, 2);
    assert.equal(hDoc.includes('1'.repeat(64)), false);
    const re = fs.readFileSync(path.join(tmp, 'docs', 'quarscope-re', 'WINDOWS-TEST-SCRIPT.md'), 'utf8');
    assert.ok(re.includes(rHash));
    const launch = fs.readFileSync(path.join(tmp, 'docs', 'LAUNCH-WAVE3.md'), 'utf8');
    assert.ok(launch.includes('`QuarScope-Harness-9.9.9-Setup.exe`: `' + hHash + '`'));
    assert.ok(launch.includes('`QuarScope-RE-0.1.0-Setup.exe`: `' + rHash + '`'));

    const r2 = await syncReleaseHashes({ tag: 'v9.9.9', repo: 'x/y', root: tmp, fetchImpl: fakeFetch, token: '' });
    assert.deepEqual(r2.updated, []);
    const check = await syncReleaseHashes({ tag: 'v9.9.9', repo: 'x/y', root: tmp, fetchImpl: fakeFetch, token: '', write: false });
    assert.deepEqual(check.updated, []);

    // A sidecar that disagrees with GitHub's asset digest must fail closed.
    const badFetch = async (url) => {
      if (url.includes('/releases/tags/v9.9.9')) return { ok: true, json: async () => ({ assets: assets.map((a) => a.name === 'QuarScope-Harness-9.9.9-Setup.exe' ? Object.assign({}, a, { digest: 'sha256:' + 'c'.repeat(64) }) : a) }) };
      if (url === 'https://api.test/sidecars/h') return { ok: true, text: async () => hHash + '  QuarScope-Harness-9.9.9-Setup.exe\n' };
      if (url === 'https://api.test/sidecars/r') return { ok: true, text: async () => rHash + '  QuarScope-RE-0.1.0-Setup.exe\n' };
      return { ok: false, status: 404, text: async () => '' };
    };
    await assert.rejects(() => syncReleaseHashes({ tag: 'v9.9.9', repo: 'x/y', root: tmp, fetchImpl: badFetch, token: '' }), /checksum mismatch/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('release hashes: parser and docs guard', async () => {
  assert.equal(parseSha256('ABCDEF' + '0'.repeat(58) + '  file.exe\n'), 'abcdef' + '0'.repeat(58));
  assert.equal(parseSha256('no hash here'), null);
  // Real docs must reference the current Harness installer name so sync can update them.
  const harnessDoc = fs.readFileSync(path.join(ROOT, 'docs', 'WINDOWS-TEST-SCRIPT.md'), 'utf8');
  const pkg = require('../package.json');
  assert.ok(harnessDoc.includes('QuarScope-Harness-' + pkg.version + '-Setup.exe'));
  const reDoc = fs.readFileSync(path.join(ROOT, 'docs', 'quarscope-re', 'WINDOWS-TEST-SCRIPT.md'), 'utf8');
  const reProduct = require('../src/re_product');
  assert.ok(reDoc.includes('QuarScope-RE-' + reProduct.VERSION + '-Setup.exe'));
});
