// scripts/check-version-consistency.js
// package.json is the single source of truth. Every user-visible version string
// must agree with it, otherwise CI/release must fail instead of shipping a
// mislabeled installer (the v0.67.x releases had 0.56.0/0.67.4/0.67.7 assets).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

function read(rel) {
  try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
  catch (e) { return ''; }
}

function check() {
  const version = JSON.parse(read('package.json')).version;
  const issues = [];
  const expect = (rel, re, label) => {
    const text = read(rel);
    if (!text) { issues.push(`${rel}: missing`); return; }
    const m = text.match(re);
    if (!m) { issues.push(`${rel}: ${label} pattern not found`); return; }
    if (m[1] !== version) issues.push(`${rel}: ${label} is ${m[1]}, expected ${version}`);
  };

  expect('packaging/windows/installer.iss', /AppVersion=([0-9A-Za-z.-]+)/, 'AppVersion');
  expect('packaging/windows/installer.iss', /OutputBaseFilename=QuarScope-Harness-([0-9A-Za-z.-]+)-Setup/, 'OutputBaseFilename');
  expect('packaging/windows/installer.iss', /VersionInfoTextVersion=([0-9A-Za-z.-]+)/, 'VersionInfoTextVersion');
  if (!/VersionInfoVersion=\d+\.\d+\.\d+\.\d+/.test(read('packaging/windows/installer.iss'))) {
    issues.push('packaging/windows/installer.iss: VersionInfoVersion must be numeric x.y.z.w');
  }
  expect('README.md', /Status: v([0-9A-Za-z.-]+)/, 'status version');
  expect('llms.txt', /offline-first\. v([0-9A-Za-z.-]+)\./, 'catalog version');
  expect('CHANGELOG.md', /^## \[([0-9A-Za-z.-]+)\]/m, 'latest changelog entry');

  const srcVersion = read('src/version.js');
  if (!srcVersion || !srcVersion.includes(`'${version}'`)) {
    issues.push(`src/version.js: does not export ${version}`);
  }

  // QuarScope RE has its own product version line (src/re_product.js).
  const reSrc = read('src/re_product.js');
  const reMatch = reSrc.match(/const VERSION\s*=\s*'([0-9A-Za-z.-]+)'/);
  const reVersion = reMatch ? reMatch[1] : '';
  if (!reVersion) {
    issues.push('src/re_product.js: VERSION not found');
  } else {
    const expectRe = (rel, re, label) => {
      const text = read(rel);
      if (!text) { issues.push(`${rel}: missing`); return; }
      const m = text.match(re);
      if (!m) { issues.push(`${rel}: ${label} pattern not found`); return; }
      if (m[1] !== reVersion) issues.push(`${rel}: ${label} is ${m[1]}, expected ${reVersion}`);
    };
    expectRe('packaging/re/windows/installer.iss', /AppVersion=([0-9A-Za-z.-]+)/, 'AppVersion');
    expectRe('packaging/re/windows/installer.iss', /OutputBaseFilename=QuarScope-RE-([0-9A-Za-z.-]+)-Setup/, 'OutputBaseFilename');
    expectRe('packaging/re/windows/installer.iss', /VersionInfoTextVersion=([0-9A-Za-z.-]+)/, 'VersionInfoTextVersion');
    if (!/VersionInfoVersion=\d+\.\d+\.\d+\.\d+/.test(read('packaging/re/windows/installer.iss'))) {
      issues.push('packaging/re/windows/installer.iss: VersionInfoVersion must be numeric x.y.z.w');
    }
  }

  return { ok: issues.length === 0, version, reVersion, issues };
}

if (require.main === module) {
  const r = check();
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 1);
}

module.exports = { check };
