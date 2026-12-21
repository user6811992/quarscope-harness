# Dependency lockfile audit (phase 1)

Status: read-only, advisory npm audit. Pip/cargo are detected but not wired yet.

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

- Requires `package.json` and `package-lock.json`/`npm-shrinkwrap.json`.
- Runs `npm audit --json --package-lock-only` in the project directory.
- Normalizes npm audit v2 (`vulnerabilities`) and v1 (`advisories`) output.
- Reports severity, direct/transitive status, vulnerable range, fix availability,
  and advisory URL.
- Exits 2 if the project is unsupported or npm audit fails; exits 1 only when
  `--fail-on` is set and exceeded.

## Not covered yet

- pip (`requirements.txt`/`pyproject.toml`/`poetry.lock`) and Cargo.lock audits.
  They are reported as unsupported rather than guessed.
- OSV/GSA queries, malicious-package heuristics, transitive reachability, and
  registry-specific controls.
- Enforcement in `run_command`/the package guard; this is a standalone advisory
  command. The existing package guard still governs installs.
- Network access is required for npm advisory data; no credentials are sent.

## Next

Wire pip/cargo via `pip-audit`/OSV and `cargo audit`/OSV, add reachability and
malicious-package checks, then consider an opt-in enforcing mode. Auth hardening
(PAT hashing, URL tokens) remains a separate phase.