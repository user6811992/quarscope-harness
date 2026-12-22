# Skill Pack Audit — Agentic Awesome Skills (2026-12-18)

Scope: `sickn33/agentic-awesome-skills` at commit
`33a5115a373b65d2a27f30bf80bde86550ad9532` (repository metadata: 3,858 skills,
51k stars; index risk labels: 1,528 safe, 2,067 critical, 151 offensive, 94
none, 18 unknown).

## License verification

- Repository code/tooling: **MIT** (`LICENSE`, Copyright (c) 2026 Antigravity
  User).
- Original non-code writing in the repository: **CC BY 4.0**
  (`LICENSE-CONTENT`; <https://creativecommons.org/licenses/by/4.0/>).
- Imported third-party skills retain their upstream terms tracked in
  `docs/sources/sources.md`. The four adapted skills below are not listed as
  third-party imports and declare `source: self` in the catalog index/frontmatter.
- Attribution and change notice are recorded in `THIRD_PARTY_NOTICES.md`; the
  four adapted bodies are condensed/rewritten, not verbatim copies. No scripts
  or assets were copied (each source folder contains only `SKILL.md`).

## Per-skill review

Audit checks: directory contents, frontmatter/catalog metadata, full text
review, QuarScope `skill_hygiene.inspectText` (with `packLicense: CC-BY-4.0`),
`skill_schema.validateText`, and `skill_scan.scanText`.

| Upstream skill | Source status | Folder | Hygiene / schema | Scanner | Decision and rewrite notes |
|---|---|---|---|---|---|
| `audit-agent-run-evidence` | `source: self`, `risk: safe`; author not specified in frontmatter | only `SKILL.md` (8,452 B) | hygiene OK (1 heading-name warning); schema OK | 0 findings | **Adapted as `audit-run-evidence`**. Condensed to claim ledger/witness ranking/verdicts; preserved read-only/no-rerun rule, no invented evidence, redaction, and weakest-predicate bound. No commands or scripts. |
| `ai-prompt-regression-testing` | `source: self`, `risk: safe`, author `Ranjeet2063` | only `SKILL.md` (6,387 B) | hygiene OK (1 heading-name warning); schema OK | 0 findings | **Adapted as `prompt-regression-testing`**. Kept frozen datasets, model/settings recording, pass/fail/incomplete rules, judge limits, redaction; removed Python helper snippet and examples; added explicit dataset/benchmark and check guidance without executable code. |
| `agent-harness-fault-injection` | `source: self`, `risk: safe`, author `Whxuan0701` | only `SKILL.md` (11,518 B) | hygiene OK (1 heading-name warning); schema OK | 0 findings | **Adapted as `harness-fault-injection`**. Kept local/disposable-only boundary, recovery contract, deterministic event schedule, checkpoint/budget invariants, verdicts; dropped worked JSON/timeline examples and external related-skill references; no commands or scripts. |
| `ai-agent-tool-routing` | `source: self`, `risk: safe`, author `Ranjeet2063` | only `SKILL.md` (5,902 B) | hygiene OK (1 heading-name warning); schema OK | 0 findings | **Adapted as `tool-routing-register`**. Kept schema/authorization/runtime/retry inventory and negative-test requirements; dropped JSON-schema URL example and related-skill references; added explicit untrusted-description and export/logging cautions. |
| `npm-supply-chain-check` | `source: self`, `risk: safe`, author `salemalem` | only `SKILL.md` (11,459 B) | hygiene OK; schema OK | `skill/exec-shell` at line 182 (raw) | **Adapted as `package-install-review`** after rewrite. Removed `curl`/`jq` shell snippets, registry/OSV URLs, and mandatory network calls; local offline checks run first, with public metadata/advisory queries only on explicit user approval (minimal package+version, failures = unknown). Post-adaptation scanner clean. |

## Deferred entry follow-up (2026-12-18)

### `npm-supply-chain-check`
Re-audited full `SKILL.md`; raw finding was `skill/exec-shell` at line 182 from
`npm view ... scripts --json` inside a curl/OSV shell example section. Rewritten
to `package-install-review` as described above: read-only, never installs or
executes lifecycle scripts, offline checks first, no shell commands or URLs in
the adapted body, explicit limitations and unknown-not-clean rule.

### `zhaoxuya520/reverse-skill` upstream review
- Repository: `https://github.com/zhaoxuya520/reverse-skill` at commit
  `b972ad0e90f26d8f044828f004da22a4a585da12`; **MIT** license (Copyright (c)
  2026 zhaoxuya520), verified from `LICENSE` and per-skill `license_source`
  fields. 46k+ stars.
- AAS index imports 43 reverse-skill entries: 12 tagged `safe`, 6 `critical`,
  and 25 `offensive`. Only safe, static-analysis-relevant entries were considered;
  offensive/critical entries (`malware-analysis`, `reverse-engineering`,
  `radare2`, `apk-reverse`, `dotnet-reverse`, `patch-diff-exploit`, `pwn-chain`,
  `attack-chain`, `firmware-pentest`, `llm-security`, etc.) were not adapted.
- Raw upstream SKILL.md files had CJK text (4–20%), warnings/heading mismatches,
  bootstrap/related-skill references, and some tool-command examples; AAS import
  folders contained only `SKILL.md` while upstream has `scripts/`, `tests/`, or
  `references/` — none of those were copied.

| Upstream skill | Raw review | Decision / rewrite |
|---|---|---|
| `case-review` | `risk: safe`; CJK 4%; hygiene non-English; scanner 0; upstream has `scripts/` + `tests/` (not copied); raw commands include Python/PowerShell helper invocations | **Adapted as `re-case-evidence-review`**. Kept read-only scope, evidence-to-finding traceability, hash/root checks, strict blockers, Markdown/JSON handoff; removed script commands/bootstrap/Language-behavior contract; tied checks to QuarScope RE verify/evidence APIs. |
| `ghidra-reverse` | `risk: safe`; CJK 12%; hygiene non-English; scanner 0; upstream has `references/` (not copied); headless analyzeHeadless example | **Adapted as `re-ghidra-workflow`**. Kept static-only isolation, auto-analysis, xrefs, naming/plate comments, headless approval/hash recording, MCP untrusted-data caution; removed command paths/checklists/links. |
| `binary-diff` | `risk: safe`; CJK 20%; hygiene non-English; scanner 0; upstream has `references/` (not copied); includes large prompt template | **Adapted as `re-binary-diff`**. Kept hash/version freeze, similarity classification, side-by-side decompile diff, reviewable mapping table, no exploit payloads; removed tool-name prompt template and external related-skill references. |
| `protocol-reverse` | `risk: safe`; CJK 14%; hygiene non-English; scanner 0; upstream has `references/` (not copied); tshark command example | **Adapted as `re-protocol-recovery`**. Kept offline captures, framing/endianness/TLV/state-machine analysis, held-out validation, encrypted-protocol limits; removed commands/tool install notes/bootstrap links; added explicit authorization/no live traffic rule. |

## Other catalog notes

- **No bulk import:** remaining AAS skills stay external. They span many
  third-party licenses/risk classes and external tool dependencies, contrary to
  QuarScope's curated-pack/hygiene policy.
- **AAS Core catalog metadata** (`risk`, `source`, `license`, pinned stack
  manifests, local preview) is useful future design inspiration, not embedded.

## Cloudflare security-audit-skill (2026-12-18)

- Repository: `https://github.com/cloudflare/security-audit-skill` at commit
  `b76cf16b6b6b9d386f37ca15dbc8b4d292c9a7f6`; **MIT** license (Copyright (c)
  2025-2026 Cloudflare, Inc.), verified from `LICENSE`.
- Raw upstream `SKILL.md`: hygiene OK; schema OK (1 heading-name warning,
  addressed by the condensed adaptation); scanner 0 findings; no CJK, no
  bootstrap/related-skill references, no relative refs that break when the
  companion `.md`/`.cjs` files are not ported.
- **Adapted as `security-audit`**. Condensed into a single QuarScope skill body
  covering operating modes (guidance / full audit / diff review), universal
  execution safety, and workflow selection; removed pack-coupled deployment
  scripts, per-agent output directory conventions, and OpenCode/Oh-My-Pi
  delegation references; kept defensive, source-first framing and attribution.
- Attribution and change notice are recorded in `THIRD_PARTY_NOTICES.md` under
  **Curated skill pack v4**.

## Post-adaptation verification

- Ten skills are registered in `src/skill_pack_v2.js` (4 AAS safe/self + 1
  rewritten npm review + 4 reverse-skill RE + 1 cloudflare security-audit) with
  per-entry `license`, source URL, `adaptedFrom`, `sourceCommit`, and author
  metadata; `src/default_skills.js` exposes them through `bundled`, `list`,
  `get`, and `match`.
- `tests/skill_pack_v3.test.js` asserts schema/hygiene/scanner/lint cleanliness,
  attribution fields, notice synchronization, and the audit record.
- Attribution is in `THIRD_PARTY_NOTICES.md` under **Curated skill pack v3** and
  **Curated skill pack v4**.
