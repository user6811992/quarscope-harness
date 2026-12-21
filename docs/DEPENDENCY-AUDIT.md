# Dependency lockfile audit (phase 1)

Status: read-only audit for npm (`npm audit`), pip pinned
requirements/poetry.lock/uv.lock/pyproject direct dependencies, and Cargo.lock
(OSV). Ranges/unpinned requirements are reported as skipped rather than guessed.
Advisory mode is the default; enforcement is opt-in.

## Commands

```bash
npm run audit:deps
npm run audit:deps:enforce
npm run audit:deps -- --fail-on high
node scripts/audit-dependencies.js /path/to/project --json
node scripts/audit-dependencies.js /path/to/project --enforce
node scripts/audit-dependencies.js /path/to/project --fail-on any
```

Modes:

| Mode | Exit 1 when | Notes |
| --- | --- | --- |
| default (`--fail-on none`) | never, unless the audit itself fails (exit 2) | Advisory report only. |
| `--fail-on low\|moderate\|high\|critical` | a finding at that severity or worse | Unknown severity is not counted as high/critical. |
| `--fail-on any` | any finding, including unknown severity | Fail-closed threshold. |
| `--enforce` | any finding, including unknown severity | Convenience for `--fail-on any`; useful in CI. |

The command does not install, update, or modify packages. Exit codes: `0` no
blocking finding, `1` blocking finding/threshold exceeded, `2` unsupported
project or audit failure.

## What it does

- npm: requires `package.json` and `package-lock.json`/`npm-shrinkwrap.json`,
  runs `npm audit --json --package-lock-only`, and normalizes v1/v2 output.
- pip: reads the first `requirements*.txt`, parses exact `==`/`===` pins
  (including extras), and queries OSV's PyPI ecosystem. Poetry/uv lockfiles are
  parsed for `[[package]]` name/version blocks; `pyproject.toml` direct
  dependencies are parsed from the `[project] dependencies` TOML array
  (single- or multi-line, comments allowed). Ranges/unpinned requirements and
  pip options (`-r`, `-e`, URLs) are skipped and reported.
- Cargo: reads `Cargo.lock`, parses `[[package]]` name/version blocks, and queries
  OSV's Crates.io ecosystem (transitive dependencies included).
- OSV query batches are sent 200 packages at a time; pagination is rejected with
  a clear error rather than silently partial. Findings include package/version,
  OSV id/aliases, summary, fixed versions, advisory URL, and severity from
  OSV `database_specific.severity` (or `unknown`).
- `--json` adds `enforced`, `failOn`, and `blocking` fields alongside the normal
  audit result.

## Harness gate (opt-in)

`QUARSCOPE_AUDIT_ENFORCE=1` (or an internal `auditEnforce: true` tool option)
makes `run_command` and `run_python` run a lockfile audit before execution.
`QUARSCOPE_AUDIT_FAIL_ON` (default `high`) controls the threshold; use `any`
to block unknown severity. The gate:

- Blocks before side effects when a supported lockfile has a finding at/above
  the threshold, or when the audit itself fails.
- Skips projects with no supported lockfile/package lock (there is nothing to
  audit) rather than inventing a result.
- Runs on every gated tool call, so it can add network latency; it is opt-in.
  The gate does not install, update, or modify the project.
- Is independent of the package guard and command policy; those still apply.

For `run_command`/`run_python` tests or integrations, an internal
`auditProject` option can inject an audit result; production callers do not need
it.

## Not covered yet

- Ranges/unpinned pip requirements are skipped (not resolved); optional
  dependency groups and environment markers are not expanded.
- Malicious-package heuristics, transitive reachability, and registry-specific
  controls; OSV coverage depends on advisories existing for the ecosystem.
- The npm path still uses `npm audit`; pip/Cargo use OSV directly. No install,
  resolve, or lockfile modification occurs.
- Network access is required for npm/OSV data; no credentials are sent.

## Next

Pip/Cargo now use OSV directly. Remaining work: reachability/malicious-package
checks, broader marker/optional-group expansion, and the native Windows Sandbox
adapter (separate from this audit gate). Auth hardening is implemented
separately (see `AUTH-HARDENING.md`).