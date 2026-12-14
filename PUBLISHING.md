# Publishing checklist

QuarScope publishes from a one-commit orphan snapshot (`public-release`). The
private working history stays local and is never pushed. Run this checklist
before refreshing the public snapshot.

## 1. Working tree

- [ ] `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-public.ps1`
      exits 0.
- [ ] Private terms live in `data/private-markers.txt` (gitignored), not in
      `scripts/check-public.ps1`.
- [ ] No local paths: search for `C:\Users\`, drive letters, machine names.
- [ ] `data/` is not tracked: it holds sessions, keys, MCP config, backups,
      rollback snapshots and machine-specific model paths.
- [ ] `git status` is clean and `npm test` passes.

## 2. History

The public branch must contain exactly one commit and no parent. Do not merge
`master` into it. Rebuild the snapshot after every change:

- **Fresh snapshot (simplest):**
  ```powershell
  # Use public-release, not public: the repo already has a public/ directory,
  # so a branch named public is ambiguous to git.
  git checkout --orphan public-release
  git add -A
  git commit -m "Initial public release"
  ```
- **Rewrite history instead:** `git filter-repo --replace-text replacements.txt`
  with the same markers, then verify every commit.

Do not push the private working history to the public remote.

## 3. Metadata

- [ ] Repository URLs point at the public repo in `package.json`,
      `packaging/windows/installer.iss`, `src/index.js` and `README.md`.
- [ ] Keep the copyright holder in `LICENSE` as `QuarScope` (or your legal
      entity).
- [ ] `THIRD_PARTY_NOTICES.md` and `public/vendor/licenses/` are current, and
      the KaTeX fonts ship in `public/vendor/fonts/`.
- [ ] Pick the license and README name; remove any remaining internal links.
- [ ] Confirm `README.md` facts still match the code (`npm run eval` uses it).

## 4. Secrets

- [ ] No `.env`, tokens, API keys or cookies in tracked files or history.
- [ ] `data/settings.json` (cloud API key) is untracked.
- [ ] `SECURITY.md` is present and its advisory link works.
- [ ] Re-run the scanner after every rebase.

## 5. Release

- [ ] `npm test`, `npm run lint`, `npm run check:version`.
- [ ] Clone the bundle/tag into a temp dir and run `npm test` there.
- [ ] Tag the release; publish notes that do not mention private work.
- [ ] Keep backups in a private location, not in the public repo.
