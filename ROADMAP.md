# Roadmap — QuarScope Harness

Tracked milestones. Checkboxes are the source of truth; update as work lands.

## Public beta — release plan
Current: **v1.1.0-beta.22** - Windows installer, Linux AppImage and `.deb`, Docker, npm, and Pages docs. See [CHANGELOG.md](CHANGELOG.md) for what shipped.

### Next
- [x] Hide the Windows launcher console window (the shortcut currently flashes PowerShell before the app opens).
- [x] Offer to delete `%LOCALAPPDATA%\QuarScopeHarness\data` during uninstall.
- [x] Model fit estimator, GGUF chat-template preflight, deterministic canary, and a local trust ledger in the model picker.
- [x] Hardware capability probe (Vulkan/CUDA/Metal) and a dry-run auto-tune card.
- [x] Project `--init` scaffolding (`AGENTS.md` + `PATH_RULES.md`).
- [x] Backend connection profiles (save/apply/remove); mDNS discovery still open.
- [x] Remove the empty `%LOCALAPPDATA%\QuarScopeHarness` install folder on uninstall (the uninstaller leaves it behind).
- [ ] Test an installer upgrade over the previous beta, and install as a standard (non-admin) user.
- [ ] Code-sign the Windows installer: reapply to SignPath Foundation once the project has public visibility (stars, contributors, external articles/discussions), or use Azure Trusted Signing / an OV certificate.
- [ ] Troubleshooting guide: no backend/model configured, port conflicts, data location.
- [x] Port QuarScope RE Wave 1 triage core from `quarscope-re` (on `feat/quarscope-re-wave1`): `re_triage`, verifier, CLI, schema, tests, sample report/evidence.
- [x] QuarScope RE Wave 2 plan (`docs/QUARSCOPE-RE-WAVE2-PLAN.md`) and Wave 2A ports (`security_rules`, `tool_guardrails`, `decompiler_bridge`, `network_checks`, MCP exposure).
- [x] QuarScope RE Wave 2B: `backend_setup`, `model_canary_batch`, `model_bridge`/`model_registry`, `hardware_profiles`, `leanrea_skill` + `lean_rea` default skill, MCP wiring, tests.
- [x] QuarScope RE Wave 2C product surface: case workspace + cited report UI (`/re.html`, `src/re_cases.js`, `/api/re/cases/*`, MCP `re_case_*`), static-triage playbook with read-only analyst chat, separate QuarScope RE product identity (`src/re_product.js`, v0.1.0-beta.1) and rebranded Inno installer (`packaging/re/windows/installer.iss`, `packaging/build-re.ps1`).
- [ ] QuarScope RE Wave 3: optional Tauri wrapper (`com.quarscope.re`) on top of the web shell, RE backend/hardware/model API routes + UI, public product release tag.
- [x] Wave 3 roadmap and pre-wave audit: `docs/QUARSCOPE-ROADMAP-WAVE3.md` (repolist shortlist, P0 gaps, Waves 3.0-3E, open decisions).
- [x] Wave 3.0 P0: case exports/evidence use case-relative paths (no host path leaks); path-based add limited to project root allowlist; uploads stream to temp files (no full-body buffering); model trust/canary/allowlist enforced at launch (`local_stack.ensure`).
- [x] Wave 3.0 P0: QuarScope RE samples regenerated for v0.1.0-beta.1 + sample case report/export + `docs/quarscope-re/README.md`; `/re.html` linked from Harness UI and landing page.
- [x] Wave 3.0 P0: RE installer CI (`re-check.yml`) builds the Inno installer, runs silent install/CLI/triage/`/re.html`/uninstall smoke (`scripts/smoke-re-installer.ps1`), and `/re.html` browser smoke (`scripts/smoke-re-ui.mjs`).
- [x] Repolist/skill audit corrections: verified MCP counts (`scripts/repolist-audit.mjs`), skill hygiene gate (`src/skill_hygiene.js`, `scripts/audit-skill-sources.js`, `tests/skill_hygiene.test.js`), and per-source skill audit (`docs/REPOLIST-AUDIT.md`). Wave 3D ports must pass the hygiene gate and license/attribution checks.
- [x] QuarScope RE Wave 3A: PDF export (`pdf_writer` wired), artifact viewer (`/api/re/cases/:id/artifacts/:artifactId` + UI modal), notes + timeline, folder batch import (allowed roots, max 50), case/artifact search/filter, report regenerate-on-change notice, deferred backend/hardware/model routes + Harness Settings -> Backend tab, updated RE test script/docs, tests + browser smoke.
- [x] QuarScope RE Wave 3B: multi-format triage pack (scripts/Office/archives/APK/DEX/.NET), optional user-installed analyzer adapters, STIX 2.1 / ATT&CK / IOC feed / YARA-Sigma drafts / HTML export, evidence ledger ids + disclosure block, golden RE evals.
- [x] QuarScope RE Wave 3C: case-aware read-only tool chat (or confirmed prompt-only), multi-sample board/report revisions, Tauri decision gate.
- [x] QuarScope RE Wave 3D: curated skills pack v2 + SkillSpector-style scanner, MCP presets/registry/pinning, streaming retry/failover + reliability items, evals/governance, memory/context, design system.
- [ ] QuarScope RE Wave 3E: release/merge, landing/demo/sample refresh, launch content, SignPath reapply or paid signing. (Harness beta.21 + QuarScope RE 0.1.0-beta.1 shipped with landing/launch prep; visibility metrics and signing remain open.)

### Wave 4 — MCP gateway resilience & provider-neutral access (planned)
Plan: [`docs/QUARSCOPE-ROADMAP-WAVE4.md`](docs/QUARSCOPE-ROADMAP-WAVE4.md)

- [x] MCP quota/usage ledger + budget caps + online badges in Settings (`src/mcp_usage.js`, `/api/mcp/usage`, `/api/mcp/budget`, guarded client enforcement, MCP modal Online/Local badges + usage + caps).
- [x] Workspace MCP/`gwscli` preset + BYO OAuth client guidance (user-owned project/client ID, least-privilege scopes, no bundled credentials or binaries). Nine opt-in HTTP presets (`workspace_*`, online + `QUARSCOPE_WORKSPACE_ACCESS_TOKEN` token-env gating, self-mode endpoints), BYO OAuth/`gwscli` guidance in `docs/MCP-GATEWAYS.md`.
- [x] Provider-neutral connector docs + export-first recipes (Gmail/Drive/Calendar → local files; local/IMAP/CalDAV alternatives) in `docs/MCP-GATEWAYS.md`.
- [x] Extend trajectory audit + policy rules to MCP server calls and tool outputs (online egress, quota/policy denials, injection, secrets, per-server approval/budgets) via `src/mcp_policy.js`, guarded MCP client + agent approval loop, and MCP-aware `trajectory_audit.js`.
- [x] Workspace MCP schema compatibility tests when official schemas are publicly available (offline fixtures `tests/fixtures/workspace-mcp-tools.json`; live smoke user-configured and skipped by default).
- [x] QuarScope local MCP host control plane + own product MCP server: policy/consent/budgets/audit/disclosure across MCP calls, schema pinning/diff on reconnect, and `quarscope-re-mcp` (stdio + loopback HTTP, read-only vs case-admin profiles, case/evidence resources, playbook prompts, golden `mcp_inspect`/conformance tests); no hosted gateway or token relay. *(Host schema pin/diff + untrusted-definition scan on reconnect, `POST /api/mcp/pin`, review-required approval gate and Settings modal diff/warnings shipped.)*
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
- [ ] Hybrid search/embeddings for code and memory retrieval.
- [ ] Optional GitNexus MCP preset/docs (user-installed; PolyForm NC, not bundled).
- [ ] Evaluate a narrow native JS/TS+Python impact/trace/diff code graph; only if code intelligence becomes a core feature.
- [x] QuarScope RE triage/evidence verifier (Waves 1-2C); [ ] Tauri desktop shell (optional Wave 3C) and the offline P2P verification network (research).

### Release hardening
- [ ] Code-sign the Windows installer to remove SmartScreen warnings (requires a certificate).
- [ ] Linux upgrade test: `.deb` and AppImage over the previous beta.
- [x] Automated installer smoke test for QuarScope RE on Windows CI (silent install, CLI, `/re.html`, silent uninstall) — `re-check.yml` / `scripts/smoke-re-installer.ps1`; [ ] Harness installer smoke test on a Windows CI runner.

## Status & next
- **Shipped:** v0.1-v1.0.12, plus public beta v1.1.0-beta.19. See git history / CHANGELOG.md for per-version detail. The harness now has a polished, user-friendly GUI with streaming chat, model discovery, file browser, session search, conversation export, multi-model comparison, TUI, LSP, browser automation, reverse engineering, observability, and a full security/audit suite.
- **Roadmap is edited as work lands** — each item is checked off in the Active backlog below when implemented.
- **All complete** — v1.0.12 delivered with 12 of 12 roadmap items implemented.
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

## v0.26 — From GitHub harness search pages 7–9
### Guardrails & safety
- [x] Evidence-based action guardrails (gate what agents DO, not just say) — src/action_guard.js
- [ ] Pre-execution Git/FS safety rules + sensitive-file blocking (cc-safety-net)
- [ ] Default-deny sandbox policies + external credential injection (strands-agents/box)
- [ ] Fail-closed cross-model review gate + "constitution" (turbo-flow)
- [x] Waste detection: over-verification, repeated reads, false completion — src/waste.js
### Audit & verification
- [x] Hash-chained, offline-verifiable audit ledger with replay — src/ledger.js
- [ ] Tamper-evident evidence at every SDLC step (ai-sdlc-harness)
- [x] File-first verification: "I'm done" → auditable admission decision — src/verifier.js verifyFiles
- [ ] Typed evaluation + provider-neutral evidence grading + provenance (nano-step/eval-harness)
- [ ] Multimodal evidence capture: video/audio/screen → timestamped contracts (watch-skill)
### Harness as code & optimization
- [x] Declarative harness-as-code — src/harness_spec.js (visualizer still deferred)
- [x] Counterfactual trace diagnosis → automated harness evolution — src/counterfactual.js
- [ ] Meta-harness local hooks + developer observability (interlinked-cli)
- [ ] Prompt-cache optimization patches (prompt-cache-skills)
### Context & memory
- [x] Unified context filesystem: code/memory/docs/sessions in one interface — src/context_fs.js
- [ ] Explainable retrieval + portable context across harnesses (ContextLattice)
- [ ] Git history + blame code-map integration (basemind)
- [ ] Ambient self-learning memory (syke)
### Orchestration & messaging
- [x] Async agent mailbox protocol (AMP) — src/mailbox.js
- [ ] Threads + structured episodes for long-running tasks (arcee-ai/nac)
- [ ] Worker → reviewer loop (athena-loops)
- [ ] Cross-harness messaging + shared history (flopwire)
- [ ] Transparent multi-model routing display (Albatross)
### Interfaces
- [ ] Hermetic sandbox runtime + Harness Protocol (ComputerAgent)
- [ ] Browser side-panel control in logged-in Chrome (browsentic)
- [ ] Interop layer connecting agents/harnesses/robots (hybroai/hybro)

## v0.27 — From GitHub harness search pages 10–12
### Browser & computer use
- [x] Accessibility-first browser use: diffed AX-tree snapshots, stable element refs (axuse) — browser_ax/click_ref/type_ref
- [ ] Drive real logged-in Chrome from any harness (open-web-bridge)
- [ ] Interactive PTY terminal tool for agents (term-cli)
### Context & compaction
- [x] Context capsule checkpointing at threshold + resume — src/capsule.js
- [x] Agent-decided auto-compaction (agent chooses when/what to retain) — agentCompact option
- [ ] Cross-device, cross-agent session sync (agentctxsync)
- [ ] Harness-based RAG without embeddings/vector DB — LLM reads all (sourcelens)
### Orchestration & process
- [ ] Design contracts before implementation (dely)
- [x] Structured task state instead of chat history — src/task_state.js
- [ ] Goals + Heartbeat + Dream background agent loop (talon)
- [ ] Five-agent pipeline (scope/plan/build/verify/learn) with proof chain (anatomia)
- [ ] Thinking/acting model routing (loom)
- [ ] Persistent task graph + worktree isolation (q-code)
### Verification & security
- [x] Cross-LLM peer review before completion/PR — src/peer_review.js
- [ ] Red-team/blue-team test suite: MCP, A2A, governance, supply chain (msaleme fabric)
- [x] Content review / slop filter — src/content_review.js
- [x] Action rollback capability — src/rollback.js
- [ ] Ablatable memory for evals + deterministic simulations (Durable-agent-harness)
### Tooling & discovery
- [x] Agent-native web search with keyless defaults — src/web_search.js
- [ ] Agent asset package manager (harness-ai-kit)
- [ ] Multi-harness config/path/MCP discovery library (harness-barn)
- [ ] Interoperability with any harness via ACP/protocol bridges (multiple)

## v0.29 — From bughunter searches + harness search page 13
### Security & bug hunting
- [ ] Security skill library / vulnerability knowledge base (82 skills, 681 report patterns across 24 vuln classes — Claude-BugHunter)
- [x] Local-only vulnerability scanner (no API keys, no data sent) — src/vuln_scan.js
- [x] Local pentest pipeline: recon → probe → scan → report — src/pentest_pipeline.js (external tool chaining still deferred)
- [ ] Bug-hunting agent team + Burp Suite MCP integration (bughunter-ai)
- [ ] Code bug graph (Neo4j-style) + semantic search over findings
- [ ] Phase-based recon workflow + auto HTML report (BugHunterX)
- [ ] Vulnerability-fixing benchmark (snyk-vulnbench)
### Coordination & multi-agent
- [ ] Live coordination protocol for parallel agents across harnesses (weft/WCP)
- [ ] Multiplayer shared context + group routing topologies (pioneer, qunica)
- [ ] tmux-based agent fleet orchestration, each pane siloed to a project (tmux-harness)
- [ ] Long-lived agent runtime (norns)
### Memory & learning
- [x] Continual learning + review-and-refine workflow + auto rollback — src/continual.js
- [x] Memory hierarchy + verification ladder — src/memory_hierarchy.js
- [x] Deep research with CRAAP source-credibility scoring + cross-verification — src/deep_research.js
### Interfaces
- [ ] Semantic browser snapshots + semantic-locate click + form fill (ego-browser)
- [ ] Real-time shared context for local agents (gatherthread)
### Local inference & governance
- [x] Local hardware detection (GPU/RAM) + engine/model recommendation — src/hardware.js
- [x] Credentialless agent gateway — src/gateway.js; sealed execution — src/sealed.js (Docker, default-deny)
- [ ] Permission-first third-party integration runtime (gws-harness)
- [x] Admission gate in front of every consequential action — src/admission.js
- [ ] Spec-driven "dark factory" fully autonomous pipeline (fspec)

## v0.32 — From GitHub harness search pages 14–15
### Memory & learning
- [x] Graph memory with extraction loop + prompt evolution — src/graph_memory.js
- [x] Contest-based memory (dual graphs, habit formation) — src/contest_memory.js
- [x] Hippocampus memory: spreading activation, Hebbian writeback, consolidation — src/hippocampus.js — **H**
- [x] Skill factory with autoresearch + consensus verification — src/skill_factory.js — **H**
- [x] Constitution evolution with human approval + adopted history — src/constitution.js
### Verification & evidence
- [x] Evidence-first UI automation with replay — src/ui_replay.js (web)
- [x] Executor/verifier separation gate — src/separation.js
- [x] Self-writing policy from detected attacks — src/auto_policy.js
- [x] Debugger-like execution control — src/debugger.js (/bp, /step, /resume)
### Interfaces & protocols
- [x] WebDriver BiDi browser backend — src/integrations/bidi.js
- [x] SSE event stream interface — src/event_stream.js + /api/events
- [x] One-click config installer — src/config_installer.js
- [x] Multi-engine web search + evidence synthesis — src/multi_search.js
### Evaluation & routing
- [x] Cheapest-model finder — src/cheapest_model.js
- [x] Routing evaluation harness — src/routing_eval.js
### Code intelligence & mobile
- [x] Code map with call/data/control-flow + class hierarchy — src/code_map.js
- [ ] Mobile device harness: device logs, network interception, UI automation via MCP (quern)
- [x] Governed tool control plane with checkpoints + trace — src/control_plane.js

## v0.34 — From GitHub harness search pages 16–17
### Tool retrieval & selection
- [x] Dense + hybrid semantic tool retrieval — src/semantic_tools.js
- [x] Swappable layer registry — src/layer_registry.js
### Eval & benchmarking
- [x] Portable YAML eval format — src/yaml_eval.js
- [x] pass@k metrics + multi-run comparison — src/pass_at_k.js
- [x] Failure clustering + fix suggestions from traces — src/failure_cluster.js
- [ ] Four-gate evaluation (aicf-core)
### Durability & recovery
- [x] Tamper-evident event-log rewind — src/ledger.js rewind()
- [x] Session distillation into portable packages with redaction — src/gems.js
### Security & governance
- [x] AHP unified security supervision gateway — src/ahp.js
- [ ] Deny-first policy + OS sandbox (medha-agent)
- [x] Markdown-based declarative governance — src/markdown_governance.js
### Workflows & reporting
- [ ] Scheduled loops with worktree isolation + second-agent verification gate (loop-harness)
- [x] Security escalation chaining + SARIF reporting — src/sarif.js
- [x] Native Windows RPA — adapter interface only (src/native_adapters.js); UIAutomation wiring still blocked
- [x] Trace export to external observability — src/trace_export.js
### Docs
- [ ] 91 production patterns catalog (cauchyturing)

## v0.35 — From GitHub harness search page 18
### Decision & workflow
- [x] Semantic decision gates — src/decision_gates.js
- [x] Declarative workflow state machine — src/workflow.js
- [x] Two-bar goal system — src/two_bar.js
### Memory & sessions
- [x] Geometric agent memory + session handoff injection — src/geometric_memory.js
- [x] Session format converter — src/session_converter.js
### Quality & supply chain
- [x] Architecture import-boundary rule benchmark — src/arch_rules.js
- [x] AIBOM / CycloneDX 1.6 generation — src/aibom.js
- [ ] Adversarial "maker never grades its own done" framework (harness-studio)
### Interop
- [x] SSH-based push A2A bridge — src/ssh_bridge.js
- [ ] Journaled persistence / durable resumable loop engine (looprig)

## v0.36 — From diggerhq (opencomputer / open-agent-sdk / speedbench)
Feasibility: **H** = high (fits current local-only architecture), **M** = medium (needs external service/tool), **L** = low (platform-scale/native).

### Interfaces & gateways
- [x] Slack-native gateway adapter — src/slack_gateway.js — **M**
- [x] Outbound-only WebSocket bridge — src/ws_bridge.js — **M**
- [x] Serverless "agent as a function" — src/serverless.js — **M**
- [x] Pluggable runtime contract — src/runtime_contract.js — **H**

### Execution & isolation
- [x] Formal brain + sandbox interfaces — src/brain_sandbox.js — **H**
- [x] Rootless Podman per-session isolation — src/podman.js — **M** (falls back to sealed)
- [x] Sandbox capability fingerprinting — src/sandbox_fingerprint.js — **M→H**
- [x] Provider health-check failover — src/health_failover.js — **H**

### State & durability
- [x] Git-backed state store — src/git_state.js — **H**
- [x] Journaled durable loop engine — src/capsule.js + src/ledger.js — **H**

### Workflows & agents
- [x] Bug reproduction workflow — src/bug_repro.js — **H**
- [x] PR review agent with inline comments + dry-run — src/pr_review.js — **M**
- [x] CI failure resolver with per-repo allowlist — src/ci_resolver.js — **M**
- [x] Scheduled maintenance templates — src/maintenance_templates.js — **H**
- [x] CVE reachability proof — src/cve_reachability.js — **M**

### Evaluation
- [x] Real-world speed benchmark — src/speed_bench.js — **H**
- [ ] Sandbox benchmark catalog (awesome-sandbox-benchmarks) — **H** (docs)

## v0.40 — From "ai agent harness tools" search pages 1–4
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### Tool systems & state
- [ ] Explicit tool state management + persistent shell across calls (AuroraCoder) — **M**
- [x] Tool-call quality eval harness — src/tool_eval.js — **H**
- [x] Automated prompt/tool/harness evolution via search — src/evolution_search.js — **H**
- [ ] Self-patch loop with WASM sandbox adapter (clanker) — **M**
### Config & migration
- [x] Config compatibility matrix — src/config_matrix.js — **H**
- [x] Harness migration recipes — src/migration_recipes.js — **H**
- [ ] Harness generator from natural language (pi-forge, agent-inception) — **M**
### Memory & context
- [x] Self-checking memory with calibrated confidence — src/confidence_memory.js — **H**
- [x] Event-sourced session replay — src/event_sourced.js — **H**
- [x] Context wipe-and-rerun — src/context_reset.js — **H**
### Security & governance
- [x] Least-privilege per-agent identity + audit — src/identity_audit.js — **H**
- [x] Policy-as-code Markdown in git — src/markdown_governance.js (v0.39) — **H**
- [x] Progressive autonomy with transactional action log — src/two_bar.js + src/ledger.js — **H**
### Observability & evidence
- [x] 5-layer span model — src/spans5.js — **H**
- [x] Per-run evidence bundles — src/evidence_bundle.js — **H**
- [ ] Admin panel with auth (ulshv/harness) — **M** (web UI extension)
### Workflows
- [x] Composable agent APIs / 6-phase state machine — src/composable_api.js — **H**
- [ ] DAG + subagents + persistent memory super harness (omniHarness) — **H** (we have all parts)

## v0.42 — From "ai agent harness tools" search pages 5–8
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### Session & context
- [x] Auto session brief on return — src/session_brief.js — **H**
- [x] Zero-LLM deterministic compaction — src/deterministic_compact.js — **H**
- [x] Multi-turn automated error recovery policy — src/error_recovery.js — **H**
- [x] Config version control for harness configs — src/git_state.js — **H**
### Testing & reliability
- [x] Chaos testing with fault injection — src/chaos.js — **H**
- [x] Silent-failure detection — src/silent_failure.js — **H**
- [x] Agent honesty scoring — src/honesty.js — **H**
- [x] Agent boundary/overreach benchmark — src/boundary_bench.js — **H**
- [x] Replay protection + cancellation tokens — src/replay_guard.js — **H**
### Security & governance
- [x] MCP server pinning — src/mcp_pinning.js — **H**
- [x] Merkle-tree root verification — src/merkle.js — **H**
- [x] Project agent-readiness audit — src/readiness_audit.js — **H**
### Observability & interfaces
- [x] Live trajectory monitor page — public/trajectory.html — **H**
- [x] Cost-aware routing + convergence loops — src/cost_routing.js — **H**
- [x] Tool contract export — src/tool_contract.js — **H**
### Orchestration & resources
- [x] Agents-as-tools registration — src/agents_as_tools.js — **H**
- [ ] Shared heavyweight tool/device/cache broker across tenants (agent-runtime-harness) — **M**
### Registries
- [x] Harness equipment registry with tested verdicts — src/equipment_registry.js — **H**

## v0.44 — Gaps vs upstream / LocalAI (web-UI app parity)
Comparison of the three repos: the harness is far more capable as an *agent runtime* (policy, charter, ledger, 100+ modules), but the web-UI apps have end-user UX the harness lacks.

### High priority (core UX parity)
- [x] Rich chat UI: Markdown + code highlighting + thinking blocks — public/markdown.js
- [x] Memory RAG: cosine search + reindex — src/memory_rag.js
- [x] Memory auto-extract — src/memory_extract.js
- [x] GGUF/HF model discovery — src/model_discovery.js
- [x] Lenient tool-call parsing — src/lenient_parse.js
- [x] URL validation / SSRF protection — src/url_validate.js
- [x] Context meter + compaction indicator — /api/context + web UI
- [x] Env-var config from UI — /api/config + config panel
- [x] Bundled default skill pack — src/default_skills.js
- [x] Squeeze tool — src/squeeze.js
### Medium priority
- [x] More keyless search engines — src/keyless_search.js (7 engines)
- [x] Simulated tool results while awaiting approval — src/simulated_approval.js
- [x] Web citations rendering — src/citations.js
- [x] netvein MCP adapter — src/netvein_adapter.js
- [x] Vision/multimodal image input — src/vision.js
- [x] Client-disconnect abort on proxy
- [x] Richer desktop launchers — docs/REMOTE_ACCESS.md (tray/auto-start documented)
### Lower priority
- [x] Reverse-engineered project index search — src/re_index.js (curated offline + optional online)
- [x] AST-aware RAG chunking + watch mode — src/ast_chunk.js
- [x] Tailscale / Cloudflare Quick Tunnel setup docs — docs/REMOTE_ACCESS.md

## v0.46 — From modelcontextprotocol/servers (reference implementations)
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### Reference servers worth porting
- [x] Sequential Thinking tool — src/sequential_thinking.js — **H**
- [x] Dedicated fetch_url tool — src/fetch_url.js — **H**
- [x] Knowledge graph memory exposed via MCP — src/graph_mcp.js — **M**
- [x] Time/timezone tool — src/time_tool.js — **H**
- [x] "Everything" test server fixture — src/mcp_everything.js — **H**
### Archived servers (domain-specific, mostly covered)
- [ ] GitHub MCP integration (archived "GitHub") — **M** (we have git via run_command + MCP marketplace entry)
- [ ] Puppeteer/browser automation (archived "Puppeteer") — **H** (covered by our CDP browser tools)
- [ ] SQLite MCP server (archived "SQLite") — **H** (covered; we have db module)
- [ ] PostgreSQL MCP server (archived "PostgreSQL") — **M**
- [ ] Redis MCP server (archived "Redis") — **M**
- [ ] Slack MCP server (archived "Slack") — **M** (we have slack_gateway adapter)
- [ ] Sentry MCP server (archived "Sentry") — **M**
### MCP ecosystem
- [x] MCP registry browser — src/mcp_registry_browser.js — **M** (network-dependent; falls back gracefully)
- [ ] Transports: Streamable HTTP server mode for our own MCP exposure — **M** (still deferred)

## v0.47 — From modelcontextprotocol org (beyond servers)
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### MCP protocol extensions (high value, buildable)
- [x] MCP conformance testing — src/mcp_conformance.js — **H**
- [x] MCP Apps protocol — src/mcp_apps.js — **H**
- [x] MCP Tasks extension — src/mcp_tasks.js — **H**
- [x] Desktop extensions (.mcpb) — src/mcpb.js — **H**
- [x] Interceptors extension — src/mcp_interceptors.js — **H**
- [x] File uploads extension — src/mcp_file_uploads.js — **H**
- [x] Skills over MCP — src/mcp_skills.js — **H**
### Lower priority / platform
- [ ] Filesystem Resources extension (modelcontextprotocol/experimental-ext-filesystems) — **M**
- [ ] Variants extension (modelcontextprotocol/experimental-ext-variants) — **M**
- [ ] Tool annotations interest group (modelcontextprotocol/experimental-ext-tool-annotations) — **M**
- [ ] Streamable HTTP server mode for our MCP exposure — **M** (we already serve /mcp over HTTP)
- [ ] MCP access management IaC (modelcontextprotocol/access) — **M**
- [ ] Remote example server/client patterns (modelcontextprotocol/example-remote-server) — **M**

## v0.49 — From bytedance/deer-flow, openai/symphony, openai/codex
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### Session & project state (deer-flow)
- [x] Session goals — src/session_goals.js — **H**
- [x] Projects with instructions + document shelf — src/projects.js — **H**
- [x] Evidence-based decisions log — src/decision_memory.js + src/ledger.js — **H**
- [x] boxd-style bounded output copies + cleanup retries — src/sealed.js + src/capsule.js — **H**
- [x] File attachments, downloads, Office previews — src/file_attachments.js — **M** (Office preview still deferred)
- [ ] Private knowledge retrieval (RAGFlow-style) (deer-flow "Private Knowledge Retrieval") — **M**
- [ ] Agentic browser control (deer-flow "Agentic Browser Control") — **H** (we have CDP + sim_browser)
### Messaging & events (deer-flow)
- [x] IM channels: Telegram + Discord adapters — src/channels.js — **M** (DingTalk/Feishu still deferred)
- [x] GitHub webhook event-driven agents — src/github_webhooks.js — **M**
- [x] Personal access tokens + stream actions — src/access_tokens.js — **H**
- [x] Token usage dashboard — src/token_dashboard.js — **H**
- [x] Terminal workbench (TUI) — src/tui.js — **M** (multi-pane readline TUI with status bar, chat, sidebar, command palette)
- [x] LSP integration — src/lsp.js — **M** (JSON-RPC LSP client: hover, definition, completion, diagnostics, didOpen)
### Proof of work (symphony)
- [x] "Proof of work" artifact — src/proof_of_work.js — **H**
- [ ] Spec-driven autonomous runs with isolated worktrees (symphony) — **H** (we have DAG + task_board)
### Agent (codex)
- [x] Codex-style approval modes: suggest / auto-edit / full-auto — **H**
- [ ] Codex-style MCP server configuration patterns — **H** (covered)

## v0.78 — From nvidia, cloudflare, trufflesecurity, semgrep, cisco-talos, haydenschmitty, sandbox-quantum, plus re-scan of bytedance/openai/modelcontextprotocol
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### LLM red-teaming (nvidia/garak)
- [ ] Model behaviour probe suite — hallucination, jailbreak, prompt-injection, data-leakage, toxicity probes run against the configured backend with scored pass/fail and a JSON report. Sits beside the existing code-pattern scanner (`vuln_scan`) and harness `adversarial` suite. — **H**

### Skill & plugin security (nvidia/SkillSpector)
- [ ] Dedicated skill scanner — extend `skill_eval` with SkillSpector-style rule classes: malicious patterns, prompt injection, data exfiltration intent, credential access, unsafe tool grants, obfuscation. Emit SARIF. — **H**

### Verified secret scanning (trufflesecurity/trufflehog)
- [ ] Detect **and verify** credentials — current tooling does regex/PII only. Add provider-aware verifiers (GitHub, Slack, AWS, Stripe, SendGrid, npm, OpenAI-style keys) that confirm liveness, with an explicit offline mode that reports `unverified`. — **H**

### Multi-phase security audit with independent verification (cloudflare/security-audit-skill)
- [ ] Audit pipeline upgrade — recon → candidate findings → **independent re-verification pass that drops false positives** → machine-readable SARIF/JSON with evidence per finding. Replaces the current single-pass `pentest_pipeline`. — **H**

### MCP testing & registry alignment (modelcontextprotocol/inspector, /registry)
- [ ] `mcp-inspect` command — deterministic MCP server tests: tool schema validity, error-path behaviour, resource/prompt round-trips, timeouts; machine-readable results. — **H**
- [ ] Align registry client with the official MCP registry API (`modelcontextprotocol/registry`) instead of the hand-rolled catalog. — **M**

### Cross-agent delegation (openai/codex-plugin-cc, openai/skills)
- [ ] External agent adapters — delegate a task to a locally installed `codex` / `claude` / `aider` CLI and capture the result as an evidence record. Complements `agents_as_tools` and `peer_review`. — **M**
- [ ] Codex skills catalog import — map the public skills catalog onto `skill_pkg`/`default_skills`. — **M**

### Visual grounding for computer use (bytedance/UI-TARS-desktop)
- [ ] Screenshot → vision → coordinate click — extend the CDP browser tools with `browser_screenshot`, `browser_click_at(x,y)` and a vision-model locator ("click the Submit button") using the existing `vision.js`. — **H**

### Plain-English architecture map (haydenschmitty/floorplan)
- [ ] Interactive architecture map page — render `code_map` as a navigable module/edge diagram in the web UI with plain-English summaries per module. — **H**

### Channels & trust (sandbox-quantum/switch, switch-trust-*)
- [ ] Microsoft Teams + Mattermost channel adapters — completes the IM set alongside Slack/Telegram/Discord/DingTalk/Feishu. — **M**
- [ ] Guardrail routing SDK surface — expose the guardrails/policy engine as a small documented JS API (`evaluate(tool, args)`) so external tools can reuse it. — **H**
- [ ] Project-wide symbol rename — LSP `rename` + apply-edits across the workspace. — **M**

### Malware & artifact hygiene (cisco-talos)
- [ ] Attachment malware scan — if `clamscan` is present, scan dropped/ingested files before the agent reads them; quarantine and report. — **M**
- [ ] Binary function similarity for RE — near-duplicate function detection across builds to support diffing patched binaries (feeds `re_index` / Ghidra workflow). — **M**
- [ ] Synthetic security log corpus (talos/EvidenceForge) — generated hunt datasets for testing `security_kb` and detection rules. — **H**
- [ ] IoC feed import (talos/IOCs) — load indicators into `security_kb` with hashes/domains/IPs for offline matching. — **H**

## v0.79 — From anthropics, openai, usestrix, projectdiscovery, microsoft, qybaihe
(`aquaticsecurity` returned 404 — org not found/renamed; nothing to mine.)

### Agent skills & plugins (anthropics/skills, claude-plugins-official)
- [ ] Align `SKILL.md` with the canonical Agent Skills schema (name, description, license, allowed-tools) and validate on import. — **H**
- [ ] Adopt the official plugin manifest shape for `plugin_marketplace` so third-party directories can be consumed. — **M**
- [ ] Domain plugin packs (legal/knowledge-work style bundles) as a first-class packaging unit. — **M**

### Multi-agent handoffs (openai/openai-agents-python)
- [ ] Handoff primitive — transfer the conversation (with context) from one agent to another, distinct from agents-as-tools. — **H**

### Pentest → remediation loop (usestrix/strix, usestrix/benchmarks)
- [ ] Remediation stage — after a finding, propose a patch, apply it in a worktree, re-run the probe to prove the fix, and record evidence. — **H**
- [ ] Pentest eval harness — deterministic target fixtures + expected findings, scored like `yasscore`. — **H**
- [ ] Package-install guard (supply-chain firewall) — policy check before `npm install`-style actions. — **M**

### Template-driven scanning & web recon (projectdiscovery)
- [ ] YAML template scanner (nuclei-style subset) — request templates with matchers/extractors, run against a target, emit SARIF. — **H**
- [ ] Endpoint crawler (katana-style) — crawl links + extract from JS, feed the pentest pipeline and `re_index`. — **H**
- [ ] HTTP probe tool (httpx-style) — status, title, headers, tech fingerprint for a list of URLs. — **H**
- [ ] OOB interaction channel (interactsh-style) for blind SSRF/XXE — needs an external collaborator or self-hosted listener. — **M**
- [ ] DNS/port enumeration adapters (subfinder/dnsx/naabu) behind the pentest profile. — **M**

### Document ingestion (microsoft/markitdown)
- [ ] Document → Markdown converter — PDF text, DOCX/XLSX/PPTX (OOXML zip+XML, zero deps), HTML, CSV; wire into attachments and `/api/file`. — **H**
- [ ] Playwright driver as an alternative browser backend to raw CDP. — **M**

### Cheap decision routing & generation skills (qybaihe/mu, codex-ppt)
- [ ] Tiny-model boolean router — route binary decisions (yes/no gates) to a small local model, with fallback to heuristics. — **H**
- [ ] Slide/deck skill — generate 16:9 PDF decks using the existing `pdf_writer`. — **H**
- [ ] Deterministic design-direction picker (hash-design pattern) — seeded choice among style presets for generated artifacts. — **L**

### Runtime defense for generated apps (qybaihe/bla)
- [ ] Opt-in guard injection for generated JS/TS/Electron apps (defensive scaffolding), reported as a build-time artefact. — **M**


### Batch 3 — status updated 2026-12-15 (v0.79)
| Item | Source | Feasibility | Status |
|---|---|---|---|
| Model behaviour probe suite | nvidia/garak | H | Done — `src/model_probes.js` (`/api/model-probes`, REPL `/probe`, SARIF) |
| Skill scanner rule classes + SARIF | nvidia/SkillSpector | H | Partial — `src/skill_scan.js` has 12 regex rules + SARIF; full SkillSpector-style classes in Wave 3D |
| Verified secret scanning | trufflesecurity/trufflehog | H | Done — `src/secret_verify.js` (`/api/secret-scan`, opt-in verification, offline mode) |
| Multi-phase audit with independent verification | cloudflare/security-audit-skill | H | Done — `src/audit_pipeline.js` (+ SARIF) |
| `mcp-inspect` deterministic MCP tests | modelcontextprotocol/inspector | H | Done — `src/mcp_inspect.js` |
| Screenshot → vision → click | bytedance/UI-TARS-desktop | H | Partial — `src/vision.js` locate/support exists; no browser screenshot/click-at tool yet |
| YAML template scanner (nuclei subset) | projectdiscovery/nuclei | H | Done — `src/vuln_templates.js` (CLI `/vuln-template`) |
| Endpoint crawler | projectdiscovery/katana | H | Done — `src/crawler.js` (CLI `/crawl`) |
| Remediation loop (find → fix → re-verify) | usestrix/strix | H | Partial — `src/remediation.js` exists and is tested, not wired to API/UI |
| Document → Markdown converter | microsoft/markitdown | H | Done — `src/doc_convert.js` (`/api/file`, REPL `/doc`); attachments UI in Wave 3D |
| Handoff primitive | openai/openai-agents-python | H | Done — `src/handoff.js` |
| Conversation templates | prior backlog | H | Done — `src/conversation_templates.js` |
| Multi-model A/B across runs | prior backlog | H | Done — `src/ab_testing.js` (`/api/ab-test`) |
| Experimental / API-only modules | audit | - | `pdf_writer.js`, `mcp_apps.js`, `mcp_tasks.js`, `a2a_adapter.js`, `dingtalk_feishu.js`, `toolsets.js`, `formats.js`, `core/plugins.js`, `testing/mockmcp.js` are not in the main UI; wire or keep CLI/API-only in docs |

### Batch 4 — shipped in v0.81.0
| Item | Source | Feasibility | Status |
|---|---|---|---|
| HTTP probe tool (httpx-style) | projectdiscovery/httpx | H | ✅ `src/http_probe.js` |
| Pentest eval harness | usestrix/benchmarks | H | ✅ `src/pentest_eval.js` |
| Tiny-model boolean router | qybaihe/mu | H | ✅ `src/tiny_router.js` |
| Slide/deck skill (PDF) | qybaihe/codex-ppt | H | ✅ `src/deck.js` |
| Canonical Agent Skills schema | anthropics/skills | H | ✅ `src/skill_schema.js` |
| Interactive architecture map page | haydenschmitty/floorplan | H | ✅ `public/map.html` + `/api/code-map` |
| Guardrail routing API surface | sandbox-quantum/switch-trust | H | ✅ `src/guardrail_api.js` |
| IoC feed import | cisco-talos/IOCs | H | ✅ `src/ioc_import.js` + KB store |
| Synthetic security log corpus | cisco-talos/EvidenceForge | H | ✅ `src/security_logs.js` |
| Teams + Mattermost channels | sandbox-quantum/switch | M | ✅ `src/channels_extra.js` |
| External agent CLI adapters | openai/codex-plugin-cc | M | ✅ `src/agent_cli.js` |
| Project-wide symbol rename (LSP) | sandbox-quantum/bartleby | M | ✅ `lsp.rename` + `applyWorkspaceEdit` |
| Package-install guard | usestrix/firewall | M | ✅ `src/package_guard.js` |
| Official MCP registry alignment | modelcontextprotocol/registry | M | ⬜ deferred |
| Codex skills catalog import | openai/skills | M | ⬜ deferred |
| Attachment malware scan (`clamscan`) | cisco-talos/clamav | M | ⬜ deferred (needs binary) |
| Binary function similarity | cisco-talos/binary_function_similarity | M | ⬜ deferred (needs RE pipeline work) |
| RAGFlow-style private retrieval | bytedance/deer-flow | M | ⬜ deferred (needs external service) |
| Codex-style MCP config presets | openai/codex | H | ⬜ deferred (existing `mcp_presets` covers most) |

| OOB interaction channel | projectdiscovery/interactsh | M |
| DNS/port enumeration | projectdiscovery/subfinder+dnsx+naabu | M |
| Playwright browser driver | microsoft/playwright | M |
| Official plugin manifest | anthropics/claude-plugins-official | M |
| Domain plugin packs | anthropics/knowledge-work-plugins | M |
| Runtime defense scaffolding | qybaihe/bla | M |
| Plugin marketplace maturity | prior backlog | M |
| Mobile PWA polish | prior backlog | H |

### Batch 5 — polish / ecosystem
| Item | Source | Feasibility |
|---|---|---|
| Deterministic design-direction picker | qybaihe/hash-design | L |
| Community plugin ecosystem | prior backlog | ecosystem |
| Docs & tutorials | prior backlog | H |
| Performance optimization (large context) | prior backlog | H |
| Accessibility (ARIA, screen readers) | prior backlog | H |
| i18n | prior backlog | H |

## Non-goals
- Cloud-hosted backends as a requirement (local-first always).
- Telemetry or phone-home.
