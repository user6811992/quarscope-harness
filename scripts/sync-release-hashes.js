#!/usr/bin/env node
// scripts/sync-release-hashes.js
// Verify release .sha256 sidecars against GitHub asset digests and update the
// pinned installer hashes in the Windows test scripts.
// Usage: node scripts/sync-release-hashes.js <tag> [--repo owner/repo] [--check]
const { syncReleaseHashes } = require('../src/release_hashes');

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const repoIdx = args.indexOf('--repo');
  const repo = repoIdx >= 0 ? args[repoIdx + 1] : undefined;
  let tagArg = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--check') continue;
    if (a === '--repo') { i += 1; continue; }
    if (!a.startsWith('--') && !tagArg) tagArg = a;
  }
  const tag = tagArg || process.env.RELEASE_TAG || process.env.GITHUB_REF_NAME;
  if (!tag) {
    console.error('usage: sync-release-hashes.js <tag> [--repo owner/repo] [--check]');
    process.exitCode = 2;
    return;
  }
  try {
    const r = await syncReleaseHashes({ tag, repo, write: !check });
    console.log(JSON.stringify(r, null, 2));
    if (check && r.updated.length) process.exitCode = 1;
  } catch (e) {
    console.error('release hash sync failed: ' + String((e && e.message) || e));
    process.exitCode = 1;
  }
}
main();
