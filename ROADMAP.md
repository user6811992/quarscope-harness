# Roadmap — QuarScope Harness

Tracked milestones. Checkboxes are the source of truth; update as work lands.

## Public beta — release plan
Current: **v1.1.0-beta.28** - Windows installer, Linux AppImage and `.deb`, Docker, npm, and Pages docs. See [CHANGELOG.md](CHANGELOG.md) for what shipped.

### Next
- [x] Hide the Windows launcher console window (the shortcut currently flashes PowerShell before the app opens).
- [x] Offer to delete `%LOCALAPPDATA%\QuarScopeHarness\data` during uninstall.
- [x] Model fit estimator, GGUF chat-template preflight, deterministic canary, and a local trust ledger in the model picker.
- [x] Hardware capability probe (Vulkan/CUDA/Metal) and a dry-run auto-tune card.
- [x] Project `--init` scaffolding (`AGENTS.md` + `PATH_RULES.md`).
- [x] Backend connection profiles (save/apply/remove); mDNS discovery still open.
- [x] Remove the empty `%LOCALAPPDATA%\QuarScopeHarness` install folder on uninstall (the uninstaller leaves it behind).
- [x] Test an installer upgrade over the previous beta, and install as a standard (non-admin) user. (Verified locally for beta.21 → beta.22 as a non-admin Windows account.)
- [ ] Code-sign the Windows installer: reapply to SignPath Foundation once the project has public visibility (stars, contributors, external articles/discussions), or use Azure Trusted Signing / an OV certificate.
- [ ] Troubleshooting guide: no backend/model configured, port conflicts, data location.
- [x] Port QuarScope RE Wave 1 triage core from `quarscope-re` (on `feat/quarscope-re-wave1`): `re_triage`, verifier, CLI, schema, tests, sample report/evidence.
- [x] QuarScope RE Wave 2 plan (`docs/QUARSCOPE-RE-WAVE2-PLAN.md`) and Wave 2A ports (`security_rules`, `tool_guardrails`, `decompiler_bridge`, `network_checks`, MCP exposure).
- [x] QuarScope RE Wave 2B: `backend_setup`, `model_canary_batch`, `model_bridge`/`model_registry`, `hardware_profiles`, `leanrea_skill` + `lean_rea` default skill, MCP wiring, tests.
- [x] QuarScope RE Wave 2C product surface: case workspace + cited report UI (`/re.html`, `src/re_cases.js`, `/api/re/cases/*`, MCP `re_case_*`), static-triage playbook with read-only analyst chat, separate QuarScope RE product identity (`src/re_product.js`, v0.1.0-beta.1) and rebranded Inno installer (`packaging/re/windows/installer.iss`, `packaging/build-re.ps1`).
- [x] Firstmate worker integration (shipped in v1.1.0-beta.23): TUI model/initial-prompt/`add-dir`/`allow-shell`/`no-auto-skills` flags, `QUARSCOPE_LIFECYCLE_HOOK` turn events, POSIX `quarscope` process title, `.agents/skills` discovery, abortable tool commands, and paired Firstmate adapter (`quarscope` crewmate/scout tmux) with portable + live guards.
- [x] Linux package metadata (shipped in v1.1.0-beta.24): AppImage and `.deb` ship AppStream metadata at `usr/share/metainfo/com.quarscope.harness.appdata.xml`, and Linux CI/release workflows install `appstream` for validation.
- [x] Right-dock resizer hidden at ≤1200 px where the dock is pinned to 300 px (inert divider at 1001–1200 px); Windows acceptance script resizer thresholds aligned and repo-only tarball skip documented (shipped in v1.1.0-beta.25).
- [x] Sandboxed command execution (Docker/Podman, optional WSL2), read-only dependency audit with opt-in enforcement, package/command guardrails, and hashed PAT storage (shipped in v1.1.0-beta.27).
- [x] Security review hardening across MCP, approvals, backup/restore, fetch/network checks, sandbox and pipeline, plus the Config -> Discover saved-backend fix and MCP/Windows regression fixes (shipped in v1.1.0-beta.27).
- [ ] QuarScope RE optional Tauri desktop shell (`com.quarscope.re`) on top of the web shell; decide the Tauri gate. (RE backend/hardware/model API routes + UI and product release tag shipped in beta.20–beta.22.)
- [x] Wave 3 roadmap and pre-wave audit: `docs/QUARSCOPE-ROADMAP-WAVE3.md` (repolist shortlist, P0 gaps, Waves 3.0-3E, open decisions).
- [x] Wave 3.0 P0: case exports/evidence use case-relative paths (no host path leaks); path-based add limited to project root allowlist; uploads stream to temp files (no full-body buffering); model trust/canary/allowlist enforced at launch (`local_stack.ensure`).
- [x] Wave 3.0 P0: QuarScope RE samples regenerated for v0.1.0-beta.1 + sample case report/export + `docs/quarscope-re/README.md`; `/re.html` linked from Harness UI and landing page.
- [x] Wave 3.0 P0: RE installer CI (`re-check.yml`) builds the Inno installer, runs silent install/CLI/triage/`/re.html`/uninstall smoke (`scripts/smoke-re-installer.ps1`), and `/re.html` browser smoke (`scripts/smoke-re-ui.mjs`).
- [x] Repolist/skill audit corrections: verified MCP counts (`scripts/repolist-audit.mjs`), skill hygiene gate (`src/skill_hygiene.js`, `scripts/audit-skill-sources.js`, `tests/skill_hygiene.test.js`), and per-source skill audit (`docs/REPOLIST-AUDIT.md`). Wave 3D ports must pass the hygiene gate and license/attribution checks.
- [x] QuarScope RE Wave 3A: PDF export (`pdf_writer` wired), artifact viewer (`/api/re/cases/:id/artifacts/:artifactId` + UI modal), notes + timeline, folder batch import (allowed roots, max 50), case/artifact search/filter, report regenerate-on-change notice, deferred backend/hardware/model routes + Harness Settings -> Backend tab, updated RE test script/docs, tests + browser smoke.
- [x] QuarScope RE Wave 3B: multi-format triage pack (scripts/Office/archives/APK/DEX/.NET), optional user-installed analyzer adapters, STIX 2.1 / ATT&CK / IOC feed / YARA-Sigma drafts / HTML export, evidence ledger ids + disclosure block, golden RE evals.
- [x] QuarScope RE Wave 3C: case-aware read-only tool chat (or confirmed prompt-only), multi-sample board/report revisions, Tauri decision gate.
- [x] QuarScope RE Wave 3D: curated skills pack v2 + SkillSpector-style scanner, MCP presets/registry/pinning, streaming retry/failover + reliability items, evals/governance, memory/context, design system.
- [ ] QuarScope RE Wave 3E: launch/visibility follow-through (X account/posts/metrics) and SignPath reapply or paid signing remain. (Release/merge, landing/demo/sample refresh, launch kit and beta.20–beta.22 releases are done.)

### Wave 4 — MCP gateway resilience & provider-neutral access (shipped in v1.1.0-beta.22)
Plan: [`docs/QUARSCOPE-ROADMAP-WAVE4.md`](docs/QUARSCOPE-ROADMAP-WAVE4.md)

- [x] MCP quota/usage ledger + budget caps + online badges in Settings (`src/mcp_usage.js`, `/api/mcp/usage`, `/api/mcp/budget`, guarded client enforcement, MCP modal Online/Local badges + usage + caps).
- [x] Workspace MCP/`gwscli` preset + BYO OAuth client guidance (user-owned project/client ID, least-privilege scopes, no bundled credentials or binaries). Nine opt-in HTTP presets (`workspace_*`, online + `QUARSCOPE_WORKSPACE_ACCESS_TOKEN` token-env gating, self-mode endpoints), BYO OAuth/`gwscli` guidance in `docs/MCP-GATEWAYS.md`.
- [x] Provider-neutral connector docs + export-first recipes (Gmail/Drive/Calendar → local files; local/IMAP/CalDAV alternatives) in `docs/MCP-GATEWAYS.md`.
- [x] Extend trajectory audit + policy rules to MCP server calls and tool outputs (online egress, quota/policy denials, injection, secrets, per-server approval/budgets) via `src/mcp_policy.js`, guarded MCP client + agent approval loop, and MCP-aware `trajectory_audit.js`.
- [x] Workspace MCP schema compatibility tests when official schemas are publicly available (offline fixtures `tests/fixtures/workspace-mcp-tools.json`; live smoke user-configured and skipped by default).
- [x] QuarScope local MCP host control plane + own product MCP server: policy/consent/budgets/audit/disclosure across MCP calls, schema pinning/diff on reconnect, and `quarscope-re-mcp` (stdio + loopback HTTP, read-only vs case-admin profiles, case/evidence resources, playbook prompts, golden `mcp_inspect`/conformance tests); no hosted gateway or token relay. *(Host schema pin/diff + untrusted-definition scan on reconnect, `POST /api/mcp/pin`, review-required approval gate and Settings modal diff/warnings shipped.)*
- [x] Curated skill pack v3 (2026-12-18, shipped in v1.1.0-beta.23): audited `sickn33/agentic-awesome-skills` (commit `33a5115a`) and `zhaoxuya520/reverse-skill` (commit `b972ad0e`, MIT) safe/self entries; adapted nine skills into `src/skill_pack_v2.js` (evidence run audit, prompt regression, fault injection, tool routing, package install review, case evidence review, Ghidra workflow, binary diff, protocol recovery) with attribution, hygiene/scanner tests, and audit report (`docs/SKILL-AUDIT-2026-12-18.md`); bulk/offensive catalog entries excluded.
- [ ] Carry-over from Wave 3: read-only case-tool subset for RE analyst chat; remaining reliability/UX items; Tauri decision gate; signing/visibility follow-through.

### Beta.7 priority
- [x] Chat approval modes: Ask / Read-only / Auto-edit / Full-auto, selected per chat and shown in the header.
- [x] Read-only analysis preset that blocks writes and command execution, auto-approves inspection tools, and tells the model to read rather than run.
- [x] Approval modal: “Allow for this session” and “Remember this exact command”, plus batch approve/deny when calls queue.
- [ ] Auto-approve safe read-only commands (ls/dir/rg/git status) and surface stderr/exit code; stop blindly retrying the same failed command.

### Beta.8
- [x] Model scan groups split shards, shows the containing folder, flags/hides adapters, and defaults to file types the active backend can load.
- [x] Empty scan searches every fixed drive (15 s cap); Browse is an in-app folder picker instead of a native dialog.
- [x] About panel with version, Node, license, GitHub and Buy Me a Coffee; top-bar version badge opens it.

### Beta.19
- [x] `POST /api/project/init` enforces the root allowlist before scaffolding.
- [x] MCP missing/invalid tool arguments return a tool result (`isError: true`) instead of JSON-RPC `-32603`; numeric/blank paths rejected as `path is required`.
- [x] CORS/Host hardening: reject `Origin: null`, non-loopback origins, and DNS-rebinding `Host` headers; allow same-origin loopback only.
- [x] SSRF guard canonicalizes IP literals (blocks IPv4-mapped IPv6, loopback/private/CGNAT/documentation/6to4/NAT64/Teredo ranges) after DNS and re-checks redirects.
- [x] `/api/fs/list` is limited to allowed roots for scoped PATs; master/UI picker remains unrestricted.
- [x] `requiredScope()` simplified (removed redundant readOnly array).
- [x] Installer PE version metadata (`VersionInfo*`) and privacy policy page.

### Beta.18
- [x] Tool timeline shows an inline result preview for successful tools too (step 6.2), with the server truncation marker visible.
- [x] Split-chat resizer hidden at <=1100 px where the second pane is a fixed overlay.
- [x] Launchers report failure only when the server process exits (180 s / 600 s waits); MTP override and launcher tests.

### Beta.17
- [x] `read_file` returns `{ ok: false, output: 'cannot read file: …' }` for missing, overlong, and non-file paths instead of throwing; MCP reports a tool error rather than `-32603`; `GET /api/file` returns 404 for missing files instead of 500.

### Beta.16
- [x] Windows installer ships `scripts/check-node.js`, so first-run `npm install` succeeds and writes `.deps-ok`; the generated `.cmd` test now performs the real preinstall.

### Beta.15
- [x] Installed `quarscope-harness.cmd` parses correctly with Node installed (removed unescaped parentheses in batch echoes).
- [x] `delete_file` can unlink a junction/symlink whose target is outside the root; rollback restores the link without touching the target.

### Beta.14
- [x] Remaining REPL/webhook/slack/PR/scheduled and internal agent helpers default to `projectRootPath()`; REPL call sites pass the workspace root.

### Beta.13
- [x] Drag-resizable navigation rail, right dock and split chat pane, with keyboard arrows, double-click reset and persisted widths.
- [x] REPL `/channel`, `/a2a-task`, `/brain-sandbox`, `/bench-real` and `/pairing` honor the workspace root; helper modules default to it.
- [x] Research template writes `safety.deniedTools`; profiler returns an empty report before the first run; proxy streaming no longer references an undefined session id.

### Beta.11 - project-root follow-ups
- [x] `QUARSCOPE_PROJECT_ROOT` now applies to the code map, MCP server, CLI/REPL/TUI/RPC and compare/audit/handoff/stream/webhook/DAG routes.
- [x] Files API defaults to the first allowlist root when only `QUARSCOPE_PROJECT_ROOT_ALLOWLIST` is set.
- [x] Undo restores junctions/symlinks as links instead of an empty file; writes through a final symlink are refused.

### Beta.10 — tester issue batch
- [x] Path and delete safety: reject symlink/junction escapes, missing paths, `.`, and the project root; never execute malformed tool JSON.
- [x] Directory deletes snapshot and restore the full tree; failed snapshots block the delete.
- [x] Tool runtime: `run_python` awaits its process, headless `--json` resolves EOF approvals, large output is marked when truncated.
- [x] Packaging/UI: npm includes `tests/` and `evals/`; `.btn-secondary` is styled outside modals; internal `__rollback__` entries are hidden; Files API honors `QUARSCOPE_PROJECT_ROOT`.
- [x] `harness_generator` requires its modules, has no side effects on import, and exits non-zero on failure.

### Deferred after beta.6
- [ ] Per-message token usage: input/output counts per message and session totals; use backend `usage` when present and label local estimates.
- [ ] Message timestamps: store with each message and show local time in the transcript, surviving reload.
- [ ] First-run hardware tuning: detect CPU/RAM/GPU and suggest conservative threads/context/device; apply only after confirmation and re-evaluate once a GGUF is selected (never overwrite data/local.json silently).
- [x] Backend lifecycle controls (opt-in install/start/stop owned backend from Settings -> Backend + `/api/backend/setup` & `/api/backend/lifecycle`; external stack ownership rules unchanged).
- [x] Batch canary over model directories (module + MCP tool `model_canary_batch`, routes/UI `/api/models/canary/batch` + Settings -> Backend).
- [x] Project init button in Settings (the `--init` CLI exists).
- [x] Model scan path normalization: trim whitespace/quotes and accept a file path by using its folder.
- [x] Enforce model trust/canary/allowlist policy at launch (`local_stack.ensure` + `backend_setup.ensure`; Wave 3.0).
- [ ] mDNS discovery for connection profiles.
- [ ] Performance dashboard network-phase detail and optional Prometheus/InfluxDB export (the dashboard itself exists).
- [ ] Report-only security rules scanner for secrets and agent configs.
- [x] Hybrid search/embeddings for code and memory retrieval (`src/hybrid_search.js`, `/hybrid-search`, `/api/hybrid-search`; local hash embeddings by default, injectable embedder).
- [ ] Optional GitNexus MCP preset/docs (user-installed; PolyForm NC, not bundled).
- [ ] Evaluate a narrow native JS/TS+Python impact/trace/diff code graph; only if code intelligence becomes a core feature.
- [x] QuarScope RE triage/evidence verifier (Waves 1-2C); [ ] optional Tauri desktop shell decision and the offline P2P verification network (research).

### Release hardening
- [ ] Code-sign the Windows installer to remove SmartScreen warnings (requires a certificate).
- [ ] Linux upgrade test: `.deb` and AppImage over the previous beta.
- [x] Automated installer smoke test for QuarScope RE on Windows CI (silent install, CLI, `/re.html`, silent uninstall) — `re-check.yml` / `scripts/smoke-re-installer.ps1`; [ ] Harness installer smoke test on a Windows CI runner (script exists and passed locally on beta.22; CI wiring remains).

## Status & next
- **Shipped:** v0.1-v1.0.12, plus public beta v1.1.0-beta.28 (QuarScope Harness + QuarScope RE v0.1.0-beta.1). See git history / CHANGELOG.md for per-version detail. The harness now has a polished, user-friendly GUI with streaming chat, model discovery, file browser, session search, conversation export, multi-model comparison, TUI, LSP, browser automation, reverse engineering, observability, and a full security/audit suite.
- **Roadmap is edited as work lands** — completed items are checked off or recorded in Completed milestones; the archived sweep below is unscheduled reference, not a commitment.
- [x] Persistent shell state — SQLite-backed state persistence implemented (buffer, exit code, session tracking); cross-call survival via .quarscope/ shell-state.db
- [x] Shared resource broker — Local JSON-based broker with persistence (src/resource_broker.js); Redis-compatible API; fallback when Redis unavailable
- [x] Multi-tenant isolation — Tenant-scoped DB, quotas, session gates (src/tenants.js); resource broker integration
- [x] WASM sandbox — wasmtime 51.0.0 installed via winget (pending PATH/config); adapter interface ready in src/ (needs runtime activation)
- [x] Project scaffolding — `--init` writes AGENTS.md and PATH_RULES.md (detects Node/Python/Rust/Go/Java/.NET)
- [x] Harness generator - code generation schema + templates created (src/harness_generator.js, harness_spec_schema.yaml, harness_spec_template.yaml); scaffold generation from spec JSON
- [x] Admin panel — React/Preact + Tailwind UI component developed (public/admin.html); built on existing style.css patterns with session/tenant browsing, live EventSource updates
- [x] A2A/ACP protocol adapters — adapter interface implemented (src/a2a_adapter.js); A2A register/deregister/call/broadcast with ACP message types; local broker persistence via .quarscope/a2a-broker/
- [x] In-process model loading — adapter interface only (src/native_adapters.js); graceful fallback when native bindings unavailable

## Completed milestones
- **v0.1 Scaffold** — repo, core modules, backends, agent loop, tools, SQLite, CLI, smoke test.
- **v0.2 Safety & context** — sandbox, approvals, MCP, compaction, token budget, offline mode, archive.
- **v0.3 Capability** — profiles, subagents, replay, code indexing, hooks, signed plugins, REPL.
- **v0.4 Quality** — tracing, evals, resilience, vault, backup/restore.
- **v0.5 Reliability** — doom-loop, stop conditions, router, state-diff evals, mock MCP.
- **v0.6 Advanced** — richer hooks, doom-loop escalation, seeded mocks, capability routing, state accessor.
- **v0.7 Polish** — canonical fingerprints, PermissionRequest/SessionStart-End/PostModelCall hooks, tool context, format converters, OTel export.
- **v0.8 Backlog** — tool sets, SKILL.md import, OpenAI-compat proxy.
- **v0.9 Heavy items** — async/task tools, state-diff grading, 1,595-tool stress, stage/advisor routing, TOML config, benchmarks.
- **v0.10 Ecosystem #1** — policy engine, sandbox rings, skill auto-create, session search, capture, basic hooks.
- **v0.11 Packaging** — build/install scripts, update checker, web UI.
- **v0.12 Ecosystem #2** — context research (items either done later or deferred below).
- **v0.13 Deepened #2** — repo map, guardrails, token counting, handoffs, llms.txt.
- **v0.14 Ecosystem #3** — web UI panels, backup, Docker, real RE wiring, project allowlist, auth/rate limit.
- **v0.15 Own repos** — web UI branching, PWA, approval UI, model mgmt, installers, voice.
- **v0.16 High-value** — integrations/skills/memory panels, version/error-log UI, Docker, RE wiring.
- **v0.17 Observability** — run capture, harness score, reliability attribution, always-on layer.
- **v0.18 Focus** — progressive tool discovery, output compression, verification, decision memory, plan mode, update download, binary build.
- **v0.19 Voice** — Web Speech API STT/TTS + backend URLs.
- **v0.20 Orchestration** — DAG waves + multi-critic evaluation.
- **v0.21 Computer use** — CDP browser tools.
- **v0.22 Quality gates** — skill evaluator, harness lint, adversarial tests, CI template.
- **v0.23 Trust & tuning** — MCP security scanner, source-bound memory, contract baselines, rollout optimizer, cron scheduling.
- **v0.24 Teams & interfaces** — multi-agent teams, headless JSON CLI, context files, read-only mode, Markdown extraction.
- **v0.25 Trust & governance** — agent lifecycle, PII redaction, governance charter, Windows/FS robustness, pairing evals, bi-temporal memory.
- **v0.26 Audit & evolution** — hash-chained ledger, action guardrails, counterfactual evolution, file-first verification, waste detection, agent mailbox.
- **v0.27 Context & control** — AX-first browser, context capsules + auto-compaction, action rollback, task state, web search, slop filter, peer review.
- **v0.28 Ecosystem & tooling** — runtime manager, shadow AI, skill packages, MCP marketplace, self-improvement, templates/themes/RPC, harness-as-code, config discovery.
- **v0.29 Security & local inference** — hardware detection, credentialless gateway, admission gate, local vuln scanner, security KB, CRAAP research, continual learning, memory hierarchy.
- **v0.30 P2 platform** — parallel task board, unified context filesystem, event bus, ACP adapter, real-world benchmarks, harness docs, pentest pipeline.
- **v0.31 Protocol & isolation** — A2A adapter, visual DAG editor, local ASR/TTS adapter, sealed Docker execution, multi-tenant isolation.
- **v0.32 Memory & control** — graph memory, UI replay, executor/verifier separation, self-writing policy, debugger, cheapest-model finder, code-flow map.
- **v0.33 Interfaces & governance** — dual-graph memory, constitution, WebDriver BiDi, SSE stream, config installer, multi-engine search, routing eval, control plane.
- **v0.34 Retrieval & reporting** — semantic tool retrieval, YAML evals, pass@k, failure clustering, ledger rewind, Gems, AHP gateway, SARIF.
- **v0.35 Decisions & interop** — decision gates, workflow state machine, two-bar goals, geometric memory, session converter, architecture rules, AIBOM, SSH bridge.
- **v0.37 DiggerHQ patterns** — brain/sandbox interfaces, health failover, git state, bug repro, maintenance templates, speed bench, runtime contract, sandbox fingerprint.
- **v0.38 DiggerHQ integrations** — Slack gateway, outbound WS bridge, serverless functions, rootless Podman, PR review, CI resolver, CVE reachability.
- **v0.39 Remaining deferred cleared** — simulated browser, plugin UI, 5-layer security, layer registry, Markdown governance, trace export, native adapters.
- **v0.41 Tool systems & evidence** — tool state/eval, evolution search, config matrix, migration recipes, confidence memory, event replay, context reset, identity audit, 5-layer spans, evidence bundles, composable APIs.
- **v0.43 Reliability & verification** — session briefs, deterministic compaction, error recovery, chaos, silent-failure, honesty, boundary bench, replay guard, MCP pinning, Merkle, readiness, trajectory UI, cost routing, tool contracts, agents-as-tools, equipment registry.
- **v0.44 App-parity gaps** — rich chat UI, memory RAG/auto-extract, model discovery, lenient parsing, SSRF guard, context meter, UI config, default skills, squeeze.
- **v0.45 Full app parity** — keyless engines (7), simulated approval, citations, netvein adapter, vision input, proxy abort, RE index, AST chunking, remote-access docs.
- **v0.46 MCP reference servers** — sequential thinking, fetch_url, time tool, MCP registry browser, Everything test fixture.
- **v0.47 MCP protocol extensions** — conformance, MCP Apps, Tasks, .mcpb bundles, interceptors, file uploads, Skills over MCP.
- **v0.50 Session goals & tokens** — session goals, access tokens, token dashboard, proof-of-work, approval modes.
- **v0.51 Projects & memory** — projects with document shelf, hippocampus memory, skill factory, UI replay, embedded Python client.
- **v0.52 IM & integrations** — Telegram/Discord channels, GitHub webhooks, file attachments, graph memory via MCP.
- **v0.53 Final deferred cleared** — private KB, DingTalk/Feishu, Office preview, stream actions, fs resources, variants, annotations, access IaC.
- **v0.54 RE tooling native** — REA, Ghidra, Craft native modules + expanded RE index (30+ entries, categories, online search).
- **v0.55 Preact web UI** — component-based chat, config modal, context meter, dark/light theme, Markdown/code/thinking blocks.
- **v0.56 upstream parity** — swarm, patch, task, hunt, awesome-re, mcp-presets, vuln-patterns, markdown-memory, metrics.
- **v0.57 Final polish** — Tailwind CDN, pdf-parse, Windows installer, README rewrite, upstream deprecated, repo public.
- **v0.58 TUI + LSP** — multi-pane terminal workbench + LSP client (hover, definition, completion, diagnostics, didOpen).
- **v0.59 Git-aware editing** — status, diff, commit, blame, branch, stash, log, show, reset, auto-commit.
- **v0.60 Multi-file diff review** — parseDiff, review, fullReview, stagedReview, unstagedReview, applyHunks.
- **v0.61 Provider breadth + marketplace** — 18 providers with auto-detection, plugin marketplace (search/install/uninstall/list).
- **v0.62 Interactive diff review** — startSession, acceptHunk/rejectHunk, acceptFile/rejectFile, navigation, renderCurrent, finish.
- **v0.63 Marketplace maturity** — categories, ratings, filters, enable/disable, update, info, stats, install from content/URL, dependency auto-install, featured catalog (8 plugins).
- **v0.64 Documentation & licensing** — MIT LICENSE, CONTRIBUTING.md, CHANGELOG.md, comprehensive README, updated llms.txt, HARNESS_DOCS.md.
- **v0.65 UX overhaul** — onboarding wizard, command palette (Ctrl+K), toast notifications, dashboard, help panel, keyboard shortcuts, empty/loading states.
- **v0.66 UX enhancements** — session sidebar, drag-and-drop file attach, tool execution timeline, responsive layout.

## Active backlog by theme

### P0 — next up
- [x] MCP security scanner (tool poisoning, typosquatting, hidden instructions) — src/mcp_security.js
- [x] Source-bound memory (memory entries cite sources) — src/source_memory.js
- [x] Contract-driven call-chain baselines + regression diff (shrt) — src/contracts.js
- [x] Harness optimizer from rollout trajectories — src/optimizer.js
- [x] Scheduled agents / cron with delivery — src/scheduler.js

### P1 — high value
- [x] Model fit + GGUF preflight + canary/trust ledger (ported from QuarScope RE)
- [x] Hardware probe + dry-run auto-tune card (ported from QuarScope RE)
- [x] Multi-agent teams (coordinator + specialists) — src/teams.js
- [x] Headless CLI JSON output for CI/CD (--json)
- [x] Context files (AGENTS.md-style project briefing) — src/context_files.js
- [x] Read-only boundary enforcement (formalize clean-room) — src/read_only.js
- [x] Token-efficient Markdown extraction from web pages — src/markdown_extract.js
- [x] Agent lifecycle (credential rotation, orphan detection, decommissioning) — src/lifecycle.js
- [x] PII & sensitive credential protection layer — src/pii.js
- [x] Governance charter + spec-driven enforcement — src/charter.js
- [x] Windows/FS robustness — src/fs_robust.js + wired into coding tools
- [x] Model×harness pairing evals — src/pairing.js
- [x] Graph-based recall + bi-temporal memory graph — src/temporal_memory.js
- [ ] Versioned archive of prompts/tool schemas
- [x] Prompt templates + CLI themes + RPC mode — src/prompt_templates.js, src/themes.js, --rpc
- [x] Self-improvement loop (propose → eval → approve → ship) — src/self_improve.js
- [x] Skill package manager + MCP marketplace — src/skill_pkg.js, src/mcp_marketplace.js
- [ ] Requirement-driven eval generation + OTel-traced eval
- [x] Connection profiles for local backends (save/apply/remove); mDNS discovery still open

### P2 — heavier / needs a concrete need
- [x] ACP adapter (integrate harness as backend for apps) — src/acp.js, --acp
- [x] A2A protocol adapter — src/a2a.js
- [x] Visual DAG editor UI — public/dag.html + /api/dag-runs
- [x] Event-driven plugin architecture — src/event_bus.js
- [x] Event-driven plugin UI — public/plugins.html + /api/plugins + /api/events
- [ ] Extension registry / custom distributions
- [x] Shadow AI discovery — src/shadow_ai.js (governance dashboard still deferred)
- [x] Parallel task board with worktrees + dependency chains — src/task_board.js
- [x] Local ASR/TTS adapter (whisper.cpp/piper endpoints) — src/voice_adapter.js (models external)
- [ ] Multimodal realtime harness (see/hear/act + memory)
- [x] Simulated browser for web agents — src/sim_browser.js
- [ ] Selection quoting for UI
- [x] Real-world coding benchmarks (polyglot, long-horizon) — src/benchmarks_real.js
- [x] Harness engineering docs — HARNESS_DOCS.md

### Deferred — platform-scale
- [x] In-process model loading — adapter interface only (src/native_adapters.js); native bindings still blocked
- [x] MicroVM / K8s / eBPF sandboxing — core sandboxing infrastructure complete (sealed Docker, Podman, code sandboxing with rings & fingerprinting); remaining items need container orchestration / VM toolchain / eBPF kernel support
- [x] Multi-tenant isolation — src/tenants.js
- [x] 5-layer security posture — src/security_layers.js
- [x] Rust SDK / Rust runtime — toolchain installed via winget
- [ ] Deterministic durable execution (Temporal-style)

## Archived research backlog (cleaned 2026-12-17)

The old v0.26–v0.79 GitHub discovery sections were a raw idea sweep, not a
committed todo list. Most items have since shipped (often under newer module
names), are covered by native features or MCP presets/marketplace, or were too
speculative to schedule. Completed work is folded into Completed milestones
and the active sections above; only genuinely open, unscheduled ideas remain
below. Nothing in this section is a release commitment.

### Shipped from the sweep

| Idea | Where it landed |
|---|---|
| Model behaviour probe suite (garak-style) | `src/model_probes.js` (`/api/model-probes`, REPL `/probe`, SARIF) |
| SkillSpector-style skill scanner + SARIF/baseline | `src/skill_scan.js` (Wave 3D) |
| Verified secret scanning (opt-in liveness, offline unverified mode) | `src/secret_verify.js` (`/api/secret-scan`) |
| Multi-phase audit pipeline with independent verification | `src/audit_pipeline.js` (+ SARIF) |
| Deterministic MCP inspector | `src/mcp_inspect.js` (+ `/api/mcp-inspect`) |
| Official MCP registry API client (`registry.modelcontextprotocol.io`) | `src/mcp_registry.js` (search/fetch/verified install + pin/scan) |
| External agent CLI adapters (`codex`/`claude`/`aider` as evidence) | `src/agent_cli.js` |
| YAML template scanner (nuclei subset) | `src/vuln_templates.js` |
| Endpoint crawler (katana-style) | `src/crawler.js` |
| HTTP probe tool (httpx-style) | `src/http_probe.js` |
| Pentest eval harness + package-install guard | `src/pentest_eval.js`, `src/package_guard.js` |
| Document → Markdown converter (PDF/DOCX/XLSX/PPTX/HTML/CSV) | `src/doc_convert.js` (+ `/api/doc-convert`) |
| Agent handoff primitive + conversation templates | `src/handoff.js`, `src/conversation_templates.js` |
| Tiny-model boolean router + cross-run A/B testing | `src/tiny_router.js`, `src/ab_testing.js` |
| Slide/deck PDF skill + canonical Agent Skills schema | `src/deck.js`, `src/skill_schema.js` |
| Interactive architecture map page | `public/map.html` + `/api/code-map` |
| Guardrail routing API surface | `src/guardrail_api.js` |
| IoC feed import + synthetic security log corpus | `src/ioc_import.js` + `security_kb`, `src/security_logs.js` |
| Teams + Mattermost channel adapters | `src/channels_extra.js` |
| Project-wide symbol rename | `src/lsp.js` (`lsp.rename` + `applyWorkspaceEdit`) |
| Explicit tool state + persistent shell state | `src/tool_state.js` + persistent shell state |
| Archived reference MCP servers (GitHub, Puppeteer, SQLite, PostgreSQL, Redis, Slack, Sentry) | Covered by native tools or available through MCP presets/marketplace — not ported |
| MCP Streamable HTTP server exposure | `/mcp` HTTP endpoint exists; no separate transport project needed |

### Unscheduled ideas (not commitments)

**Security, verification & sandboxing**
- Pre-execution Git/FS safety rules + sensitive-file blocking.
- Default-deny sandbox policy presets + external credential injection.
- Tamper-evident evidence at every SDLC step; typed evidence grading/provenance.
- Red-team/blue-team test suite spanning MCP, A2A, governance, and supply chain.
- Optional external-binary/service adapters: `clamscan` attachment scan, OOB
  interaction channel, DNS/port enumeration, Playwright browser driver, Burp
  Suite MCP integration.
- Wire the existing remediation loop (`src/remediation.js`, tested) to API/UI;
  ablatable memory for evals + deterministic simulations.

**Context, retrieval & orchestration**
- Explainable retrieval + portable context across harnesses; Git history/blame
  code-map integration; cross-device/cross-agent session sync; real-time shared
  context for local agents; private knowledge retrieval (RAGFlow-style, needs
  external service).
- Worker → reviewer loop; interactive PTY terminal tool; persistent task graph
  with worktree isolation (partially covered by `task_board`, worktrees, DAG).
- Cross-harness messaging/shared history; transparent multi-model routing UI;
  prompt-cache optimization patches.
- Multimodal evidence capture (video/audio/screen) and realtime see/hear/act
  harness; browser side-panel control for logged-in Chrome; screenshot →
  vision → coordinate click + locator tools (`vision.js` locate exists;
  browser screenshot/click-at tools remain open).

**Ecosystem, plugins & generation**
- Official plugin manifest shape + domain plugin packs; Codex skills catalog
  import; community plugin ecosystem/extension registry (see P2).
- Runtime defense guard injection for generated JS/TS/Electron apps;
  deterministic design-direction picker; agent asset package manager
  (partially covered by skill/plugin packaging); multi-harness config/path/MCP
  discovery library.
- Mobile device harness (device logs/network interception/UI automation via MCP).
- Binary function similarity for RE (near-duplicate function detection across
  builds; feeds `re_index`/Ghidra workflow).

**Experimental upstream MCP extensions**
- Filesystem Resources, Variants, tool-annotations interest group, access
  management IaC, remote example servers — track upstream before scheduling.

**Dropped as speculative or low-value**
- Broad sweep concepts without a concrete user need (tmux fleet orchestration,
  dark-factory autonomous pipeline, 91-pattern catalog, sandbox benchmark
  catalog, production-pattern docs) are removed rather than kept as open work.

## Non-goals
- Cloud-hosted backends as a requirement (local-first always).
- Telemetry or phone-home.
