# Changelog

All notable changes to QuarScope Harness are documented here.

## [1.1.0-beta.33] - 2026-12-27

### Fixed (final #158 backlog hardening)
- **#125** `core/security.runProcess` caps stdout/stderr (`maxOutputBytes`, default 1 MB) and kills the child on overflow.
- **#127** `orchestrator.run` no longer hardcodes `autoApprove: true`; forwards `readOnly`/`sandbox`/`charter`/`approvalHandler`.
- **#65** both subagent handoffs in `agent/run.js` propagate `charter`/`readOnly`/`offline`/`sandbox`.
- **#73** `rollback` snapshots record `rootDir` and `validRecord` confines restores to it, blocking tampered absolute paths.
- **#126** `pipeline_job` preserves `stopped` status; `mcp_presets` validates project roots before argv interpolation.
- **#106** `re_analyzers.resolveBinary` applies `safeDirs` on POSIX as well as Windows.
- **#143** bounded long-lived session cache maps with LRU eviction (`QUARSCOPE_MAX_SESSION_CACHE`, default 200).

### Tests & docs
- 8 new regression tests in `tests/beta33_hardening.test.js`; full suite 867 tests, 853 pass, 0 fail, 14 skipped; Windows CI and packed npm tarball verified. MIT `LICENSE` and `THIRD_PARTY_NOTICES.md` reviewed; website/docs updated for beta.33.

### Build
- Harness version bumped to `1.1.0-beta.33`; QuarScope RE remains `0.1.0-beta.1`.

## [1.1.0-beta.32] - 2026-12-27

### Fixed (verified #158 backlog hardening)
- **#89/#137** Bounded caller-supplied regexes via `src/safe_regex.js` (rejects nested quantifiers, caps pattern/input length) in `network_checks.compare` and `policy.matchCondition`.
- **#142** `context_files.load` rejects hardlinked (`nlink > 1`) and oversized AGENTS.md/CLAUDE.md briefings.
- **#94** `mcp_policy.loadPolicy` fails closed on malformed or wrong-shape policy files instead of becoming allow-all.
- **#100** `core/capabilities.filterTools` treats an explicit empty `allowedTools` as deny-all.
- **#75/#116** `core/config` parses `QUARSCOPE_OFFLINE=1/yes/true` consistently with `'true'`.
- **#109** `office_preview.unzipEntry` bounds-checks ZIP local headers and offsets.
- **#101** `re_exports.sigmaDrafts` escapes backslashes/quotes in YAML titles (Windows case paths).
- **#77** `mcp_security.scanTool` scans `inputSchema` parameter descriptions for tool poisoning.
- **#78** `mcp_server` path guard covers `model_registry_*` and `model_bridge_status`.
- **#67/#87** `ADMIN_PREFIXES` includes `/api/models/canary` and `/api/re/`.

### Tests
- 11 new regression tests in `tests/beta32_hardening.test.js`; full suite 859 tests, 845 pass, 0 fail, 14 skipped; Windows CI and packed npm tarball verified.

### Build
- Harness version bumped to `1.1.0-beta.32`; QuarScope RE remains `0.1.0-beta.1`.

## [1.1.0-beta.31] - 2026-12-27

### Fixed
- Verified and fixed all 16 concrete open issues on `main`: #149 `model_compare.compare` (`path` undefined + wrong charter root, now forwards charter/readOnly/sandbox); #150 MCP `fetch_url` `OFFLINE` undefined; #151 `event_bus` restores `events()`, `once`, and async `emit`; #152 `native_adapters.loadApp` `dir` undefined and restored `windowsRPA`/`inProcessModel` exports; #153 allowlist ID validation preserves hyphen/underscore/dot IDs in `conversation_templates`, `mcp_skills`, `prompt_templates`, and `gems`; #154 bounded `/api/hybrid-search` indexing (total bytes/chunks/memories, no work on empty query); #155 `/api/ioc` persist now reports inserted `added`/`ids`; #156 `vuln_templates` uses the pinned/validated public-fetch guard with manual redirect revalidation, capped responses, and bounded regexes; #157 RE analyst tools ignore model-supplied `caseId`; #161 added per-case verification caps for artifacts/total bytes (streamed hashing already in beta.30); #162 strict ID validation in `state.js` and `proof_of_work.js`; #171 armed idle/total timers for HF downloads; #172 percent-encodes HF URL path segments; #173 linear bounded import parsing in `code_map`; #174 Docker Compose default quickstart now starts with loopback-only insecure bind; #175 all pkg build scripts use an exact, integrity-verified `@yao-pkg/pkg@6.27.0` tool (issue #158 remains tracked for the wider stale PR #110 backlog).

### Docs & licensing
- Fixed stale PAT expiry statement in `docs/AUTH-HARDENING.md`; documented the Docker loopback bind in `README.md`; MIT `LICENSE` and `THIRD_PARTY_NOTICES.md` verified current.

### Build
- Harness version bumped to `1.1.0-beta.31`; QuarScope RE remains `0.1.0-beta.1`.

## [1.1.0-beta.30] - 2026-12-26

### Fixed
- Merged PR #170: Hugging Face downloads now read the real LFS `oid`, validate 206 `Content-Range` responses, cap download size/idle time, and contain destinations; code-map now resolves real import edges with a per-file size cap; TOML parsing rejects `__proto__`/`constructor`/`prototype` pollution; RE verification streams hashes instead of loading large files; image-gen backends get timeouts/capped JSON reads; Docker is non-root with a pinned base digest and test-gated publishing; AppImage builds use a pinned, checksum-verified appimagetool. Removed two committed 78 MB binaries from `dist-linux`/`dist-test`.

### Build
- Harness version bumped to `1.1.0-beta.30`; QuarScope RE remains `0.1.0-beta.1`.

## [1.1.0-beta.29] - 2026-12-26

### Added
- Hybrid BM25 + local dense embedding search over code chunks and memories (`src/hybrid_search.js`), with `/hybrid-search`, `/api/hybrid-search`, and a UI modal.

## [1.1.0-beta.28] - 2026-12-26

### Added
- Resumable Hugging Face downloads with size/SHA256 verification, atomic rename, progress, and `/hf-pull` download mode.
- Per-step and per-message token usage/timestamps in agent runs and the chat UI.
- Real lockfile audit via `dependency_audit` (npm/OSV for npm, Cargo, pip, pyproject).
- Read-only RE analyst tool subset (`/api/re/chat`) with case, artifact, timeline, report, board, playbook, and verify tools.

### Changed
- `package_guard.auditLockfile` now delegates to the real dependency audit instead of the offline stub.

## [1.1.0-beta.27] - 2026-12-23

### Fixed
- Path traversal vulnerabilities in conversation_templates.js, prompt_templates.js, and gems.js
- Symlink injection prevention in context_files.js
- MCP typosquatting DoS protection with name length cap
- charter.js root computation fix for CHARTER.md loading
- Package guard global-flags bypass
- SSRF pinnedRequest promise settlement on response overflow
- /api/secret-scan, /api/skills-catalog/fetch, /api/models/hf-search offline mode enforcement
- dependency_audit OSV queries blocked in offline mode
- MCP fetch_url blocked in offline mode
- fetch_url.js network calls blocked in offline mode

### Security
- Fixed 5 path traversal vulnerabilities preventing directory escape
- Fixed SSRF promise hang in pinnedRequest()
- Fixed MCP tool name allocation DoS via length capping
- Fixed charter root path resolution
- Fixed package guard command-segment parsing
- Enhanced offline mode across 6 API endpoints

## [1.1.0-beta.26] - 2026-12-22

### Added — sandboxed execution and dependency security
- Fail-closed container execution for `run_command`/`run_python` (`QUARSCOPE_SANDBOX=off|restricted|container|auto`, `sandbox:true`): the Docker/Podman adapter mounts only the project read-write, keeps the container root read-only, drops capabilities, disables network by default, routes `run_python` through the container, and refuses to run when the runtime or image is unavailable. Defaults to the pinned `devcontainers/universal` image by digest; explicit `container` mode checks the image first and `auto` only selects a container when the image exists.
- Optional WSL2 Linux backend (`QUARSCOPE_WSL_DISTRO` read per call) for sandbox compatibility; a missing distro fails closed.
- Read-only dependency audit (`npm run audit:deps`, `audit:deps:enforce`): `npm audit --package-lock-only` normalization, OSV checks for pinned pip requirements and `Cargo.lock`, Poetry/uv lock and `pyproject.toml` dependency parsing, unknown-severity normalization, and JSON reporting; no installs or project modifications.
- Opt-in enforcement: `--enforce`/`--fail-on any` and `QUARSCOPE_AUDIT_ENFORCE=1` gate `run_command`/`run_python` before execution, fail closed on audit errors, skip projects without supported lockfiles, and use `QUARSCOPE_AUDIT_FAIL_ON` (default `high`).

### Added — command and package guardrails
- Command policy (`src/command_policy.js`): destructive commands (recursive deletes, PowerShell `Remove-Item`, `find -delete`, recursive chmod, destructive git/docker forms, pipe-to-shell) require explicit approval or an allowlist via `allowDestructive` / `QUARSCOPE_ALLOW_DESTRUCTIVE`; full-auto and auto-approve no longer bypass approval for destructive tools, and background/subagent runs inherit the stricter policy.
- Package guard runs by default for `run_command` installs across every shell segment, blocking unpinned, range, dist-tag and typosquat installs; trailing-plural forms of legitimate packages such as `requests` are accepted.
- Hashed personal access tokens: only SHA-256 hashes with prefixes are stored, legacy plaintext rows are migrated, and URL tokens are rejected by default (header auth remains).

### Added — security review hardening
- MCP: mutating tools denied by default; local HTTP transports validate Host/Origin/Content-Type; child environments no longer inherit the full parent environment.
- Approvals: charter `require_approval` asks, MCP asks survive full-auto, denied tool messages carry `tool_call_id`, and approval ids use a CSPRNG.
- Backup/restore validates imported columns against the schema with quoted identifiers; fetch/probe/network checks resolve DNS, re-validate redirects and cap bodies; sandbox stops its container on timeout; pipeline `--yes` can run the porter, worktree failure fails the run, merges only the validated commit, and evidence comes only from successful calls.
- Windows `run_command` narrows cmd.exe expansion blocking to real `%VAR%`/pseudo-variable expansions and sanitizes child env; hooks disposer, zip-bomb caps, temp-file race, rollback cap, rate-limit eviction, cache bound, registry argument validation, and error redaction hardened.

### Added — docs and skills
- Added Support, Terms and Privacy pages, the Support pricing section and the QuarScope RE thank-you/Starter Pack page, linked from the landing page and README.
- Curated skill pack v4: added the audited `cloudflare/security-audit-skill` adaptation as `security-audit`, with attribution in `THIRD_PARTY_NOTICES.md`.

### Fixed
- Config -> Discover now loads the saved backend on mount and after onboarding, instead of showing `auto` until Config is saved again (#27).
- Budget summaries preserve the user's `NEXT:` instruction when the bundled skill block is appended; auto-generated skills fail loudly instead of returning `ok:true`; MCP and Windows launcher tests no longer depend on cwd/ComSpec resolution.

### Build
- Harness version bumped to `1.1.0-beta.26`; QuarScope RE remains `0.1.0-beta.1`.

## [1.1.0-beta.25] - 2026-12-18

### Fixed
- Right-dock resizer is hidden at ≤1200 px, where the dock is pinned to 300 px; previously the divider was visible between 1001 and 1200 px but dragging did nothing (same class of bug as the beta.18 split-chat resizer fix).
- Windows acceptance script now matches the real resizer breakpoints (dock 1200 px, split chat 1100 px, navigation 900 px), requires a window wider than 1200 px for section 2, notes marking 1.4 as SKIP when no SmartScreen prompt appears, and documents the expected repo-only test skip from an installed npm tarball.

### Build
- Harness version bumped to `1.1.0-beta.25`; QuarScope RE remains `0.1.0-beta.1`.

## [1.1.0-beta.24] - 2026-12-18

### Fixed
- Linux AppImage and `.deb` packages now include AppStream desktop metadata (`usr/share/metainfo/com.quarscope.harness.appdata.xml`) rendered with the current package version and release date, removing the `appimagetool` missing-upstream-metadata warning and making the packages discoverable in software catalogs.
- Linux CI and release workflows install `appstream` so `appimagetool` validates the metadata during package builds.

### Build
- Harness version bumped to `1.1.0-beta.24`; QuarScope RE remains `0.1.0-beta.1`.

## [1.1.0-beta.23] - 2026-12-18

### Added — Firstmate worker integration
- TUI accepts `--model`, repeatable `--add-dir`, `--allow-shell`, `--no-auto-skills`, and an optional positional initial prompt; `/exit` stops active turns cleanly after their lifecycle end event.
- `QUARSCOPE_LIFECYCLE_HOOK` external command emits `turn_start`/`turn_end` events with a JSON line on stdin; POSIX sets `process.title` to `quarscope` and exports `QUARSCOPE_HARNESS=1`.
- File tools honor `--add-dir` extra roots; `run_command` gains opt-in shell mode and abortable process-tree termination; skill discovery adds project `.agents/skills`.
- Paired Firstmate `quarscope` tmux crewmate/scout adapter (tracked separately in Firstmate) with portable and live guard coverage.

### Added — Curated skill pack v3
- Audited `sickn33/agentic-awesome-skills` and `zhaoxuya520/reverse-skill` sources and adapted nine safe/self-contained skills into `src/skill_pack_v2.js` (evidence run audit, prompt regression, fault injection, tool routing, package install review, case evidence review, Ghidra workflow, binary diff, protocol recovery), bringing the bundled pack to 20 curated skills.
- Added attribution in `THIRD_PARTY_NOTICES.md`, hygiene/scanner coverage in `tests/skill_pack_v3.test.js`, and the dated audit record in `docs/SKILL-AUDIT-2026-12-18.md`; bulk/offensive catalog entries were excluded.

### Build
- Harness version bumped to `1.1.0-beta.23`; QuarScope RE remains `0.1.0-beta.1`.

## [1.1.0-beta.22] - 2026-12-17

### Added — Wave 4 MCP host & Workspace presets
- Nine opt-in Workspace MCP remote presets (`workspace_gmail`, `workspace_drive`, `workspace_docs`, `workspace_sheets`, `workspace_slides`, `workspace_calendar`, `workspace_chat`, `workspace_tasks`, `workspace_people`) with `online` + `QUARSCOPE_WORKSPACE_ACCESS_TOKEN` gating, `tokenEnv` runtime bearer resolution (token values are never stored in specs), self-mode `/mcp/v1self` endpoints by default (People API uses `/mcp/v1`), preset validation, and BYO OAuth/`gwscli` guidance in `docs/MCP-GATEWAYS.md`.
- Official Workspace MCP offline schema fixtures (`tests/fixtures/workspace-mcp-tools.json`) and golden tests (`tests/mcp_host_workspace.test.js`) covering tool input schemas/annotations, primary vs self-mode tool counts, preset endpoint alignment, and scanner checks; no live Workspace calls run in CI.
- Local MCP host schema pinning and reconnect review (`src/mcp_pinning.js`): canonical tool snapshot hashes, config/tool drift diffs, security scan of tool/resource/prompt descriptions (including MCP `inputSchema` credential parameters) with an allowlist for informational Google docs/scope URLs, `GET /api/mcp` per-server `host` state, `POST /api/mcp/pin` re-pin after review, Settings MCP modal warnings/diffs, and `MCP_HOST_REVIEW_REQUIRED` guards routed through the agent approval flow.

### Fixed
- MCP registry unit test now stubs `fetchImpl` instead of depending on the live registry network, removing intermittent CI timeouts.
- Pages workflow waits for the `github-pages` artifact to appear in the Actions API before deploying, avoiding transient `Found 0 artifact(s)` failures.

### Build
- Release workflow verifies published installer `.sha256` sidecars against GitHub asset digests, syncs acceptance-script hashes on `main`, and fast-forwards the release tag to that docs-only commit so the tagged acceptance scripts match the release assets (issue #26 follow-up).
- Harness version bumped to `1.1.0-beta.22`; QuarScope RE remains `0.1.0-beta.1`.

## [1.1.0-beta.21] - 2026-12-15

### Fixed
- Published npm tarball now includes `DESIGN.md` (added to `package.json` `files`), so the bundled `tests/harness_3d.test.js` passes from an installed package (#25).
- The repo-only `re-check.yml` workflow assertion in `tests/re_packaging.test.js` is skipped when the workflow file is absent from an installed npm package, so `npm test` passes from the packed/installed tarball (#25).
- Windows acceptance script step 8.4 now scaffolds inside the allowlisted project root (`C:\qs-test\qs-init`) instead of `C:\qs-init`, matching the beta.19 `POST /api/project/init` allowlist behavior (#24). Outside-root scaffold still returns 403 by design.

### Build
- CI (`harness-check.yml`) and the npm publish workflow now pack the tarball, install it in a clean directory, and run `npm test` from the installed package before publishing.
- Harness installer and QuarScope RE installer rebuilt for beta.21; hashes refreshed in test scripts.

## [1.1.0-beta.20] - 2026-12-15

### Added — QuarScope RE v0.1.0-beta.1 (product beta)

- QuarScope RE case workspace (`/re.html`, separate product identity/version `0.1.0-beta.1`, Inno installer, data dir `%LOCALAPPDATA%\QuarScopeRE`, default port 3010): create cases, add/upload/import-folder samples, streamed uploads with size caps, allowed-root path policy, case notes, timeline, artifact viewer, search/filter, report-stale notice, PDF export, and a separate Windows installer smoke/browser smoke CI workflow.
- Multi-format deterministic static triage (rules v2): PowerShell/JavaScript/VBScript/Batch/Shell/Python scripts, ZIP archives, OOXML documents (macros, embedded objects, external relationships), APK/DEX, standalone DEX, OLE indicators, and basic .NET metadata, alongside PE/ELF/Mach-O.
- Verifiable reports and exports: verdict-first cited report with stable `ev_XXXX` evidence ledger ids, citation/ledger coverage verification, "what left this machine" disclosure block, static-indicator ATT&CK mapping, heuristic artifact relations, report revision snapshots/diff, STIX 2.1, ATT&CK JSON, IOC JSON/CSV, draft YARA/Sigma rules, self-contained HTML, Markdown, JSON, and PDF exports; exports strip host paths.
- Case board (shared infrastructure, overlapping findings as same-family guesses, archive `contains`, name/hash `references` with confidence and citations), report diff panel, and selectable playbook library (static, script, office, apk, firmware).
- Case-aware read-only analyst chat stays prompt-only: the curated evidence prompt includes `ev_` ids, ATT&CK hypotheses, relations and disclosure; replies render `[A1]`/`ev_XXXX` as artifact-viewer links; no case-tool execution path is exposed.
- Optional external analyzer adapters (`yara`, `die`, `capa`, `olevba`) for user-installed local binaries only: explicit confirmation required, fixed argument templates (no shell), scrubbed environment, timeouts/output caps, host-path sanitization, ledger/disclosure entries, and report invalidation. Exposed via `GET /api/re/analyzers`, `POST /api/re/cases/:id/analyze`, artifact viewer, and MCP `re_case_analyze`; no binaries or rules are bundled.
- Deferred backend/hardware/model routes and Harness Settings → Backend tab: `/api/backend/setup`, `/api/backend/lifecycle`, `/api/hardware-profiles*`, `/api/models/canary/batch`, `/api/models/export`; model trust/canary/allowlist enforced at launch.
- Synthetic golden RE eval suite (format tests, citation/verifier roundtrip, Harbor-style golden task runner) and docs/samples/test script refreshed. No live malware or network required.

### Added — Harness ecosystem

- Curated skill pack v2 (`src/skill_pack_v2.js`): 11 condensed MIT-adapted skills (attribution in `THIRD_PARTY_NOTICES.md`) merged into the bundled defaults; `npm run skill:lint` trigger/shape lint.
- Skill/MCP security scanner (`src/skill_scan.js`) expanded to 26 rules across execution, obfuscation, credentials, exfiltration, filesystem, destructive, persistence, privilege, agency, prompt-injection, deception and supply-chain categories, with baseline suppression and SARIF properties/suppressions; `POST /api/skill-scan` accepts `baseline`.
- MCP presets expanded (`docling`, `browser`, `firecrawl`, `github`, `sqlite`, `ghidra`) with catalog/availability/offline/env gates and spec validation (`GET /api/mcp/presets`); verified registry install (`POST /api/mcp/install`) requires `confirmed: true`, blocks remote unless opted in/offline-safe, runs security scans, pins config hashes and writes `mcp.json`.
- Trajectory audit (`src/trajectory_audit.js`, `scripts/trajectory-audit.js`) for unsafe shell, secret exposure (redacted), exfiltration, read-only violations, approval bypasses, prompt injection in tool output, repeated failures and unbounded loops (JSON/SARIF).
- Harbor-style golden eval adapter (`src/eval_harbor.js`, `evals/re_golden.json`, `npm run eval:harbor`) and cited Markdown memory (`src/cited_memory.js`) with citation-required ingest, search and audit.
- `DESIGN.md` design system and WCAG 2.2 AA checklist; reduced-motion handling in `public/re.css` and `public/style.css`.

### Security

- Case exports/evidence use case-relative paths and never carry absolute host paths; `originalPath` removed from manifests.
- Uploads stream to temp files with early `Content-Length` rejection and cap enforcement; path-based add/import (and analyzer rules) are restricted to `QUARSCOPE_PROJECT_ROOT`/`QUARSCOPE_PROJECT_ROOT_ALLOWLIST`; traversal/symlink guards covered by tests.
- `re-analyzers` run only with `confirmed: true`; analyzer output is capped and sanitized; secrets (`TOKEN`/`SECRET`/`PASSWORD`/`API_KEY`) are stripped from the child environment.

### Build

- Release workflow now builds the QuarScope RE Windows installer alongside the Harness installer and attaches both (plus SHA-256 files) to the GitHub release.
- QuarScope RE installer updated and hash refreshed in `docs/quarscope-re/WINDOWS-TEST-SCRIPT.md`; sample reports/evidence regenerated for the new Harness version.

## [1.1.0-beta.19] - 2026-12-15

### Security
- `POST /api/project/init` now calls `assertAllowedPath()` before `initProject()`, so a scoped token or allowlisted server can no longer scaffold/overwrite `AGENTS.md` / `PATH_RULES.md` outside `QUARSCOPE_PROJECT_ROOT(_ALLOWLIST)`.
- CORS/Host hardening: `Origin: null`, unparseable origins, non-local origins and mismatched `Host` headers (DNS rebinding) are rejected with 403; only same-origin loopback/local-interface requests get CORS headers.
- SSRF guard rewritten (`src/ssrf_guard.js`): canonical IP parsing blocks IPv4-mapped IPv6 (`::ffff:127.0.0.1`, `::ffff:7f00:1`), IPv4-compatible IPv6, CGNAT, link-local, unique-local, multicast, documentation, 6to4/NAT64/Teredo ranges; all DNS answers are checked and HTTP redirects are re-validated hop by hop.
- `/api/fs/list` now limits scoped PATs to `allowedRoots()` (no drive enumeration or browsing outside the allowlist); master token/UI model-scan picker stays unrestricted.

### Fixed
- MCP `tools/call` returns a tool error (`isError: true`) for missing or invalid arguments instead of JSON-RPC `-32603`; non-string/blank `path` values validate as `path is required`.
- Removed the redundant `readOnly` array in `requiredScope()`.

### Build
- Windows installer now carries PE VersionInfo metadata (product name/version, description, company, MIT copyright) and the repository has a privacy policy page.

## [1.1.0-beta.18] - 2026-12-14

### Fixed
- Tool timeline now renders `resultPreview` inline for successful tools as well as errors, so the read_file truncation marker is visible in the UI (acceptance step 6.2).
- The second-chat resizer is hidden at <=1100 px, where pane 2 is a fixed overlay sized at 520 px and dragging did nothing.
- `launch-app.ps1` waits up to 180 s and `launch-quarscope.ps1` up to 600 s; both check whether the node process exited instead of reporting "did not start" for a slow cold boot.

### Tests
- MTP disable override, `QUARSCOPE_MTP`, launcher exit checks, tool preview rendering, and the 1100 px resizer rule are covered.

## [1.1.0-beta.17] - 2026-12-14

### Fixed
- `read_file` returns a normal `{ ok: false, output: 'cannot read file: …' }` result for missing, overlong, and non-file paths instead of throwing ENOENT. MCP `tools/call read_file` returns a tool error instead of JSON-RPC `-32603`.
- `GET /api/file` returns 404 for a missing file and 400 for an invalid/overlong path (500 only for unexpected errors); non-files are rejected with 400.

## [1.1.0-beta.16] - 2026-12-14

### Fixed
- Windows installer now ships `scripts/check-node.js`; the first-run `npm install` preinstall succeeds and writes `.deps-ok` instead of failing on every CLI launch.

## [1.1.0-beta.15] - 2026-12-14

### Fixed
- Installed `quarscope-harness.cmd` parses with Node present; unescaped parentheses in batch echo lines no longer break CLI launches.
- `delete_file` may unlink a junction/symlink whose target is outside the project root; traversal through the link stays blocked. Undo recreates the link without touching the target.

## [1.1.0-beta.14] - 2026-12-14

### Fixed
- Remaining webhook, Slack, PR review, scheduled-task and internal agent helpers default to `QUARSCOPE_PROJECT_ROOT`; REPL call sites pass the workspace root.

## [1.1.0-beta.13] - 2026-12-13

### Added
- Navigation rail, right dock and split chat pane are drag-resizable. Arrow keys resize, Home/End jump to limits, double-click resets, and widths persist across reloads.

### Fixed
- Research template writes `safety.deniedTools` instead of `deniedTool`.
- REPL `/channel`, `/a2a-task`, `/brain-sandbox`, `/bench-real` and `/pairing` honor the workspace root; their helper modules default to it.
- Profiler returns its empty report before the first agent run.
- Proxy streaming uses a defined session id instead of throwing `sid is not defined`.

## [1.1.0-beta.11] - 2026-12-13

### Fixed
- `QUARSCOPE_PROJECT_ROOT` now applies to the code map, MCP server, CLI/REPL/TUI/RPC, and the compare, audit, handoff, stream, webhook and DAG routes.
- Files API defaults to the first allowlist root when only `QUARSCOPE_PROJECT_ROOT_ALLOWLIST` is set.
- Undo restores junctions/symlinks as links instead of an empty file; writes through a final symlink are refused.

## [1.1.0-beta.10] - 2026-12-13

### Security
- File tools reject junctions/symlinks that resolve outside the project root; recursive searches and the code index skip links.
- `delete_file` refuses a missing path, `.`, or the project root before approval.
- Malformed tool-call JSON is returned to the model as an error and never executed.
- Directory deletes snapshot and restore the full tree; a failed snapshot blocks the delete.

### Fixed
- `run_python` waits for the process before deleting its temp script.
- Headless `--json` emits a JSON result and a blocked tool entry when stdin closes.
- Large tool output includes a truncation marker with the original size.
- `harness_generator` requires `fs`/`path`, has no CLI side effects on import, and exits non-zero on failure.
- Files API and dock honor `QUARSCOPE_PROJECT_ROOT`.
- npm package includes `tests/` and `evals/`.
- `.btn-secondary` buttons render outside `.modal-actions`.
- Internal `__rollback__` entries are hidden from the chat tool log and marked successful.

## [1.1.0-beta.8] - 2026-12-13

### Added
- About panel with version, Node, license, GitHub link and Buy Me a Coffee; the top-bar version badge opens it.
- In-app folder picker for model scans, replacing the native dialog that could open behind the browser and hang.
- Scan results group split GGUF/safetensors parts into one row with total size and part count.
- Scan result rows show the containing folder; adapter/LoRA files are tagged and hidden by default.
- Scan filter defaults to file types the active backend can load (GGUF for llama.cpp/LM Studio/Ollama, safetensors for vLLM); "All file types" shows everything.

### Changed
- Empty model scans search every fixed drive, capped at 15 seconds, and skip system folders, junctions and tiny GGUF files.
- Model scans accept a drive letter (`C:`) and treat it as the drive root.
- Scan list shows up to 100 results instead of 30.

## [1.1.0-beta.7] - 2026-12-13

### Added
- Chat approval modes: Ask, Read-only, Auto-edit and Full-auto.
- Read-only analysis mode blocks writes and command execution and tells the model to inspect only.
- Approval modal: allow once, allow the exact call for this session, or allow the tool for this session.
- Project scaffold in Settings (same `AGENTS.md` / `PATH_RULES.md` output as `--init`).
- Model scans accept a file path and trim surrounding whitespace/quotes.

### Fixed
- Uninstall removes the empty `%LOCALAPPDATA%\QuarScopeHarness` folder after data deletion.

## [1.1.0-beta.6] - 2026-12-13

### Added
- Model fit estimator, GGUF chat-template preflight, deterministic canary, and a local trust ledger in the model picker.
- Hardware capability probe (Vulkan/CUDA/Metal) and a dry-run auto-tune card in Settings.
- `--init` project scaffolding: `AGENTS.md` and `PATH_RULES.md` with detected test/lint/run commands (Node/Python/Rust/Go/Java/.NET).
- Backend connection profiles: save/apply/remove backend type, URL and model in Settings, with API and MCP tools.

### Changed
- Auto-tune reports backend/context/tool-budget presets only; it does not recommend a model.

## [1.1.0-beta.5] - 2026-12-13

### Fixed
- A fresh data directory now shows onboarding again even if Edge/Chrome remembered it from an earlier install.
- The Windows installer no longer shows the destination-folder page or the "folder already exists" prompt.
- Uninstall deletes all app data. The empty `%LOCALAPPDATA%\QuarScopeHarness` install folder may remain (cleanup tracked for the next beta).

## [1.1.0-beta.4] - 2026-12-13

### Fixed
- "Delete my data" on uninstall now stops the app's own Node server first, so the database, WAL files, and logs are removed instead of left locked.
- Upgrades no longer show the "destination folder already exists" prompt.

## [1.1.0-beta.3] - 2026-12-13

### Added
- The Windows uninstaller now asks whether to delete sessions, settings, schedules, and logs. The default keeps them for a future reinstall.

### Fixed
- The Windows launcher no longer flashes a console window; shortcuts start minimized and hidden.
- Launcher failures now show an error dialog and write `launcher.log` instead of closing silently.

## [1.1.0-beta.2] - 2026-12-13

### Fixed
- Windows installer now launches the web UI by default; the finish and desktop shortcuts no longer open the CLI/TUI.
- Per-user Windows install under `%LOCALAPPDATA%` with a writable data directory, so sessions and settings work without admin rights.
- Added a hidden web-UI launcher that opens Edge/Chrome in app mode.

## [1.1.0-beta.1] - 2026-12-13

### Added
- Self-contained Linux AppImage and Debian package, bundling Node and the UI.
- Linux CI build with SHA-256 checksums.
- `QUARSCOPE_PUBLIC_DIR` for packaged builds that ship `public/` externally.

### Changed
- Model search opens Hugging Face repositories; the harness no longer claims an in-app model pull and does not bundle weights.
- Docker serves the UI on port 3000 with a reachable host llama.cpp backend.
- Documentation covers Linux packages, the security policy, third-party notices and the code of conduct.

## [1.0.1] - 2026-11-25

### Fixed
- Installation: Windows installer now preflights Node.js 22.13+ with actionable messages; launcher no longer hides npm failures, uses `--omit=dev`, and records a dependency marker. Inno uninstall removes stale `node_modules`/lockfiles; `install.ps1` preserves `data/` and handles GitHub source zips.
- Packaging: `package.json` is the single version source; CI checks version strings across installer/docs/changelog. Release workflow honors its `tag` input, derives versions from the tag, refuses mismatches, and publishes SHA-256 checksums. Standalone binary builds use pkg 6 + Node 24 targets and `--out-path` (pkg 5/node22 produced broken binaries).
- Web UI: chat now posts `message` (server API field), onboarding actually applies the chosen model and auth token, token auth is read per request with a constant-time comparison, and tool auto-approval from the browser is opt-in (`QUARSCOPE_WEB_AUTO_APPROVE`).
- TUI: fixed a temporal-dead-zone `root` reference that made `node src/index.js --tui` crash immediately.
- Offline: Preact/htm/Tailwind are vendored under `public/vendor/`; service worker is registered, versioned, and caches all UI assets.
- Security: static file serving rejects `../` and encoded traversal paths; new `src/http_utils.js` helper with tests.
- npm global installs: added a shebang and a `preinstall` Node version guard so `npm i -g` fails clearly on unsupported runtimes instead of leaving a broken CLI.

### Added
- `scripts/check-version-consistency.js`, `scripts/check-node.js`, `docs/TROUBLESHOOTING.md`, and regression tests for entry points, web auth, path traversal, and UI wiring.

## [0.64.0] - 2026-11-21 through 2026-11-25

See ROADMAP.md and git history for per-version detail (v0.64–v0.85). Highlights:

- v0.64–v0.66: UX overhaul and enhancements (onboarding wizard, command palette, toast notifications, dashboard, help panel, keyboard shortcuts, session sidebar, drag-and-drop, tool timeline, responsive layout). 59 issues closed.
- v0.67: publishing setup (npm OIDC trusted publishing, Docker/GHCR, Pages, Discussions, wiki, AirLLM provider, ledger seq-collision fix, installer version fix, --version flag).
- v0.68–v0.74: web UI overhaul (Preact, vendored deps, CORS, auto-start Ollama, model management, streaming chat, conversation export, multi-model comparison, file browser, conversation search, themes, keyboard shortcuts, auto-update).
- v0.75–v0.77: issue fixes (#60–#90), batch 1 & 2 UX (file browser, conversation search, themes, split editor, attachment chips, session tags).
- v0.78–v0.80: issue fixes (#85–#94), batch 3 (model probes, skill scanner, verified secret scanning, audit pipeline, MCP inspector, nuclei templates, crawler, remediation, doc conversion, handoff, conversation templates, A/B testing, browser vision tools).
- v0.81–v0.85: batch 4 & 5 (http probe, pentest eval, tiny router, deck PDF, skill schema, architecture map, guardrail API, IoC import, synthetic logs, Teams/Mattermost, agent CLI adapters, package guard, LSP rename, multi-model A/B, malware scan, i18n, skills catalog, a11y/PWA), plus issue fixes (#95–#99).

## [0.63.0] - 2026-11-22

### Added
- Plugin marketplace maturity: categories, ratings, tags, filters, enable/disable, update, info, stats
- Install from content/URL with dependency auto-install
- 8 curated featured plugins

## [0.62.0] - 2026-11-22

### Added
- Interactive multi-file diff review UI (accept/reject hunks per file)

## [0.61.0] - 2026-11-22

### Added
- Model provider breadth: 18 providers (Ollama, LM Studio, llama.cpp, vLLM, text-gen-webui, KoboldCpp, LocalAI, Jan, OpenAI, Anthropic, Groq, Mistral, DeepSeek, Together, Fireworks, Cohere, OpenRouter, Gemini) with auto-detection
- Plugin marketplace (search, install, uninstall, list)

## [0.60.0] - 2026-11-22

### Added
- Multi-file diff review (parseDiff, review, fullReview, stagedReview, unstagedReview, applyHunks)

## [0.59.0] - 2026-11-22

### Added
- Git-aware editing: status, diff, commit, blame, branch, stash, log, show, reset, auto-commit
- `--auto-commit` flag

## [0.58.0] - 2026-11-22

### Added
- Multi-pane TUI (status bar, chat, sidebar, command palette)
- LSP client (hover, definition, completion, diagnostics, didOpen)
- `--tui` flag

## [0.57.0] - 2026-11-22

### Added
- Tailwind CSS via CDN
- pdf-parse support in office preview
- Proper Windows installer (Inno Setup)
- README rewrite
- upstream deprecated
- Repository made public

## [0.56.0] - 2026-11-22

### Added
- Swarm orchestration, dependency patch proposals, phase-based tasks
- Bug-hunting flow, awesome-re 17k index, MCP presets
- Vuln-patterns library, markdown memory, metrics

## [0.55.0] - 2026-11-22

### Added
- Preact web UI (via CDN, zero npm deps)

## [0.54.0] - 2026-11-22

### Added
- Native RE tooling (REA, Ghidra, Craft modules)
- Expanded RE index (30+ entries, categories, online search)

## [0.53.0] - 2026-11-22

### Added
- Private knowledge base, DingTalk/Feishu channels, Office preview
- PAT-gated stream actions, filesystem MCP resources
- Tool variants, tool annotations, access management IaC

## [0.52.0] - 2026-11-22

### Added
- IM channel adapters (Telegram, Discord)
- GitHub webhook event-driven agents
- File attachments, graph memory via MCP

## [0.51.0] - 2026-11-22

### Added
- Projects with instructions + document shelf
- Hippocampus memory, skill factory, UI replay, embedded Python client

## [0.50.0] - 2026-11-22

### Added
- Session goals, personal access tokens, token dashboard
- Proof-of-work artifacts, Codex-style approval modes

## [0.49.0] - 2026-11-22

### Added
- Roadmap from deer-flow, symphony, codex exploration

## [0.48.0] - 2026-11-22

### Added
- MCP protocol extensions (conformance, Apps, Tasks, .mcpb, interceptors, uploads, skills)

## [0.47.0] - 2026-11-22

### Added
- Streamable HTTP MCP server mode
- MCP reference servers (sequential thinking, fetch_url, time, registry browser, Everything fixture)

## [0.46.0] - 2026-11-22

### Added
- MCP reference servers from modelcontextprotocol/servers

## [0.45.0] - 2026-11-22

### Added
- Full app parity (keyless engines, simulated approval, citations, netvein, vision, proxy abort, RE index, AST chunking, remote docs)

## [0.44.0] - 2026-11-22

### Added
- App-parity gaps (rich chat UI, memory RAG, model discovery, lenient parsing, SSRF guard, context meter, UI config, default skills, squeeze)

## [0.43.0] - 2026-11-22

### Added
- Reliability & verification (session briefs, deterministic compaction, error recovery, chaos, silent-failure, honesty, boundary bench, replay guard, MCP pinning, Merkle, readiness, trajectory UI, cost routing, tool contracts, agents-as-tools, equipment registry)

## [0.42.0] - 2026-11-22

### Added
- Roadmap from harness tools search pages 5-8

## [0.41.0] - 2026-11-22

### Added
- Tool systems & evidence (tool state/eval, evolution search, config matrix, migration recipes, confidence memory, event replay, context reset, identity audit, 5-layer spans, evidence bundles, composable APIs)

## [0.40.0] - 2026-11-22

### Added
- Roadmap from harness tools search pages 1-4

## [0.39.0] - 2026-11-22

### Added
- Clear remaining deferred (simulated browser, plugin UI, 5-layer security, layer registry, markdown governance, trace export, native adapters)

## [0.38.0] - 2026-11-22

### Added
- DiggerHQ integrations (Slack gateway, WS bridge, serverless, Podman, PR review, CI resolver, CVE reachability)

## [0.37.0] - 2026-11-22

### Added
- DiggerHQ patterns (brain/sandbox, health failover, git state, bug repro, maintenance templates, speed bench, runtime contract, sandbox fingerprint)

## [0.36.0] - 2026-11-22

### Added
- Roadmap from diggerhq with feasibility ratings

## [0.35.0] - 2026-11-22

### Added
- Decisions & interop (decision gates, workflow state machine, two-bar goals, geometric memory, session converter, arch rules, AIBOM, SSH bridge)

## [0.34.0] - 2026-11-22

### Added
- Retrieval & reporting (semantic tools, YAML evals, pass@k, failure clusters, ledger rewind, Gems, AHP gateway, SARIF)

## [0.33.0] - 2026-11-22

### Added
- Interfaces & governance (dual-graph memory, constitution, BiDi, SSE, config installer, multi-search, routing eval, control plane)

## [0.32.0] - 2026-11-22

### Added
- Memory & control (graph memory, UI replay, executor/verifier separation, self-writing policy, debugger, cheapest-model finder, code-flow map)

## [0.31.0] - 2026-11-22

### Added
- Protocol & isolation (A2A, DAG editor UI, local voice, sealed Docker, multi-tenant)

## [0.30.0] - 2026-11-22

### Added
- P2 platform (task board, context FS, event bus, ACP, benchmarks, docs, pentest pipeline)

## [0.29.0] - 2026-11-22

### Added
- Security & local inference (hardware detect, gateway, admission, vuln scanner, security KB, deep research, continual, memory hierarchy)

## [0.28.0] - 2026-11-22

### Added
- Ecosystem & tooling (runtime manager, shadow AI, skill packages, MCP marketplace, self-improvement, templates/themes/RPC, harness-as-code, config discovery)

## [0.27.0] - 2026-11-22

### Added
- Context & control (AX browser, capsules, rollback, task state, web search, slop filter, peer review)

## [0.26.0] - 2026-11-22

### Added
- Audit & evolution (ledger, action guardrails, counterfactual evolution, file-first verification, waste detection, mailbox)

## [0.25.0] - 2026-11-22

### Added
- Trust & governance (lifecycle, PII, charter, Windows robustness, pairing evals, bi-temporal memory)

## [0.24.0] - 2026-11-22

### Added
- Teams & interfaces (teams, JSON CLI, context files, read-only, markdown extract)

## [0.23.0] - 2026-11-22

### Added
- Trust & tuning (MCP security scanner, source-bound memory, contract baselines, optimizer, cron)

## [0.22.0] - 2026-11-22

### Added
- Roadmap from harness search pages 4-6

## [0.21.0] - 2026-11-22

### Added
- Computer use (CDP browser tools)

## [0.20.0] - 2026-11-22

### Added
- DAG orchestration + multi-critic evaluation pipeline

## [0.19.0] - 2026-11-22

### Added
- Voice input/output (Web Speech API)

## [0.18.0] - 2026-11-22

### Added
- Run capture, harness score, reliability attribution

## [0.17.0] - 2026-11-22

### Added
- Roadmap from GitHub harness search

## [0.16.0] - 2026-11-22

### Added
- Integration/skills/memory panels, version/errors/backup UI, Docker, RE wiring, allowlist

## [0.15.0] - 2026-11-22

### Added
- Web UI branching, approval, model mgmt, PWA, auth/rate limit, installers

## [0.14.0] - 2026-11-22

### Added
- Integration/skills/memory panels, version/error-log/backup UI

## [0.13.0] - 2026-11-22

### Added
- Ecosystem exploration 2 items

## [0.12.0] - 2026-11-22

### Added
- Ecosystem exploration 1 items

## [0.11.0] - 2026-11-22

### Added
- Packaging (build script, install script, offline update checker)

## [0.10.0] - 2026-11-22

### Added
- Policy engine, sandbox rings, skill auto-create, session search, capture, observability

## [0.9.0] - 2026-11-22

### Added
- Async/background tools, state-diff grading, large-tool-set stress, advanced routing, TOML config, benchmark suites

## [0.8.0] - 2026-11-22

### Added
- Tool sets, SKILL.md import, proxy mode

## [0.7.0] - 2026-11-22

### Added
- Enhanced doom-loop, richer hooks, tool context, format converters, OTel export

## [0.6.0] - 2026-11-22

### Added
- Richer hooks, enhanced doom-loop, state-diff grading, advanced routing, conversation state accessor

## [0.5.0] - 2026-11-22

### Added
- Doom-loop detection, composable stop conditions, mock MCP services, tool-payload stress testing, multi-backend router

## [0.1.0] - 2026-11-22

### Added
- Initial harness scaffold: agent loop, tool registry, backends, storage, MCP client, compaction, hooks, tracing, eval, vault, backup, proxy, web UI
```
