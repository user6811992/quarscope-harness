// src/release_hashes.js
// Verify published release .sha256 sidecars against GitHub asset digests and
// sync the pinned installer hashes in the Windows test scripts (issue #26).
const fs = require('fs');
const path = require('path');

function parseSha256(text) {
  const m = String(text || '').match(/\b([a-fA-F0-9]{64})\b/);
  return m ? m[1].toLowerCase() : null;
}

async function fetchText(fetchImpl, url, headers) {
  const res = await fetchImpl(url, { headers });
  if (!res.ok) throw new Error('GET ' + url + ' failed: HTTP ' + res.status);
  return res.text();
}

function docHashes(text) {
  return [...String(text || '').matchAll(/SHA-256:\s*`?([A-Fa-f0-9]{64})`?/g)].map((m) => m[1].toUpperCase());
}

function replaceHarnessDoc(text, installer, hashUpper) {
  if (!text.includes(installer)) throw new Error('Harness test script does not reference ' + installer);
  let out = text.replace(/(SHA-256:\s*`)([A-Fa-f0-9]{64})(`)/, '$1' + hashUpper + '$3');
  out = out.replace(/(Installer SHA-256:\s*)([A-Fa-f0-9]{64})/, '$1' + hashUpper);
  if (!out.includes(hashUpper)) throw new Error('Harness test script has no SHA-256 field to update');
  return out;
}

function verifyHarnessDoc(text, hashUpper) {
  const hashes = docHashes(text);
  return hashes.length > 0 && hashes.every((h) => h === hashUpper);
}

function replaceReDoc(text, installer, hashLower) {
  if (!text.includes(installer)) throw new Error('RE test script does not reference ' + installer);
  const out = text.replace(/(^|\r?\n)([a-fA-F0-9]{64})(?=\r?\n)/, (s, a) => a + hashLower);
  if (out === text && !new RegExp('(^|\\r?\\n)' + hashLower + '(?=\\r?\\n)', 'i').test(text)) {
    throw new Error('RE test script has no SHA-256 field to update');
  }
  return out;
}

function verifyReDoc(text, hashLower) {
  return String(text || '').toLowerCase().includes(hashLower);
}

function replaceLaunchDoc(text, harnessInstaller, harnessHashLower, reInstaller, reHashLower) {
  let out = text;
  if (harnessInstaller) {
    const reH = new RegExp('(`' + harnessInstaller.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '`: `)[a-fA-F0-9]{64}(`)');
    out = out.replace(reH, '$1' + harnessHashLower + '$2');
  }
  if (reInstaller) {
    const reR = new RegExp('(`' + reInstaller.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '`: `)[a-fA-F0-9]{64}(`)');
    out = out.replace(reR, '$1' + reHashLower + '$2');
  }
  return out;
}

async function syncReleaseHashes(opts) {
  opts = opts || {};
  const tag = String(opts.tag || '').trim();
  if (!tag) throw new Error('release tag is required');
  const repo = opts.repo || process.env.GITHUB_REPOSITORY || 'user6811992/quarscope-harness';
  const root = opts.root || path.join(__dirname, '..');
  const fetchImpl = opts.fetchImpl || fetch;
  const token = opts.token !== undefined ? opts.token : (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '');
  const apiHeaders = { 'User-Agent': 'quarscope-release-hash-check', Accept: 'application/vnd.github+json' };
  if (token) apiHeaders.Authorization = 'Bearer ' + token;

  const releaseRes = await fetchImpl('https://api.github.com/repos/' + repo + '/releases/tags/' + encodeURIComponent(tag), { headers: apiHeaders });
  if (!releaseRes.ok) throw new Error('release ' + tag + ' not found: HTTP ' + releaseRes.status);
  const release = await releaseRes.json();
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const byName = new Map(assets.map((a) => [a.name, a]));
  const sidecars = [...byName.keys()].filter((n) => /\.sha256$/i.test(n));
  if (!sidecars.length) throw new Error('release ' + tag + ' has no .sha256 assets');

  const hashes = {};
  for (const sidecar of sidecars) {
    const assetName = sidecar.replace(/\.sha256$/i, '');
    const asset = byName.get(assetName);
    if (!asset) continue;
    const sidecarAsset = byName.get(sidecar);
    const sidecarUrl = sidecarAsset.url || sidecarAsset.browser_download_url;
    const raw = await fetchText(fetchImpl, sidecarUrl, Object.assign({}, apiHeaders, { Accept: 'application/octet-stream' }));
    const parsed = parseSha256(String(raw).split(/\r?\n/)[0] || raw);
    if (!parsed) throw new Error('sidecar ' + sidecar + ' does not contain a SHA-256 hash');
    const digest = asset.digest && /^sha256:/i.test(asset.digest) ? asset.digest.slice(7).toLowerCase() : null;
    if (digest && digest !== parsed) {
      throw new Error('checksum mismatch for ' + assetName + ': sidecar ' + parsed + ' != release digest ' + digest);
    }
    hashes[assetName] = parsed;
  }

  const version = tag.replace(/^v/, '');
  const harnessAsset = 'QuarScope-Harness-' + version + '-Setup.exe';
  const harnessHash = hashes[harnessAsset];
  if (!harnessHash) throw new Error('release ' + tag + ' has no checksum for ' + harnessAsset);
  const harnessUpper = harnessHash.toUpperCase();
  const updates = [];
  const maybeWrite = (rel, after, before) => {
    if (after !== before) {
      updates.push(rel);
      if (opts.write !== false) fs.writeFileSync(path.join(root, rel), after);
    }
  };
  const harnessRel = 'docs/WINDOWS-TEST-SCRIPT.md';
  const harnessFile = path.join(root, harnessRel);
  if (fs.existsSync(harnessFile)) {
    const before = fs.readFileSync(harnessFile, 'utf8');
    const after = replaceHarnessDoc(before, harnessAsset, harnessUpper);
    if (!verifyHarnessDoc(after, harnessUpper)) throw new Error('Harness test script has a SHA-256 field that did not sync');
    maybeWrite(harnessRel, after, before);
  }

  const reAssets = Object.keys(hashes).filter((n) => /^QuarScope-RE-.+-Setup\.exe$/.test(n));
  if (reAssets.length) {
    const reAsset = reAssets[0];
    const reHash = hashes[reAsset];
    const reRel = 'docs/quarscope-re/WINDOWS-TEST-SCRIPT.md';
    const reFile = path.join(root, reRel);
    if (fs.existsSync(reFile)) {
      const before = fs.readFileSync(reFile, 'utf8');
      const after = replaceReDoc(before, reAsset, reHash);
      if (!verifyReDoc(after, reHash)) throw new Error('RE test script has a SHA-256 field that did not sync');
      maybeWrite(reRel, after, before);
    }
    const launchRel = 'docs/LAUNCH-WAVE3.md';
    const launchFile = path.join(root, launchRel);
    if (fs.existsSync(launchFile)) {
      const before = fs.readFileSync(launchFile, 'utf8');
      const after = replaceLaunchDoc(before, harnessAsset, harnessHash, reAsset, reHash);
      maybeWrite(launchRel, after, before);
    }
  }

  return { ok: true, tag, repo, hashes, updated: updates };
}

module.exports = { parseSha256, docHashes, replaceHarnessDoc, verifyHarnessDoc, replaceReDoc, verifyReDoc, replaceLaunchDoc, syncReleaseHashes };
