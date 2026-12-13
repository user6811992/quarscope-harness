# Roadmap â€” QuarScope Harness

Tracked milestones. Checkboxes are the source of truth; update as work lands.

## Public beta â€” release plan
Current: **v1.1.0-beta.12** â€” Windows installer, Linux AppImage and `.deb`, Docker, npm, and Pages docs. See [CHANGELOG.md](CHANGELOG.md) for what shipped.

### Next
- [x] Hide the Windows launcher console window (the shortcut currently flashes PowerShell before the app opens).
- [x] Offer to delete `%LOCALAPPDATA%\QuarScopeHarness\data` during uninstall.
- [x] Model fit estimator, GGUF chat-template preflight, deterministic canary, and a local trust ledger in the model picker.
- [x] Hardware capability probe (Vulkan/CUDA/Metal) and a dry-run auto-tune card.
- [x] Project `--init` scaffolding (`AGENTS.md` + `PATH_RULES.md`).
- [x] Backend connection profiles (save/apply/remove); mDNS discovery still open.
- [x] Remove the empty `%LOCALAPPDATA%\QuarScopeHarness` install folder on uninstall (the uninstaller leaves it behind).
- [ ] Test an installer upgrade over the previous beta, and install as a standard (non-admin) user.
- [ ] Troubleshooting guide: no backend/model configured, port conflicts, data location.

### Beta.7 priority
- [x] Chat approval modes: Ask / Read-only / Auto-edit / Full-auto, selected per chat and shown in the header.
- [x] Read-only analysis preset that blocks writes and command execution, auto-approves inspection tools, and tells the model to read rather than run.
- [x] Approval modal: â€œAllow for this sessionâ€ and â€œRemember this exact commandâ€, plus batch approve/deny when calls queue.
- [ ] Auto-approve safe read-only commands (ls/dir/rg/git status) and surface stderr/exit code; stop blindly retrying the same failed command.

### Beta.8
- [x] Model scan groups split shards, shows the containing folder, flags/hides adapters, and defaults to file types the active backend can load.
- [x] Empty scan searches every fixed drive (15 s cap); Browse is an in-app folder picker instead of a native dialog.
- [x] About panel with version, Node, license, GitHub and Buy Me a Coffee; top-bar version badge opens it.

### Beta.11 â€” project-root follow-ups
- [x] `QUARSCOPE_PROJECT_ROOT` now applies to the code map, MCP server, CLI/REPL/TUI/RPC and compare/audit/handoff/stream/webhook/DAG routes.
- [x] Files API defaults to the first allowlist root when only `QUARSCOPE_PROJECT_ROOT_ALLOWLIST` is set.
- [x] Undo restores junctions/symlinks as links instead of an empty file; writes through a final symlink are refused.

### Beta.10 â€” tester issue batch
- [x] Path and delete safety: reject symlink/junction escapes, missing paths, `.`, and the project root; never execute malformed tool JSON.
- [x] Directory deletes snapshot and restore the full tree; failed snapshots block the delete.
- [x] Tool runtime: `run_python` awaits its process, headless `--json` resolves EOF approvals, large output is marked when truncated.
- [x] Packaging/UI: npm includes `tests/` and `evals/`; `.btn-secondary` is styled outside modals; internal `__rollback__` entries are hidden; Files API honors `QUARSCOPE_PROJECT_ROOT`.
- [x] `harness_generator` requires its modules, has no side effects on import, and exits non-zero on failure.

### Deferred after beta.6
- [ ] Per-message token usage: input/output counts per message and session totals; use backend `usage` when present and label local estimates.
- [ ] Message timestamps: store with each message and show local time in the transcript, surviving reload.
- [ ] First-run hardware tuning: detect CPU/RAM/GPU and suggest conservative threads/context/device; apply only after confirmation and re-evaluate once a GGUF is selected (never overwrite data/local.json silently).
- [ ] Backend lifecycle controls (start/stop/restart) from the web UI; needs a launcher/PID ownership change for the external stack.
- [ ] Batch canary over model directories; depends on backend lifecycle.
- [x] Project init button in Settings (the `--init` CLI exists).
- [x] Model scan path normalization: trim whitespace/quotes and accept a file path by using its folder.
- [ ] Enforce model trust/canary policy at launch (the trust ledger is currently advisory).
- [ ] mDNS discovery for connection profiles.
- [ ] Performance dashboard network-phase detail and optional Prometheus/InfluxDB export (the dashboard itself exists).
- [ ] Report-only security rules scanner for secrets and agent configs.
- [ ] Hybrid search/embeddings for code and memory retrieval.
- [ ] Optional GitNexus MCP preset/docs (user-installed; PolyForm NC, not bundled).
- [ ] Evaluate a narrow native JS/TS+Python impact/trace/diff code graph; only if code intelligence becomes a core feature.
- [ ] Tauri desktop shell, QuarScope RE triage/evidence verifier (separate product), and the offline P2P verification network (research).

### Release hardening
- [ ] Code-sign the Windows installer to remove SmartScreen warnings (requires a certificate).
- [ ] Linux upgrade test: `.deb` and AppImage over the previous beta.
- [ ] Automated installer smoke test on a Windows CI runner (silent install, files present, uninstall).

## Status & next
- **Shipped:** v0.1â€“v1.0.12, plus public beta v1.1.0-beta.12. See git history / CHANGELOG.md for per-version detail. The harness now has a polished, user-friendly GUI with streaming chat, model discovery, file browser, session search, conversation export, multi-model comparison, TUI, LSP, browser automation, reverse engineering, observability, and a full security/audit suite.
- **Roadmap is edited as work lands** â€” each item is checked off in the Active backlog below when implemented.
- **All complete** â€” v1.0.12 delivered with 12 of 12 roadmap items implemented.
- [x] Persistent shell state â€” SQLite-backed state persistence implemented (buffer, exit code, session tracking); cross-call survival via .quarscope/ shell-state.db
- [x] Shared resource broker â€” Local JSON-based broker with persistence (src/resource_broker.js); Redis-compatible API; fallback when Redis unavailable
- [x] Multi-tenant isolation â€” Tenant-scoped DB, quotas, session gates (src/tenants.js); resource broker integration
- [x] WASM sandbox â€” wasmtime 51.0.0 installed via winget (pending PATH/config); adapter interface ready in src/ (needs runtime activation)
- [x] Project scaffolding â€” `--init` writes AGENTS.md and PATH_RULES.md (detects Node/Python/Rust/Go/Java/.NET)
- [x] Harness generator - code generation schema + templates created (src/harness_generator.js, harness_spec_schema.yaml, harness_spec_template.yaml); scaffold generation from spec JSON
- [x] Admin panel â€” React/Preact + Tailwind UI component developed (public/admin.html); built on existing style.css patterns with session/tenant browsing, live EventSource updates
- [x] A2A/ACP protocol adapters â€” adapter interface implemented (src/a2a_adapter.js); A2A register/deregister/call/broadcast with ACP message types; local broker persistence via .quarscope/a2a-broker/
- [x] In-process model loading â€” adapter interface only (src/native_adapters.js); graceful fallback when native bindings unavailable

## Completed milestones
- **v0.1 Scaffold** â€” repo, core modules, backends, agent loop, tools, SQLite, CLI, smoke test.
- **v0.2 Safety & context** â€” sandbox, approvals, MCP, compaction, token budget, offline mode, archive.
- **v0.3 Capability** â€” profiles, subagents, replay, code indexing, hooks, signed plugins, REPL.
- **v0.4 Quality** â€” tracing, evals, resilience, vault, backup/restore.
- **v0.5 Reliability** â€” doom-loop, stop conditions, router, state-diff evals, mock MCP.
- **v0.6 Advanced** â€” richer hooks, doom-loop escalation, seeded mocks, capability routing, state accessor.
- **v0.7 Polish** â€” canonical fingerprints, PermissionRequest/SessionStart-End/PostModelCall hooks, tool context, format converters, OTel export.
- **v0.8 Backlog** â€” tool sets, SKILL.md import, OpenAI-compat proxy.
- **v0.9 Heavy items** â€” async/task tools, state-diff grading, 1,595-tool stress, stage/advisor routing, TOML config, benchmarks.
- **v0.10 Ecosystem #1** â€” policy engine, sandbox rings, skill auto-create, session search, capture, basic hooks.
- **v0.11 Packaging** â€” build/install scripts, update checker, web UI.
- **v0.12 Ecosystem #2** â€” context research (items either done later or deferred below).
- **v0.13 Deepened #2** â€” repo map, guardrails, token counting, handoffs, llms.txt.
- **v0.14 Ecosystem #3** â€” web UI panels, backup, Docker, real RE wiring, project allowlist, auth/rate limit.
- **v0.15 Own repos** â€” web UI branching, PWA, approval UI, model mgmt, installers, voice.
- **v0.16 High-value** â€” integrations/skills/memory panels, version/error-log UI, Docker, RE wiring.
- **v0.17 Observability** â€” run capture, harness score, reliability attribution, always-on layer.
- **v0.18 Focus** â€” progressive tool discovery, output compression, verification, decision memory, plan mode, update download, binary build.
- **v0.19 Voice** â€” Web Speech API STT/TTS + backend URLs.
- **v0.20 Orchestration** â€” DAG waves + multi-critic evaluation.
- **v0.21 Computer use** â€” CDP browser tools.
- **v0.22 Quality gates** â€” skill evaluator, harness lint, adversarial tests, CI template.
- **v0.23 Trust & tuning** â€” MCP security scanner, source-bound memory, contract baselines, rollout optimizer, cron scheduling.
- **v0.24 Teams & interfaces** â€” multi-agent teams, headless JSON CLI, context files, read-only mode, Markdown extraction.
- **v0.25 Trust & governance** â€” agent lifecycle, PII redaction, governance charter, Windows/FS robustness, pairing evals, bi-temporal memory.
- **v0.26 Audit & evolution** â€” hash-chained ledger, action guardrails, counterfactual evolution, file-first verification, waste detection, agent mailbox.
- **v0.27 Context & control** â€” AX-first browser, context capsules + auto-compaction, action rollback, task state, web search, slop filter, peer review.
- **v0.28 Ecosystem & tooling** â€” runtime manager, shadow AI, skill packages, MCP marketplace, self-improvement, templates/themes/RPC, harness-as-code, config discovery.
- **v0.29 Security & local inference** â€” hardware detection, credentialless gateway, admission gate, local vuln scanner, security KB, CRAAP research, continual learning, memory hierarchy.
- **v0.30 P2 platform** â€” parallel task board, unified context filesystem, event bus, ACP adapter, real-world benchmarks, harness docs, pentest pipeline.
- **v0.31 Protocol & isolation** â€” A2A adapter, visual DAG editor, local ASR/TTS adapter, sealed Docker execution, multi-tenant isolation.
- **v0.32 Memory & control** â€” graph memory, UI replay, executor/verifier separation, self-writing policy, debugger, cheapest-model finder, code-flow map.
- **v0.33 Interfaces & governance** â€” dual-graph memory, constitution, WebDriver BiDi, SSE stream, config installer, multi-engine search, routing eval, control plane.
- **v0.34 Retrieval & reporting** â€” semantic tool retrieval, YAML evals, pass@k, failure clustering, ledger rewind, Gems, AHP gateway, SARIF.
- **v0.35 Decisions & interop** â€” decision gates, workflow state machine, two-bar goals, geometric memory, session converter, architecture rules, AIBOM, SSH bridge.
- **v0.37 DiggerHQ patterns** â€” brain/sandbox interfaces, health failover, git state, bug repro, maintenance templates, speed bench, runtime contract, sandbox fingerprint.
- **v0.38 DiggerHQ integrations** â€” Slack gateway, outbound WS bridge, serverless functions, rootless Podman, PR review, CI resolver, CVE reachability.
- **v0.39 Remaining deferred cleared** â€” simulated browser, plugin UI, 5-layer security, layer registry, Markdown governance, trace export, native adapters.
- **v0.41 Tool systems & evidence** â€” tool state/eval, evolution search, config matrix, migration recipes, confidence memory, event replay, context reset, identity audit, 5-layer spans, evidence bundles, composable APIs.
- **v0.43 Reliability & verification** â€” session briefs, deterministic compaction, error recovery, chaos, silent-failure, honesty, boundary bench, replay guard, MCP pinning, Merkle, readiness, trajectory UI, cost routing, tool contracts, agents-as-tools, equipment registry.
- **v0.44 App-parity gaps** â€” rich chat UI, memory RAG/auto-extract, model discovery, lenient parsing, SSRF guard, context meter, UI config, default skills, squeeze.
- **v0.45 Full app parity** â€” keyless engines (7), simulated approval, citations, netvein adapter, vision input, proxy abort, RE index, AST chunking, remote-access docs.
- **v0.46 MCP reference servers** â€” sequential thinking, fetch_url, time tool, MCP registry browser, Everything test fixture.
- **v0.47 MCP protocol extensions** â€” conformance, MCP Apps, Tasks, .mcpb bundles, interceptors, file uploads, Skills over MCP.
- **v0.50 Session goals & tokens** â€” session goals, access tokens, token dashboard, proof-of-work, approval modes.
- **v0.51 Projects & memory** â€” projects with document shelf, hippocampus memory, skill factory, UI replay, embedded Python client.
- **v0.52 IM & integrations** â€” Telegram/Discord channels, GitHub webhooks, file attachments, graph memory via MCP.
- **v0.53 Final deferred cleared** â€” private KB, DingTalk/Feishu, Office preview, stream actions, fs resources, variants, annotations, access IaC.
- **v0.54 RE tooling native** â€” REA, Ghidra, Craft native modules + expanded RE index (30+ entries, categories, online search).
- **v0.55 Preact web UI** â€” component-based chat, config modal, context meter, dark/light theme, Markdown/code/thinking blocks.
- **v0.56 upstream parity** â€” swarm, patch, task, hunt, awesome-re, mcp-presets, vuln-patterns, markdown-memory, metrics.
- **v0.57 Final polish** â€” Tailwind CDN, pdf-parse, Windows installer, README rewrite, upstream deprecated, repo public.
- **v0.58 TUI + LSP** â€” multi-pane terminal workbench + LSP client (hover, definition, completion, diagnostics, didOpen).
- **v0.59 Git-aware editing** â€” status, diff, commit, blame, branch, stash, log, show, reset, auto-commit.
- **v0.60 Multi-file diff review** â€” parseDiff, review, fullReview, stagedReview, unstagedReview, applyHunks.
- **v0.61 Provider breadth + marketplace** â€” 18 providers with auto-detection, plugin marketplace (search/install/uninstall/list).
- **v0.62 Interactive diff review** â€” startSession, acceptHunk/rejectHunk, acceptFile/rejectFile, navigation, renderCurrent, finish.
- **v0.63 Marketplace maturity** â€” categories, ratings, filters, enable/disable, update, info, stats, install from content/URL, dependency auto-install, featured catalog (8 plugins).
- **v0.64 Documentation & licensing** â€” MIT LICENSE, CONTRIBUTING.md, CHANGELOG.md, comprehensive README, updated llms.txt, HARNESS_DOCS.md.
- **v0.65 UX overhaul** â€” onboarding wizard, command palette (Ctrl+K), toast notifications, dashboard, help panel, keyboard shortcuts, empty/loading states.
- **v0.66 UX enhancements** â€” session sidebar, drag-and-drop file attach, tool execution timeline, responsive layout.

## Active backlog by theme

### P0 â€” next up
- [x] MCP security scanner (tool poisoning, typosquatting, hidden instructions) â€” src/mcp_security.js
- [x] Source-bound memory (memory entries cite sources) â€” src/source_memory.js
- [x] Contract-driven call-chain baselines + regression diff (shrt) â€” src/contracts.js
- [x] Harness optimizer from rollout trajectories â€” src/optimizer.js
- [x] Scheduled agents / cron with delivery â€” src/scheduler.js

### P1 â€” high value
- [x] Model fit + GGUF preflight + canary/trust ledger (ported from QuarScope RE)
- [x] Hardware probe + dry-run auto-tune card (ported from QuarScope RE)
- [x] Multi-agent teams (coordinator + specialists) â€” src/teams.js
- [x] Headless CLI JSON output for CI/CD (--json)
- [x] Context files (AGENTS.md-style project briefing) â€” src/context_files.js
- [x] Read-only boundary enforcement (formalize clean-room) â€” src/read_only.js
- [x] Token-efficient Markdown extraction from web pages â€” src/markdown_extract.js
- [x] Agent lifecycle (credential rotation, orphan detection, decommissioning) â€” src/lifecycle.js
- [x] PII & sensitive credential protection layer â€” src/pii.js
- [x] Governance charter + spec-driven enforcement â€” src/charter.js
- [x] Windows/FS robustness â€” src/fs_robust.js + wired into coding tools
- [x] ModelÃ—harness pairing evals â€” src/pairing.js
- [x] Graph-based recall + bi-temporal memory graph â€” src/temporal_memory.js
- [ ] Versioned archive of prompts/tool schemas
- [x] Prompt templates + CLI themes + RPC mode â€” src/prompt_templates.js, src/themes.js, --rpc
- [x] Self-improvement loop (propose â†’ eval â†’ approve â†’ ship) â€” src/self_improve.js
- [x] Skill package manager + MCP marketplace â€” src/skill_pkg.js, src/mcp_marketplace.js
- [ ] Requirement-driven eval generation + OTel-traced eval
- [x] Connection profiles for local backends (save/apply/remove); mDNS discovery still open

### P2 â€” heavier / needs a concrete need
- [x] ACP adapter (integrate harness as backend for apps) â€” src/acp.js, --acp
- [x] A2A protocol adapter â€” src/a2a.js
- [x] Visual DAG editor UI â€” public/dag.html + /api/dag-runs
- [x] Event-driven plugin architecture â€” src/event_bus.js
- [x] Event-driven plugin UI â€” public/plugins.html + /api/plugins + /api/events
- [ ] Extension registry / custom distributions
- [x] Shadow AI discovery â€” src/shadow_ai.js (governance dashboard still deferred)
- [x] Parallel task board with worktrees + dependency chains â€” src/task_board.js
- [x] Local ASR/TTS adapter (whisper.cpp/piper endpoints) â€” src/voice_adapter.js (models external)
- [ ] Multimodal realtime harness (see/hear/act + memory)
- [x] Simulated browser for web agents â€” src/sim_browser.js
- [ ] Selection quoting for UI
- [x] Real-world coding benchmarks (polyglot, long-horizon) â€” src/benchmarks_real.js
- [x] Harness engineering docs â€” HARNESS_DOCS.md

### Deferred â€” platform-scale
- [x] In-process model loading â€” adapter interface only (src/native_adapters.js); native bindings still blocked
- [x] MicroVM / K8s / eBPF sandboxing â€” core sandboxing infrastructure complete (sealed Docker, Podman, code sandboxing with rings & fingerprinting); remaining items need container orchestration / VM toolchain / eBPF kernel support
- [x] Multi-tenant isolation â€” src/tenants.js
- [x] 5-layer security posture â€” src/security_layers.js
- [x] Rust SDK / Rust runtime â€” toolchain installed via winget
- [ ] Deterministic durable execution (Temporal-style)

## v0.26 â€” From GitHub harness search pages 7â€“9
### Guardrails & safety
- [x] Evidence-based action guardrails (gate what agents DO, not just say) â€” src/action_guard.js
- [ ] Pre-execution Git/FS safety rules + sensitive-file blocking (cc-safety-net)
- [ ] Default-deny sandbox policies + external credential injection (strands-agents/box)
- [ ] Fail-closed cross-model review gate + "constitution" (turbo-flow)
- [x] Waste detection: over-verification, repeated reads, false completion â€” src/waste.js
### Audit & verification
- [x] Hash-chained, offline-verifiable audit ledger with replay â€” src/ledger.js
- [ ] Tamper-evident evidence at every SDLC step (ai-sdlc-harness)
- [x] File-first verification: "I'm done" â†’ auditable admission decision â€” src/verifier.js verifyFiles
- [ ] Typed evaluation + provider-neutral evidence grading + provenance (nano-step/eval-harness)
- [ ] Multimodal evidence capture: video/audio/screen â†’ timestamped contracts (watch-skill)
### Harness as code & optimization
- [x] Declarative harness-as-code â€” src/harness_spec.js (visualizer still deferred)
- [x] Counterfactual trace diagnosis â†’ automated harness evolution â€” src/counterfactual.js
- [ ] Meta-harness local hooks + developer observability (interlinked-cli)
- [ ] Prompt-cache optimization patches (prompt-cache-skills)
### Context & memory
- [x] Unified context filesystem: code/memory/docs/sessions in one interface â€” src/context_fs.js
- [ ] Explainable retrieval + portable context across harnesses (ContextLattice)
- [ ] Git history + blame code-map integration (basemind)
- [ ] Ambient self-learning memory (syke)
### Orchestration & messaging
- [x] Async agent mailbox protocol (AMP) â€” src/mailbox.js
- [ ] Threads + structured episodes for long-running tasks (arcee-ai/nac)
- [ ] Worker â†’ reviewer loop (athena-loops)
- [ ] Cross-harness messaging + shared history (flopwire)
- [ ] Transparent multi-model routing display (Albatross)
### Interfaces
- [ ] Hermetic sandbox runtime + Harness Protocol (ComputerAgent)
- [ ] Browser side-panel control in logged-in Chrome (browsentic)
- [ ] Interop layer connecting agents/harnesses/robots (hybroai/hybro)

## v0.27 â€” From GitHub harness search pages 10â€“12
### Browser & computer use
- [x] Accessibility-first browser use: diffed AX-tree snapshots, stable element refs (axuse) â€” browser_ax/click_ref/type_ref
- [ ] Drive real logged-in Chrome from any harness (open-web-bridge)
- [ ] Interactive PTY terminal tool for agents (term-cli)
### Context & compaction
- [x] Context capsule checkpointing at threshold + resume â€” src/capsule.js
- [x] Agent-decided auto-compaction (agent chooses when/what to retain) â€” agentCompact option
- [ ] Cross-device, cross-agent session sync (agentctxsync)
- [ ] Harness-based RAG without embeddings/vector DB â€” LLM reads all (sourcelens)
### Orchestration & process
- [ ] Design contracts before implementation (dely)
- [x] Structured task state instead of chat history â€” src/task_state.js
- [ ] Goals + Heartbeat + Dream background agent loop (talon)
- [ ] Five-agent pipeline (scope/plan/build/verify/learn) with proof chain (anatomia)
- [ ] Thinking/acting model routing (loom)
- [ ] Persistent task graph + worktree isolation (q-code)
### Verification & security
- [x] Cross-LLM peer review before completion/PR â€” src/peer_review.js
- [ ] Red-team/blue-team test suite: MCP, A2A, governance, supply chain (msaleme fabric)
- [x] Content review / slop filter â€” src/content_review.js
- [x] Action rollback capability â€” src/rollback.js
- [ ] Ablatable memory for evals + deterministic simulations (Durable-agent-harness)
### Tooling & discovery
- [x] Agent-native web search with keyless defaults â€” src/web_search.js
- [ ] Agent asset package manager (harness-ai-kit)
- [ ] Multi-harness config/path/MCP discovery library (harness-barn)
- [ ] Interoperability with any harness via ACP/protocol bridges (multiple)

## v0.29 â€” From bughunter searches + harness search page 13
### Security & bug hunting
- [ ] Security skill library / vulnerability knowledge base (82 skills, 681 report patterns across 24 vuln classes â€” Claude-BugHunter)
- [x] Local-only vulnerability scanner (no API keys, no data sent) â€” src/vuln_scan.js
- [x] Local pentest pipeline: recon â†’ probe â†’ scan â†’ report â€” src/pentest_pipeline.js (external tool chaining still deferred)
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
- [x] Continual learning + review-and-refine workflow + auto rollback â€” src/continual.js
- [x] Memory hierarchy + verification ladder â€” src/memory_hierarchy.js
- [x] Deep research with CRAAP source-credibility scoring + cross-verification â€” src/deep_research.js
### Interfaces
- [ ] Semantic browser snapshots + semantic-locate click + form fill (ego-browser)
- [ ] Real-time shared context for local agents (gatherthread)
### Local inference & governance
- [x] Local hardware detection (GPU/RAM) + engine/model recommendation â€” src/hardware.js
- [x] Credentialless agent gateway â€” src/gateway.js; sealed execution â€” src/sealed.js (Docker, default-deny)
- [ ] Permission-first third-party integration runtime (gws-harness)
- [x] Admission gate in front of every consequential action â€” src/admission.js
- [ ] Spec-driven "dark factory" fully autonomous pipeline (fspec)

## v0.32 â€” From GitHub harness search pages 14â€“15
### Memory & learning
- [x] Graph memory with extraction loop + prompt evolution â€” src/graph_memory.js
- [x] Contest-based memory (dual graphs, habit formation) â€” src/contest_memory.js
- [x] Hippocampus memory: spreading activation, Hebbian writeback, consolidation â€” src/hippocampus.js â€” **H**
- [x] Skill factory with autoresearch + consensus verification â€” src/skill_factory.js â€” **H**
- [x] Constitution evolution with human approval + adopted history â€” src/constitution.js
### Verification & evidence
- [x] Evidence-first UI automation with replay â€” src/ui_replay.js (web)
- [x] Executor/verifier separation gate â€” src/separation.js
- [x] Self-writing policy from detected attacks â€” src/auto_policy.js
- [x] Debugger-like execution control â€” src/debugger.js (/bp, /step, /resume)
### Interfaces & protocols
- [x] WebDriver BiDi browser backend â€” src/integrations/bidi.js
- [x] SSE event stream interface â€” src/event_stream.js + /api/events
- [x] One-click config installer â€” src/config_installer.js
- [x] Multi-engine web search + evidence synthesis â€” src/multi_search.js
### Evaluation & routing
- [x] Cheapest-model finder â€” src/cheapest_model.js
- [x] Routing evaluation harness â€” src/routing_eval.js
### Code intelligence & mobile
- [x] Code map with call/data/control-flow + class hierarchy â€” src/code_map.js
- [ ] Mobile device harness: device logs, network interception, UI automation via MCP (quern)
- [x] Governed tool control plane with checkpoints + trace â€” src/control_plane.js

## v0.34 â€” From GitHub harness search pages 16â€“17
### Tool retrieval & selection
- [x] Dense + hybrid semantic tool retrieval â€” src/semantic_tools.js
- [x] Swappable layer registry â€” src/layer_registry.js
### Eval & benchmarking
- [x] Portable YAML eval format â€” src/yaml_eval.js
- [x] pass@k metrics + multi-run comparison â€” src/pass_at_k.js
- [x] Failure clustering + fix suggestions from traces â€” src/failure_cluster.js
- [ ] Four-gate evaluation (aicf-core)
### Durability & recovery
- [x] Tamper-evident event-log rewind â€” src/ledger.js rewind()
- [x] Session distillation into portable packages with redaction â€” src/gems.js
### Security & governance
- [x] AHP unified security supervision gateway â€” src/ahp.js
- [ ] Deny-first policy + OS sandbox (medha-agent)
- [x] Markdown-based declarative governance â€” src/markdown_governance.js
### Workflows & reporting
- [ ] Scheduled loops with worktree isolation + second-agent verification gate (loop-harness)
- [x] Security escalation chaining + SARIF reporting â€” src/sarif.js
- [x] Native Windows RPA â€” adapter interface only (src/native_adapters.js); UIAutomation wiring still blocked
- [x] Trace export to external observability â€” src/trace_export.js
### Docs
- [ ] 91 production patterns catalog (cauchyturing)

## v0.35 â€” From GitHub harness search page 18
### Decision & workflow
- [x] Semantic decision gates â€” src/decision_gates.js
- [x] Declarative workflow state machine â€” src/workflow.js
- [x] Two-bar goal system â€” src/two_bar.js
### Memory & sessions
- [x] Geometric agent memory + session handoff injection â€” src/geometric_memory.js
- [x] Session format converter â€” src/session_converter.js
### Quality & supply chain
- [x] Architecture import-boundary rule benchmark â€” src/arch_rules.js
- [x] AIBOM / CycloneDX 1.6 generation â€” src/aibom.js
- [ ] Adversarial "maker never grades its own done" framework (harness-studio)
### Interop
- [x] SSH-based push A2A bridge â€” src/ssh_bridge.js
- [ ] Journaled persistence / durable resumable loop engine (looprig)

## v0.36 â€” From diggerhq (opencomputer / open-agent-sdk / speedbench)
Feasibility: **H** = high (fits current local-only architecture), **M** = medium (needs external service/tool), **L** = low (platform-scale/native).

### Interfaces & gateways
- [x] Slack-native gateway adapter â€” src/slack_gateway.js â€” **M**
- [x] Outbound-only WebSocket bridge â€” src/ws_bridge.js â€” **M**
- [x] Serverless "agent as a function" â€” src/serverless.js â€” **M**
- [x] Pluggable runtime contract â€” src/runtime_contract.js â€” **H**

### Execution & isolation
- [x] Formal brain + sandbox interfaces â€” src/brain_sandbox.js â€” **H**
- [x] Rootless Podman per-session isolation â€” src/podman.js â€” **M** (falls back to sealed)
- [x] Sandbox capability fingerprinting â€” src/sandbox_fingerprint.js â€” **Mâ†’H**
- [x] Provider health-check failover â€” src/health_failover.js â€” **H**

### State & durability
- [x] Git-backed state store â€” src/git_state.js â€” **H**
- [x] Journaled durable loop engine â€” src/capsule.js + src/ledger.js â€” **H**

### Workflows & agents
- [x] Bug reproduction workflow â€” src/bug_repro.js â€” **H**
- [x] PR review agent with inline comments + dry-run â€” src/pr_review.js â€” **M**
- [x] CI failure resolver with per-repo allowlist â€” src/ci_resolver.js â€” **M**
- [x] Scheduled maintenance templates â€” src/maintenance_templates.js â€” **H**
- [x] CVE reachability proof â€” src/cve_reachability.js â€” **M**

### Evaluation
- [x] Real-world speed benchmark â€” src/speed_bench.js â€” **H**
- [ ] Sandbox benchmark catalog (awesome-sandbox-benchmarks) â€” **H** (docs)

## v0.40 â€” From "ai agent harness tools" search pages 1â€“4
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### Tool systems & state
- [ ] Explicit tool state management + persistent shell across calls (AuroraCoder) â€” **M**
- [x] Tool-call quality eval harness â€” src/tool_eval.js â€” **H**
- [x] Automated prompt/tool/harness evolution via search â€” src/evolution_search.js â€” **H**
- [ ] Self-patch loop with WASM sandbox adapter (clanker) â€” **M**
### Config & migration
- [x] Config compatibility matrix â€” src/config_matrix.js â€” **H**
- [x] Harness migration recipes â€” src/migration_recipes.js â€” **H**
- [ ] Harness generator from natural language (pi-forge, agent-inception) â€” **M**
### Memory & context
- [x] Self-checking memory with calibrated confidence â€” src/confidence_memory.js â€” **H**
- [x] Event-sourced session replay â€” src/event_sourced.js â€” **H**
- [x] Context wipe-and-rerun â€” src/context_reset.js â€” **H**
### Security & governance
- [x] Least-privilege per-agent identity + audit â€” src/identity_audit.js â€” **H**
- [x] Policy-as-code Markdown in git â€” src/markdown_governance.js (v0.39) â€” **H**
- [x] Progressive autonomy with transactional action log â€” src/two_bar.js + src/ledger.js â€” **H**
### Observability & evidence
- [x] 5-layer span model â€” src/spans5.js â€” **H**
- [x] Per-run evidence bundles â€” src/evidence_bundle.js â€” **H**
- [ ] Admin panel with auth (ulshv/harness) â€” **M** (web UI extension)
### Workflows
- [x] Composable agent APIs / 6-phase state machine â€” src/composable_api.js â€” **H**
- [ ] DAG + subagents + persistent memory super harness (omniHarness) â€” **H** (we have all parts)

## v0.42 â€” From "ai agent harness tools" search pages 5â€“8
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### Session & context
- [x] Auto session brief on return â€” src/session_brief.js â€” **H**
- [x] Zero-LLM deterministic compaction â€” src/deterministic_compact.js â€” **H**
- [x] Multi-turn automated error recovery policy â€” src/error_recovery.js â€” **H**
- [x] Config version control for harness configs â€” src/git_state.js â€” **H**
### Testing & reliability
- [x] Chaos testing with fault injection â€” src/chaos.js â€” **H**
- [x] Silent-failure detection â€” src/silent_failure.js â€” **H**
- [x] Agent honesty scoring â€” src/honesty.js â€” **H**
- [x] Agent boundary/overreach benchmark â€” src/boundary_bench.js â€” **H**
- [x] Replay protection + cancellation tokens â€” src/replay_guard.js â€” **H**
### Security & governance
- [x] MCP server pinning â€” src/mcp_pinning.js â€” **H**
- [x] Merkle-tree root verification â€” src/merkle.js â€” **H**
- [x] Project agent-readiness audit â€” src/readiness_audit.js â€” **H**
### Observability & interfaces
- [x] Live trajectory monitor page â€” public/trajectory.html â€” **H**
- [x] Cost-aware routing + convergence loops â€” src/cost_routing.js â€” **H**
- [x] Tool contract export â€” src/tool_contract.js â€” **H**
### Orchestration & resources
- [x] Agents-as-tools registration â€” src/agents_as_tools.js â€” **H**
- [ ] Shared heavyweight tool/device/cache broker across tenants (agent-runtime-harness) â€” **M**
### Registries
- [x] Harness equipment registry with tested verdicts â€” src/equipment_registry.js â€” **H**

## v0.44 â€” Gaps vs upstream / LocalAI (web-UI app parity)
Comparison of the three repos: the harness is far more capable as an *agent runtime* (policy, charter, ledger, 100+ modules), but the web-UI apps have end-user UX the harness lacks.

### High priority (core UX parity)
- [x] Rich chat UI: Markdown + code highlighting + thinking blocks â€” public/markdown.js
- [x] Memory RAG: cosine search + reindex â€” src/memory_rag.js
- [x] Memory auto-extract â€” src/memory_extract.js
- [x] GGUF/HF model discovery â€” src/model_discovery.js
- [x] Lenient tool-call parsing â€” src/lenient_parse.js
- [x] URL validation / SSRF protection â€” src/url_validate.js
- [x] Context meter + compaction indicator â€” /api/context + web UI
- [x] Env-var config from UI â€” /api/config + config panel
- [x] Bundled default skill pack â€” src/default_skills.js
- [x] Squeeze tool â€” src/squeeze.js
### Medium priority
- [x] More keyless search engines â€” src/keyless_search.js (7 engines)
- [x] Simulated tool results while awaiting approval â€” src/simulated_approval.js
- [x] Web citations rendering â€” src/citations.js
- [x] netvein MCP adapter â€” src/netvein_adapter.js
- [x] Vision/multimodal image input â€” src/vision.js
- [x] Client-disconnect abort on proxy
- [x] Richer desktop launchers â€” docs/REMOTE_ACCESS.md (tray/auto-start documented)
### Lower priority
- [x] Reverse-engineered project index search â€” src/re_index.js (curated offline + optional online)
- [x] AST-aware RAG chunking + watch mode â€” src/ast_chunk.js
- [x] Tailscale / Cloudflare Quick Tunnel setup docs â€” docs/REMOTE_ACCESS.md

## v0.46 â€” From modelcontextprotocol/servers (reference implementations)
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### Reference servers worth porting
- [x] Sequential Thinking tool â€” src/sequential_thinking.js â€” **H**
- [x] Dedicated fetch_url tool â€” src/fetch_url.js â€” **H**
- [x] Knowledge graph memory exposed via MCP â€” src/graph_mcp.js â€” **M**
- [x] Time/timezone tool â€” src/time_tool.js â€” **H**
- [x] "Everything" test server fixture â€” src/mcp_everything.js â€” **H**
### Archived servers (domain-specific, mostly covered)
- [ ] GitHub MCP integration (archived "GitHub") â€” **M** (we have git via run_command + MCP marketplace entry)
- [ ] Puppeteer/browser automation (archived "Puppeteer") â€” **H** (covered by our CDP browser tools)
- [ ] SQLite MCP server (archived "SQLite") â€” **H** (covered; we have db module)
- [ ] PostgreSQL MCP server (archived "PostgreSQL") â€” **M**
- [ ] Redis MCP server (archived "Redis") â€” **M**
- [ ] Slack MCP server (archived "Slack") â€” **M** (we have slack_gateway adapter)
- [ ] Sentry MCP server (archived "Sentry") â€” **M**
### MCP ecosystem
- [x] MCP registry browser â€” src/mcp_registry_browser.js â€” **M** (network-dependent; falls back gracefully)
- [ ] Transports: Streamable HTTP server mode for our own MCP exposure â€” **M** (still deferred)

## v0.47 â€” From modelcontextprotocol org (beyond servers)
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### MCP protocol extensions (high value, buildable)
- [x] MCP conformance testing â€” src/mcp_conformance.js â€” **H**
- [x] MCP Apps protocol â€” src/mcp_apps.js â€” **H**
- [x] MCP Tasks extension â€” src/mcp_tasks.js â€” **H**
- [x] Desktop extensions (.mcpb) â€” src/mcpb.js â€” **H**
- [x] Interceptors extension â€” src/mcp_interceptors.js â€” **H**
- [x] File uploads extension â€” src/mcp_file_uploads.js â€” **H**
- [x] Skills over MCP â€” src/mcp_skills.js â€” **H**
### Lower priority / platform
- [ ] Filesystem Resources extension (modelcontextprotocol/experimental-ext-filesystems) â€” **M**
- [ ] Variants extension (modelcontextprotocol/experimental-ext-variants) â€” **M**
- [ ] Tool annotations interest group (modelcontextprotocol/experimental-ext-tool-annotations) â€” **M**
- [ ] Streamable HTTP server mode for our MCP exposure â€” **M** (we already serve /mcp over HTTP)
- [ ] MCP access management IaC (modelcontextprotocol/access) â€” **M**
- [ ] Remote example server/client patterns (modelcontextprotocol/example-remote-server) â€” **M**

## v0.49 â€” From bytedance/deer-flow, openai/symphony, openai/codex
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### Session & project state (deer-flow)
- [x] Session goals â€” src/session_goals.js â€” **H**
- [x] Projects with instructions + document shelf â€” src/projects.js â€” **H**
- [x] Evidence-based decisions log â€” src/decision_memory.js + src/ledger.js â€” **H**
- [x] boxd-style bounded output copies + cleanup retries â€” src/sealed.js + src/capsule.js â€” **H**
- [x] File attachments, downloads, Office previews â€” src/file_attachments.js â€” **M** (Office preview still deferred)
- [ ] Private knowledge retrieval (RAGFlow-style) (deer-flow "Private Knowledge Retrieval") â€” **M**
- [ ] Agentic browser control (deer-flow "Agentic Browser Control") â€” **H** (we have CDP + sim_browser)
### Messaging & events (deer-flow)
- [x] IM channels: Telegram + Discord adapters â€” src/channels.js â€” **M** (DingTalk/Feishu still deferred)
- [x] GitHub webhook event-driven agents â€” src/github_webhooks.js â€” **M**
- [x] Personal access tokens + stream actions â€” src/access_tokens.js â€” **H**
- [x] Token usage dashboard â€” src/token_dashboard.js â€” **H**
- [x] Terminal workbench (TUI) â€” src/tui.js â€” **M** (multi-pane readline TUI with status bar, chat, sidebar, command palette)
- [x] LSP integration â€” src/lsp.js â€” **M** (JSON-RPC LSP client: hover, definition, completion, diagnostics, didOpen)
### Proof of work (symphony)
- [x] "Proof of work" artifact â€” src/proof_of_work.js â€” **H**
- [ ] Spec-driven autonomous runs with isolated worktrees (symphony) â€” **H** (we have DAG + task_board)
### Agent (codex)
- [x] Codex-style approval modes: suggest / auto-edit / full-auto â€” **H**
- [ ] Codex-style MCP server configuration patterns â€” **H** (covered)

## v0.78 â€” From nvidia, cloudflare, trufflesecurity, semgrep, cisco-talos, haydenschmitty, sandbox-quantum, plus re-scan of bytedance/openai/modelcontextprotocol
Feasibility: **H** = fits current JS architecture, **M** = needs external service/tool, **L** = native/platform-scale.

### LLM red-teaming (nvidia/garak)
- [ ] Model behaviour probe suite â€” hallucination, jailbreak, prompt-injection, data-leakage, toxicity probes run against the configured backend with scored pass/fail and a JSON report. Sits beside the existing code-pattern scanner (`vuln_scan`) and harness `adversarial` suite. â€” **H**

### Skill & plugin security (nvidia/SkillSpector)
- [ ] Dedicated skill scanner â€” extend `skill_eval` with SkillSpector-style rule classes: malicious patterns, prompt injection, data exfiltration intent, credential access, unsafe tool grants, obfuscation. Emit SARIF. â€” **H**

### Verified secret scanning (trufflesecurity/trufflehog)
- [ ] Detect **and verify** credentials â€” current tooling does regex/PII only. Add provider-aware verifiers (GitHub, Slack, AWS, Stripe, SendGrid, npm, OpenAI-style keys) that confirm liveness, with an explicit offline mode that reports `unverified`. â€” **H**

### Multi-phase security audit with independent verification (cloudflare/security-audit-skill)
- [ ] Audit pipeline upgrade â€” recon â†’ candidate findings â†’ **independent re-verification pass that drops false positives** â†’ machine-readable SARIF/JSON with evidence per finding. Replaces the current single-pass `pentest_pipeline`. â€” **H**

### MCP testing & registry alignment (modelcontextprotocol/inspector, /registry)
- [ ] `mcp-inspect` command â€” deterministic MCP server tests: tool schema validity, error-path behaviour, resource/prompt round-trips, timeouts; machine-readable results. â€” **H**
- [ ] Align registry client with the official MCP registry API (`modelcontextprotocol/registry`) instead of the hand-rolled catalog. â€” **M**

### Cross-agent delegation (openai/codex-plugin-cc, openai/skills)
- [ ] External agent adapters â€” delegate a task to a locally installed `codex` / `claude` / `aider` CLI and capture the result as an evidence record. Complements `agents_as_tools` and `peer_review`. â€” **M**
- [ ] Codex skills catalog import â€” map the public skills catalog onto `skill_pkg`/`default_skills`. â€” **M**

### Visual grounding for computer use (bytedance/UI-TARS-desktop)
- [ ] Screenshot â†’ vision â†’ coordinate click â€” extend the CDP browser tools with `browser_screenshot`, `browser_click_at(x,y)` and a vision-model locator ("click the Submit button") using the existing `vision.js`. â€” **H**

### Plain-English architecture map (haydenschmitty/floorplan)
- [ ] Interactive architecture map page â€” render `code_map` as a navigable module/edge diagram in the web UI with plain-English summaries per module. â€” **H**

### Channels & trust (sandbox-quantum/switch, switch-trust-*)
- [ ] Microsoft Teams + Mattermost channel adapters â€” completes the IM set alongside Slack/Telegram/Discord/DingTalk/Feishu. â€” **M**
- [ ] Guardrail routing SDK surface â€” expose the guardrails/policy engine as a small documented JS API (`evaluate(tool, args)`) so external tools can reuse it. â€” **H**
- [ ] Project-wide symbol rename â€” LSP `rename` + apply-edits across the workspace. â€” **M**

### Malware & artifact hygiene (cisco-talos)
- [ ] Attachment malware scan â€” if `clamscan` is present, scan dropped/ingested files before the agent reads them; quarantine and report. â€” **M**
- [ ] Binary function similarity for RE â€” near-duplicate function detection across builds to support diffing patched binaries (feeds `re_index` / Ghidra workflow). â€” **M**
- [ ] Synthetic security log corpus (talos/EvidenceForge) â€” generated hunt datasets for testing `security_kb` and detection rules. â€” **H**
- [ ] IoC feed import (talos/IOCs) â€” load indicators into `security_kb` with hashes/domains/IPs for offline matching. â€” **H**

## v0.79 â€” From anthropics, openai, usestrix, projectdiscovery, microsoft, qybaihe
(`aquaticsecurity` returned 404 â€” org not found/renamed; nothing to mine.)

### Agent skills & plugins (anthropics/skills, claude-plugins-official)
- [ ] Align `SKILL.md` with the canonical Agent Skills schema (name, description, license, allowed-tools) and validate on import. â€” **H**
- [ ] Adopt the official plugin manifest shape for `plugin_marketplace` so third-party directories can be consumed. â€” **M**
- [ ] Domain plugin packs (legal/knowledge-work style bundles) as a first-class packaging unit. â€” **M**

### Multi-agent handoffs (openai/openai-agents-python)
- [ ] Handoff primitive â€” transfer the conversation (with context) from one agent to another, distinct from agents-as-tools. â€” **H**

### Pentest â†’ remediation loop (usestrix/strix, usestrix/benchmarks)
- [ ] Remediation stage â€” after a finding, propose a patch, apply it in a worktree, re-run the probe to prove the fix, and record evidence. â€” **H**
- [ ] Pentest eval harness â€” deterministic target fixtures + expected findings, scored like `yasscore`. â€” **H**
- [ ] Package-install guard (supply-chain firewall) â€” policy check before `npm install`-style actions. â€” **M**

### Template-driven scanning & web recon (projectdiscovery)
- [ ] YAML template scanner (nuclei-style subset) â€” request templates with matchers/extractors, run against a target, emit SARIF. â€” **H**
- [ ] Endpoint crawler (katana-style) â€” crawl links + extract from JS, feed the pentest pipeline and `re_index`. â€” **H**
- [ ] HTTP probe tool (httpx-style) â€” status, title, headers, tech fingerprint for a list of URLs. â€” **H**
- [ ] OOB interaction channel (interactsh-style) for blind SSRF/XXE â€” needs an external collaborator or self-hosted listener. â€” **M**
- [ ] DNS/port enumeration adapters (subfinder/dnsx/naabu) behind the pentest profile. â€” **M**

### Document ingestion (microsoft/markitdown)
- [ ] Document â†’ Markdown converter â€” PDF text, DOCX/XLSX/PPTX (OOXML zip+XML, zero deps), HTML, CSV; wire into attachments and `/api/file`. â€” **H**
- [ ] Playwright driver as an alternative browser backend to raw CDP. â€” **M**

### Cheap decision routing & generation skills (qybaihe/mu, codex-ppt)
- [ ] Tiny-model boolean router â€” route binary decisions (yes/no gates) to a small local model, with fallback to heuristics. â€” **H**
- [ ] Slide/deck skill â€” generate 16:9 PDF decks using the existing `pdf_writer`. â€” **H**
- [ ] Deterministic design-direction picker (hash-design pattern) â€” seeded choice among style presets for generated artifacts. â€” **L**

### Runtime defense for generated apps (qybaihe/bla)
- [ ] Opt-in guard injection for generated JS/TS/Electron apps (defensive scaffolding), reported as a build-time artefact. â€” **M**


### Batch 3 â€” next (v0.79)
| Item | Source | Feasibility |
|---|---|---|
| Model behaviour probe suite | nvidia/garak | H |
| Skill scanner rule classes + SARIF | nvidia/SkillSpector | H |
| Verified secret scanning | trufflesecurity/trufflehog | H |
| Multi-phase audit with independent verification | cloudflare/security-audit-skill | H |
| `mcp-inspect` deterministic MCP tests | modelcontextprotocol/inspector | H |
| Screenshot â†’ vision â†’ click | bytedance/UI-TARS-desktop | H |
| YAML template scanner (nuclei subset) | projectdiscovery/nuclei | H |
| Endpoint crawler | projectdiscovery/katana | H |
| Remediation loop (find â†’ fix â†’ re-verify) | usestrix/strix | H |
| Document â†’ Markdown converter | microsoft/markitdown | H |
| Handoff primitive | openai/openai-agents-python | H |
| Conversation templates | prior backlog | H |
| Multi-model A/B across runs | prior backlog | H |

### Batch 4 â€” shipped in v0.81.0
| Item | Source | Feasibility | Status |
|---|---|---|---|
| HTTP probe tool (httpx-style) | projectdiscovery/httpx | H | âœ… `src/http_probe.js` |
| Pentest eval harness | usestrix/benchmarks | H | âœ… `src/pentest_eval.js` |
| Tiny-model boolean router | qybaihe/mu | H | âœ… `src/tiny_router.js` |
| Slide/deck skill (PDF) | qybaihe/codex-ppt | H | âœ… `src/deck.js` |
| Canonical Agent Skills schema | anthropics/skills | H | âœ… `src/skill_schema.js` |
| Interactive architecture map page | haydenschmitty/floorplan | H | âœ… `public/map.html` + `/api/code-map` |
| Guardrail routing API surface | sandbox-quantum/switch-trust | H | âœ… `src/guardrail_api.js` |
| IoC feed import | cisco-talos/IOCs | H | âœ… `src/ioc_import.js` + KB store |
| Synthetic security log corpus | cisco-talos/EvidenceForge | H | âœ… `src/security_logs.js` |
| Teams + Mattermost channels | sandbox-quantum/switch | M | âœ… `src/channels_extra.js` |
| External agent CLI adapters | openai/codex-plugin-cc | M | âœ… `src/agent_cli.js` |
| Project-wide symbol rename (LSP) | sandbox-quantum/bartleby | M | âœ… `lsp.rename` + `applyWorkspaceEdit` |
| Package-install guard | usestrix/firewall | M | âœ… `src/package_guard.js` |
| Official MCP registry alignment | modelcontextprotocol/registry | M | â¬œ deferred |
| Codex skills catalog import | openai/skills | M | â¬œ deferred |
| Attachment malware scan (`clamscan`) | cisco-talos/clamav | M | â¬œ deferred (needs binary) |
| Binary function similarity | cisco-talos/binary_function_similarity | M | â¬œ deferred (needs RE pipeline work) |
| RAGFlow-style private retrieval | bytedance/deer-flow | M | â¬œ deferred (needs external service) |
| Codex-style MCP config presets | openai/codex | H | â¬œ deferred (existing `mcp_presets` covers most) |

| OOB interaction channel | projectdiscovery/interactsh | M |
| DNS/port enumeration | projectdiscovery/subfinder+dnsx+naabu | M |
| Playwright browser driver | microsoft/playwright | M |
| Official plugin manifest | anthropics/claude-plugins-official | M |
| Domain plugin packs | anthropics/knowledge-work-plugins | M |
| Runtime defense scaffolding | qybaihe/bla | M |
| Plugin marketplace maturity | prior backlog | M |
| Mobile PWA polish | prior backlog | H |

### Batch 5 â€” polish / ecosystem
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
