# Dependency lockfile audit (phase 1)

Status: read-only, advisory audit for npm (`npm audit`), pip pinned requirements, and Cargo.lock (OSV). Ranges/unpinned requirements are reported as skipped rather than guessed.

## Command

```bash
npm run audit:deps
npm run audit:deps -- --fail-on high
node scripts/audit-dependencies.js /path/to/project --json
```

Default is advisory: it prints the report and exits 0. `--fail-on high` exits 1
when a high or critical finding is present; `--fail-on` accepts `low`,
`moderate`, `high`, or `critical`. The command does not install, update, or
modify packages.

## What it does

- npm: requires `package.json` and `package-lock.json`/`npm-shrinkwrap.json`,
  runs `npm audit --json --package-lock-only`, and normalizes v1/v2 output.
- pip: reads the first `requirements*.txt`, parses exact `==`/`===` pins (including
  extras), and queries OSV's PyPI ecosystem. Ranges/unpinned requirements and
  pip options (`-r`, `-e`, URLs) are skipped and reported. `pyproject.toml`,
  `poetry.lock`, and `uv.lock` are detected only as unsupported until lock parsing
  is added.
- Cargo: reads `Cargo.lock`, parses `[[package]]` name/version blocks, and queries
  OSV's Crates.io ecosystem (transitive dependencies included).
- OSV query batches are sent 200 packages at a time; pagination is rejected with
  a clear error rather than silently partial. Findings include package/version,
  OSV id/aliases, summary, fixed versions, advisory URL, and severity from
  OSV `database_specific.severity` (or `unknown`).
- Exits 2 if the project is unsupported or the audit fails; exits 1 only when
  `--fail-on` is set and exceeded.

## Not covered yet

- Poetry/uv lock parsing and pyproject dependency extraction; ranges/unpinned
  pip requirements are skipped (not resolved).
- Malicious-package heuristics, transitive reachability, and registry-specific
  controls; OSV coverage depends on advisories existing for the ecosystem.
- The npm path still uses `npm audit`; pip/Cargo use OSV directly. No install,
  resolve, or lockfile modification occurs.
- Enforcement in `run_command`/the package guard; this is a standalone advisory
  command. The existing package guard still governs installs.
- Network access is required for npm advisory data; no credentials are sent.

## Next

Pip/Cargo now use OSV directly. Remaining work: Poetry/uv/pyproject parsing,
reachability/malicious-package checks, opt-in enforcing mode, and auth hardening
is implemented separately (see `AUTH-HARDENING.md`).