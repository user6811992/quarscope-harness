# QuarScope Harness

A local-first agent harness for reverse engineering and coding. It runs an
OpenAI-compatible model on your own machine, gives it file/tool access behind
explicit approvals, and keeps every artifact on disk. No telemetry, no accounts,
no cloud dependency.

Windows is the primary target; the core runs on any OS with Node.js.

- Node.js 22.13+
- MIT license
- Status: v1.1.0-beta.33

> **Public beta:** this harness runs model-generated commands. Keep approvals on
> and use a sandbox or VM for untrusted projects. Report vulnerabilities per
> [SECURITY.md](./SECURITY.md).

![QuarScope Harness chat with a local model](docs/screenshots/chat.jpg)

---

## What it is

QuarScope is the runtime around a local LLM: a streaming agent loop with tool
calls, a capability-filtered tool registry, approvals for destructive actions,
undoable writes, session memory, and a web UI built for long analysis sessions.

It is designed around three constraints:

1. **Local by default.** The reference backend is `llama-server`; the model,
   prompts, files and evidence stay on the machine.
2. **The model is not trusted with the filesystem.** Writes and commands are
   gated by approvals; approved writes are snapshotted and can be undone.
3. **Long runs must stay honest.** Plans persist across compaction, evidence is
   cited, and context is compacted instead of silently truncated.

## Features

### Agent runtime

- Streaming tool calls over any OpenAI-compatible `/v1` endpoint.
- Per-session history, compaction with a retrievable archive, and session search.
- Approval prompts for `write_file`, `delete_file`, `run_command` and `run_python`.
  Deny is the default; Stop dismisses pending prompts.
- `run_command` installs are hard-blocked unless exact-pinned and pass the package
  guard; destructive commands require approval or an explicit allowlist
  (`QUARSCOPE_ALLOW_DESTRUCTIVE`). The MCP server defaults to denying destructive
  commands; `QUARSCOPE_MCP_ALLOW_DESTRUCTIVE=true` opts in. Agent full-auto/auto
  now also denies destructive tools unless `allowDestructive` is set (or
  `QUARSCOPE_ALLOW_DESTRUCTIVE_ALL=true` for a trusted full-auto session).
  `QUARSCOPE_PACKAGE_GUARD=off` disables the install guard for trusted environments.
- PATs are stored hashed (SHA-256) and only a prefix is listed; plaintext tokens are returned once by `mint()`. Tokens in URL query strings are rejected unless `QUARSCOPE_ALLOW_URL_TOKEN=1` is explicitly set. See `docs/AUTH-HARDENING.md`.
- `npm run audit:deps` is a read-only, advisory audit for npm lockfiles, pinned pip requirements, and Cargo.lock (OSV). Ranges/unpinned pip requirements are skipped and reported; Poetry/uv locks and pyproject direct dependencies are supported. Default is advisory (exit 0); `--enforce` or `--fail-on any` exits 1 on any finding including unknown severity, while `--fail-on high` keeps the severity threshold. `QUARSCOPE_AUDIT_ENFORCE=1` adds an opt-in pre-execution gate for `run_command`/`run_python` (default threshold `high`, configurable with `QUARSCOPE_AUDIT_FAIL_ON`; audit failures block, projects without a supported lockfile skip). See `docs/DEPENDENCY-AUDIT.md`.
- Container sandbox for `run_command`/`run_python` (Docker/Podman): the project is writable,
  host paths outside it are not mounted, the container root is read-only, and
  networking is off by default. The default profile is sandboxed; use
  `QUARSCOPE_SANDBOX=container`/`auto` explicitly or `/agent coder`. The default
  image is `mcr.microsoft.com/devcontainers/universal:2@sha256:dca6a985ffbbc74007a13b6f56ac0fbbc5febae081350b66e865a5549338134b` (git, Node, npm,
    Python 3, make/gcc, Go, Java); `QUARSCOPE_SANDBOX_IMAGE` overrides it.
  `QUARSCOPE_SANDBOX=off` opts back to host execution, `restricted` is an
    explicit non-security fallback, and `QUARSCOPE_SANDBOX=wsl` explicitly opts
    into a WSL2 Linux backend (compatibility only; not a container security
    boundary). See `docs/SANDBOX.md`.
- Undo: every approved write or delete is snapshotted first. The newest 100
  snapshots live in `data/rollback/`; restoring consumes one.
- Session plan: the `todo_write` tool stores a checklist per session, shown as
  `PLAN 1/3` in the UI and used to stay on track after compaction.
- Two chat panes. The second pane keeps its own session and can be minimized;
  with one llama slot the second run queues, with `np: 2` it runs in parallel.
- `skill` tool plus automatic skill loading for multi-step playbooks; bundled
  default skills plus 20 curated, MIT/CC BY 4.0 attributed skills in
  `src/skill_pack_v2.js` (see `THIRD_PARTY_NOTICES.md` and
  `docs/SKILL-AUDIT-2026-12-18.md`), linted with `npm run skill:lint`.
- Skill/MCP security scanner (`src/skill_scan.js`): 26 rules across execution,
  exfiltration, credential, prompt-injection and supply-chain categories, with
  baseline suppression and SARIF output.
- MCP presets (`GET /api/mcp/presets`) for filesystem, git, fetch, memory,
  sequential-thinking, time, docling, browser, firecrawl/github (online opt-in),
  sqlite and Ghidra; `POST /api/mcp/install` installs registry entries only with
  `confirmed: true`, runs the security scan, pins the config hash and writes
  `mcp.json`.
- Local MCP host controls: per-server usage ledger and budget caps
  (`GET /api/mcp/usage`, `POST /api/mcp/budget`), Online/Local badges and usage
  in Settings, allow/ask/deny per-server/tool policy (`src/mcp_policy.js`), and
  tool-schema pinning with reconnect drift diffs/security review
  (`GET /api/mcp` `host` state, `POST /api/mcp/pin`, `MCP_HOST_REVIEW_REQUIRED`).
  Opt-in remote presets cover all nine GA Google Workspace MCP endpoints
  (`workspace_*`, `QUARSCOPE_WORKSPACE_ACCESS_TOKEN`, no bundled tokens) with
  offline schema fixtures and tests. See [`docs/MCP-GATEWAYS.md`](docs/MCP-GATEWAYS.md)
  for BYO OAuth, Workspace MCP/`gwscli`, and export-first provider-neutral recipes.
- `quarscope-re-mcp` local product MCP server (`bin/quarscope-re-mcp.js`, stdio
  + loopback HTTP, `analyst` vs `case-admin` profiles, case/evidence resources
  and playbook prompts; no hosted gateway or token relay).
- Optional REA integration targets user-installed `rea-agents@7.2.0` through
  the `rea` MCP preset (`rea mcp`) and `docs/REA.md` — includes 7.2.0
  compatibility/breaking-change notes; REA and its providers are not bundled.
- Trajectory audit (`scripts/trajectory-audit.js`) flags unsafe shell use,
  secret exposure (redacted), exfiltration, read-only violations, approval
  bypasses and MCP-specific online/egress/quota/injection events in JSON/JSONL
  tool logs; Harbor-style golden RE evals run with `npm run eval:harbor`.
- Cited Markdown memory (`src/cited_memory.js`) requires citations on ingest,
  supports search/audit, and uses no embeddings or network.
- Design system and accessibility rules live in `DESIGN.md`.

### Local inference

- Reference backend: `llama-server` (llama.cpp), auto-detected on
  `http://127.0.0.1:8080`.
- Also detects vLLM, SGLang, LM Studio, LocalAI, KoboldCpp, Jan, text-generation-webui
  and Strata; all through the same OpenAI-compatible API.
- Hardware profiles tune context, tool budget and MoE offload; per-machine
  overrides live in `data/local.json`.
- Hardware capability probe (Vulkan/CUDA/Metal) and a dry-run auto-tune card in
  Settings; it recommends backend/context/tool settings without changing them.
- Optional CPU-MoE offload (`nCpuMoe`), expert cache, MTP draft and tuning knobs
  are passed straight to `llama-server`.

### Reverse engineering

- REA tools over MCP (open/inspect binaries, decompile, xrefs, strings, Rizin).
- Optional Ghidra and Craft integrations (`GHIDRA_MCP_URL`, `CRAFT_BIN`).
- Deterministic collector (`scripts/collect.js`): hashes, sections, imports,
  entry decompile, Rizin fallback, evidence digest.
- Investigation jobs (`scripts/investigate.ps1`): BRIEF / FINDINGS / NEXT loop
  that survives restarts and writes evidence.
- Evidence export after each run (`data/evidence/`).
- Offline static triage core from QuarScope RE (`bin/quarscope-re.js`):
  deterministic PE/ELF/Mach-O report + hash-stamped JSON evidence bundle, no
  network, no child processes, no sample execution.
  ```bash
  node bin/quarscope-re.js triage suspicious.exe
  node bin/quarscope-re.js verify data/re-evidence/<name>.json --report data/re-evidence/<name>.md
  ```
  See `docs/quarscope-re/README.md` (quickstart, samples, API, licensing), `docs/quarscope-re/sample-report.md`, and `schemas/quarscope.re-triage-1.schema.json`.
- QuarScope RE case workspace (`/re.html` on the web UI; `src/re_cases.js`): create a case, add samples by drop/upload or local path (copied and hashed under the case folder), run the offline triage pass, build a verdict-first cited report with gaps and a static-triage playbook, export Markdown/JSON, verify report and evidence integrity, and ask the local model in a read-only analyst chat. MCP tools: `re_case_*`.
- QuarScope RE product identity: v0.1.0-beta.1 (`src/re_product.js`), data dir `%LOCALAPPDATA%\QuarScopeRE`, default RE port 3010. Build the rebranded Windows installer with `packaging\build-re.ps1` (`dist\QuarScope-RE-<version>-Setup.exe`); `/re.html` is also reachable from the harness web UI port.

- QuarScope RE licensing/docs: original QuarScope code is MIT; no third-party RE tools, skills, or model weights are bundled (see `THIRD_PARTY_NOTICES.md` and `docs/quarscope-re/README.md`). Case exports strip absolute host paths, path-based add is limited to `QUARSCOPE_PROJECT_ROOT` / `QUARSCOPE_PROJECT_ROOT_ALLOWLIST` roots, uploads stream to temp files, and model trust/canary policy is enforced at launch.

### Staged delivery pipeline

For changes where a single agent could talk itself into a bad decision, run the
staged pipeline:

```
intake -> planner -> porter -> reviewer -> validator
```

Each stage is a fresh context with its own permissions: intake/planner/reviewer
read but cannot write; the porter implements; the validator may run commands but
not edit. The reviewer must have read a file, the validator must have run a
command, and any missing `VERDICT:` line fails closed. A failed review or
validation loops back to the porter with the findings, up to `--cycles`.

```powershell
npm run pipeline -- --task "Add a --json flag to scripts/report.js" --root . --yes
npm run pipeline -- --task "..." --dry-run   # show the five prompts, call no model
```

Artifacts land in `data/pipelines/<id>/` (brief, plan, porter/reviewer/validator
per cycle, summary). Without `--yes`, each destructive tool asks in the terminal.

The same run is available in the web UI: dock → **Pipeline**. Start a task, watch
the stage timeline, answer tool approvals, stop the run, and open the artifacts.
Chat is paused while a pipeline runs (one model slot); sessions created by stages
(`pl_*`) are hidden from the session list.

Each stage can use a configured endpoint and model (intake, planner, porter,
reviewer, validator). Endpoints live in data/endpoints.json with write-only
keys; manage them under **Pipeline -> Stage models -> Endpoints**. A remote
endpoint is refused unless **Allow cloud stages** is checked. Cloud stages get
the brief, plans, reports, and diff, but **no file tools**: they review the diff
instead of reading the project. Only endpoint ids and model names are stored in
pipeline state. Endpoint URLs/models are included in backups as sanitized
metadata; keys are not. To back up keys, set `QUARSCOPE_ENDPOINTS_PASSPHRASE`
and run `npm run endpoints:export`, which writes an AES-256-GCM encrypted file
that is included in backups; restore with `npm run endpoints:import`. A missing
passphrase prompts with hidden input in a terminal; otherwise set the env var.

In a git project, isolation is on by default (the `worktree` checkbox): stages run
in `data/worktrees/<id>` on branch `pipeline/<id>`, so the main working tree is
never touched. Each cycle saves `diff-<n>.patch`; on PASS the changes are
committed to the branch but **not merged**. A passing run has an explicit
**Merge branch** action; it refuses a dirty tree and aborts on conflict. **Clean
up** removes worktrees with no uncommitted changes and keeps dirty ones; **Clean
branches** deletes merged `pipeline/*` branches, while unmerged or checked-out
ones are kept. Uncommitted work in the main tree is not included (the worktree
starts from HEAD). Top-level `.env`, `.env.local` and `.env.test` are copied, as
are files or directories in `worktreeCopy` under data/local.json. Files over
5 MB, symlinks and entries beyond 25 MB/500 files are skipped and reported;
override with `worktreeCopyLimits` (`maxFileMb`, `maxTotalMb`, `maxEntries`).
`node_modules` is linked. Other ignored files stay out. Non-git projects run in
place.

### Tools and capabilities

- Built-in coding tools: read/write/delete/list/search, `run_command`,
  `run_python`, web search, fetch.
- MCP client (stdio and Streamable HTTP) with per-server tool toggles in the UI.
- On-demand skills: `skills/<id>/SKILL.md`, `.agents/skills/<id>/SKILL.md`, optional
  `when:` triggers, and a composer picker. Project skills override user-level ones.
- Read-only mode, tool allow/deny lists, sandbox flags, offline mode.
- Optional `--add-dir <path>` grants for file tools outside the project root, and
  explicit `--allow-shell` shell-metacharacter mode for `run_command`; both are
  off unless passed (or `QUARSCOPE_ALLOW_SHELL=true`).
- Progressive tool discovery: everyday tools are always visible; the rest are
  ranked per message so a 16k context is not buried in schemas.

### Interfaces

- **Web UI** at `http://127.0.0.1:3000`: navrail, dock (tools, job/plan, files,
  evidence), file editor, session search, command palette, split chat, themes,
  mobile drawer, approvals, undo.
- **REPL/TUI** for machines without a browser. The TUI accepts `--model`,
  repeatable `--add-dir`, `--allow-shell`, `--no-auto-skills`, and an optional
  positional initial prompt; `/exit` quits.
- **Orchestrator lifecycle hook:** `QUARSCOPE_LIFECYCLE_HOOK` runs a command on
  each interactive turn start/end with `QUARSCOPE_HOOK_EVENT`,
  `QUARSCOPE_HOOK_REASON`, and one JSON line on stdin; QuarScope exports
  `QUARSCOPE_HARNESS=1` and sets the POSIX process title to `quarscope`.
- **REST API** for chats, sessions, files, MCP, skills, todos, rollbacks,
  investigations and evidence.

### Operations

- `scripts/launch-quarscope.ps1`: starts llama-server and the web UI, one
  instance only, and restarts when `src/` is newer than the running process.
- `src/index.js --init`: scaffolds `AGENTS.md` and `PATH_RULES.md` for a project.
- Connection profiles in Settings → Config: save/apply backend type, URL and
  model presets; API keys remain in `data/settings.json`.
- `scripts/watchdog.ps1 -Install`: hidden logon watchdog with unattended recovery.
- `scripts/backup.ps1` / `verify-backup.ps1`: repo bundle + artifacts, then a
  clone-and-test restore proof.

## Quick start (Windows)

Prerequisites:

- Node.js 22.13 or newer.
- A GGUF model that fits your hardware and a `llama-server` build. No model is
  bundled.
- Optional: Rizin, Ghidra, REA for binary analysis.

```powershell
git clone https://github.com/user6811992/quarscope-harness.git quarscope-harness
cd quarscope-harness
npm install          # no runtime dependencies; checks the Node version
```

Create `data/local.json` (gitignored) with your paths:

```json
{
  "llamaBin": "C:\\path\\to\\llama-server.exe",
  "model": "C:\\path\\to\\your-model.gguf",
  "port": 8080,
  "np": 1
}
```

`context`, `nCpuMoe`, `threads`, `draftMax` and `kvType` are optional; the
hardware profile fills defaults. Tune them only after confirming the model fits
your hardware.

Start everything:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\launch-quarscope.ps1
```

It waits for both servers and opens `http://127.0.0.1:3000`. To start the web UI
alone: `node src/index.js --web`. For the REPL: `node src/index.js`.

On first launch the wizard walks through the backend, model and auth token:

![First-run setup](docs/screenshots/welcome.jpg)

### Scaffold a project

`--init` writes `AGENTS.md` and `PATH_RULES.md` into a target project and fills
in the detected test/lint/run commands. Existing files are kept unless `--force`
is set; it does not choose a model.

```powershell
node C:\path\to\quarscope-harness\src\index.js --init --root C:\path\to\your\project
# or, from the harness directory:
npm run init -- --root C:\path\to\your\project
```

### Docker (web UI only)

The image runs the web UI, not the model. Point it at a backend the container can
reach:

```powershell
# The host llama-server must bind 0.0.0.0 (not 127.0.0.1) for this to work.
$env:QUARSCOPE_BACKEND_URL = "http://host.docker.internal:8080"
docker compose up --build
# UI: http://127.0.0.1:3000
```

The compose file maps the UI to host loopback only and sets
`QUARSCOPE_ALLOW_INSECURE_BIND=1` so the default quickstart starts without a
token. If you publish the port on a non-loopback address, set `QUARSCOPE_TOKEN`
and remove `QUARSCOPE_ALLOW_INSECURE_BIND`. See
[docs/UNIVERSAL_BACKEND.md](docs/UNIVERSAL_BACKEND.md) for backend options.

`npm run eval` scores the local model against `evals/harness.json` using
`README.md` as context. `npm run eval:tools` checks tool-call shapes.

### Linux packages

Build a self-contained AppImage and Debian package:

```bash
bash packaging/linux/build-appimage.sh
bash packaging/linux/build-deb.sh
```

Outputs land in `dist/linux/`. Both bundle Node and the UI; `llama-server` and
your model stay external. Packaged state lives in
`${XDG_DATA_HOME:-$HOME/.local/share}/quarscope-harness`; place `local.json`
there (or point `QUARSCOPE_DATA_DIR` elsewhere). The AppImage opens the browser
via `xdg-open`. The `.deb` installs `quarscope-harness-launch` for the desktop
menu; use `--appimage-extract-and-run` if FUSE is unavailable.

Build prerequisites: Node 22.13+, `squashfs-tools`, `file` and `curl`; on
Debian/Ubuntu: `sudo apt install squashfs-tools file curl`.

The AppImage and `.deb` set `QUARSCOPE_PUBLIC_DIR` to their packaged `public/`.
Both also ship AppStream metadata at `usr/share/metainfo/com.quarscope.harness.appdata.xml`
for desktop software catalogs. If you run the raw `dist/linux/quarscope-harness` binary directly, point
`QUARSCOPE_PUBLIC_DIR` at the repo's `public/` directory.

### Windows installer

The installer installs per-user under `%LOCALAPPDATA%\QuarScopeHarness` and
stores settings and sessions in `%LOCALAPPDATA%\QuarScopeHarness\data`. The
Start-menu shortcut starts the web UI and opens it in an Edge/Chrome app window.

## Models

No model is bundled. Use a GGUF that fits your hardware with a `llama-server`
build, or any OpenAI-compatible endpoint. Download the file with your browser,
`huggingface-cli`, or your usual tooling; the harness does not pull weights.
Point `data/local.json` at the file. To inspect its architecture, context and
quantization before launching:

```powershell
npm run model:info -- C:\path\to\your-model.gguf
```

The model picker can also estimate VRAM/RAM fit (`Fit`), scan the GGUF chat
template for embedded code-execution, shell or raw-URL payloads (`Preflight`),
and run a deterministic canary. Results are kept in a local trust ledger; a
clean static check cannot prove the weights are safe, so keep approvals on.

## Configuration

| File | Purpose |
|---|---|
| `data/local.json` | Machine-specific: model/bin paths, context, `nCpuMoe`, `np`, `moeCacheMib`, `proxy`. Gitignored. |
| `data/mcp.json` | MCP servers, transport, args/env, `enabled`. Gitignored. |
| `data/settings.json` | Backend type/URL, model, write-only API key. Gitignored. |
| `data/connection-profiles/` | Saved backend type/URL/model profiles. Gitignored. |
| `data/harness.db` | Sessions, memory, indexed code. Gitignored. |
| `data/rollback/` | File snapshots for undo. |
| `data/evidence/` | Exported evidence bundles. |
| `skills/<id>/SKILL.md` | Project playbooks, versioned with the project. |

Useful environment variables:

- `QUARSCOPE_PROJECT_ROOT` — workspace root the tools may touch.
- `QUARSCOPE_PORT` / `HOST` — web UI bind (default `127.0.0.1:3000`).
- `QUARSCOPE_TOKEN` — require a bearer token for `/api/*`.
- `BACKEND_TYPE`, `BACKEND_URL`, `BACKEND_API_KEY`, `QUARSCOPE_MODEL` - backend.
- `QUARSCOPE_LIFECYCLE_HOOK` - optional external turn start/end hook command
  (receives `QUARSCOPE_HOOK_EVENT` and `QUARSCOPE_HOOK_REASON`, JSON on stdin).
- `QUARSCOPE_HARNESS=1` - inherited marker on tool subprocesses; the POSIX
  process title is `quarscope` (used by orchestrators such as Firstmate).
- `QUARSCOPE_ALLOW_SHELL=true`, `QUARSCOPE_NO_AUTO_SKILLS=true` - environment
  equivalents of `--allow-shell` and `--no-auto-skills`.
- `HTTPS_PROXY` + `NODE_USE_ENV_PROXY=1` - outbound proxy (the launcher sets
  these from `proxy` in `data/local.json`; `NO_PROXY` keeps loopback direct).

## Backends and cloud models

All backends speak the OpenAI `/v1` chat-completions API. Local servers are
detected automatically. Cloud providers work by setting the backend URL, model
and API key in Settings (the key is stored in `data/settings.json`, is
write-only from the API, and can be cleared):

- OpenAI, OpenRouter, Groq, DeepSeek, Together, Fireworks, Mistral, Cohere
  (compatibility endpoint), Gemini (compatibility endpoint).
- Anthropic's native API is not implemented; use OpenRouter for Claude models.

Requests are sent only to the configured backend and MCP servers, plus tools the
model actually calls. There is no telemetry or background phone-home.

### Privacy and egress

A local model keeps prompts on the machine. If you use a cloud model, the
provider receives the prompt, your key and your IP; masking the IP is possible
but does not hide *who* is asking:

- **VPN / HTTP proxy (recommended).** Put the proxy URL in `data/local.json`
  (`"proxy": "http://127.0.0.1:8118"`) and restart. Node 26 honors
  `HTTPS_PROXY` natively; the proxy resolves DNS via `CONNECT`, so hostnames do
  not leak locally. TLS stays end-to-end.
- **Tor.** Node fetch has no SOCKS client. Run an HTTP-to-SOCKS bridge such as
  Privoxy against `127.0.0.1:9050` and point `proxy` at Privoxy. Many providers
  block Tor exits, and billing still identifies the account.
- For sensitive binaries, use the local model. Network masking is not
  confidentiality from the provider.

## Daily use

- **Approvals:** a destructive tool opens a modal with its exact arguments.
  Allow once; Stop or Deny otherwise.
- **Plan:** ask for a checklist ("plan this in a checklist: ..."), or create one
  through `todo_write`. It appears in the dock's Job tab and survives reloads.
- **Undo:** Files dock → Recent writes → Undo restores the previous bytes or
  removes a newly created file.
- **Skills:** compose → Skills → pick a playbook. Skills with `when:` load
  themselves when the message matches; the source (project/global) is shown.
- **MCP:** MCP modal → uncheck a server to hide its tools from the model on the
  next message (the process keeps running).
- **Split chat:** sidebar → Split chat. The second pane is minimizable and
  restores its own session after a reload.
- **Investigations:** Investigate in the sidebar starts the REA loop; the Job
  tab shows the latest NEXT/FINDINGS and can stop it.

## Architecture

```
src/
  index.js            HTTP server, web/REST, approvals, sessions, MCP wiring
  agent/run.js        the agent loop: tools, streaming, compaction, subagents
  backends/           OpenAI-compatible registry, detection, circuit breaker
  tools/              coding tools + registry/capability filters
  skills.js           SKILL.md catalog, on-demand loading, `when:` matching
  todos.js            session checklist
  rollback.js         write snapshots and restore
  rea.js, ghidra.js   reverse-engineering integrations
  integrations/mcp.js MCP clients (stdio + HTTP), config, evidence export
public/               Preact web UI, service worker, icons, styles
scripts/              launcher, watchdog, collector, investigations, backups
tests/                node:test suite (source assertions + functional modules)
evals/                model fact set and tool-call shape set
```

The web server serves static assets with `no-store`; the service worker is
network-first with a cache fallback, so UI updates cannot go stale.

## Testing

```powershell
npm test              # full suite
npm run lint          # repository lint
npm run check:version # version consistency
npm run eval          # model fact check (needs llama-server)
npm run eval:tools    # tool-call shape check
```

`npm test` is offline and does not call a model. The eval commands expect a
running backend; `evals/tools.json` covers default tools and
`evals/tools-rea.json` is the optional REA-MCP set.

Windows installer smokes (isolated temp install + server/API checks + uninstall):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\smoke-harness-installer.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\smoke-re-installer.ps1
```

`smoke-harness-installer.ps1` runs the real first-run optional dependency
install by default; pass `-SkipOptionalDeps` when offline. Both scripts leave
an existing port-3000 server untouched.

## Security model

- Loopback bind by default; optional bearer token for API access.
- Path allowlist for file tools (`QUARSCOPE_PROJECT_ROOT`,
  `QUARSCOPE_PROJECT_ROOT_ALLOWLIST`).
- Destructive tools are approval-gated; the sub-agent inherits the parent's
  approval handler instead of bypassing it.
- Approved writes are snapshotted; restore consumes the snapshot.
- Read-only mode, tool allow/deny lists, sandbox flags and offline mode exist
  for untrusted projects. `--add-dir` explicitly extends file tools to the named
  directories, and `--allow-shell` explicitly lets `run_command` use POSIX shell
  syntax; pass them only for trusted tasks or an orchestrator worker boundary.
- No secrets are written to logs. The cloud API key is write-only via the API.

## Contributing

Issues and pull requests are welcome. Run `npm test` before sending a change.
See [ROADMAP.md](./ROADMAP.md) for planned work and known follow-ups.
By participating, you agree to the [Code of Conduct](./CODE_OF_CONDUCT.md).
For a new tool, add it to the registry, handle it in `src/agent/run.js`, and add
a test. For a new skill, put it under `skills/<id>/SKILL.md` with frontmatter:

```markdown
---
name: Short name
description: One line shown in the picker and to the model
when: keyword, another-keyword
---
Instructions the agent should follow.
```

## Support QuarScope

QuarScope Harness and QuarScope RE are free and MIT-licensed. If you want the
packaged offline-triage workbench or a faster path to a well-tuned local model,
these support development:

- **[QuarScope RE — Founder License](https://buy.stripe.com/dRm7sK0wC0Fy13X1arenS03)** —
  $99 one-time for the first 50 (then $149): the offline static-triage workbench,
  12 months of updates, founder-priority email support.
  [Team, 3 seats](https://buy.stripe.com/28EbJ04MS4VO2815qHenS02) — $249.
- **[Local RE Agent Starter Pack](https://buy.stripe.com/dRmaEWcfk1JC6ohcT9enS04)** —
  $29: GPU/model fit notes, tested llama-server configs, install guide, starter
  skill, triage playbook and troubleshooting.
- **[Buy me a coffee](https://buymeacoffee.com/quarscope)** for a one-off tip.

Checkout is handled by Stripe. See https://quarscope.com/#pricing for pricing and
https://quarscope.com/support.html for support and FAQ. Questions: contact@quarscope.com

## Contact

Email **contact@quarscope.com** (brand aliases: `contact@quarscope.net`,
`contact@quarscope.dev`), or open a GitHub issue for bugs and feature requests.
For vulnerabilities, use private reporting in [SECURITY.md](./SECURITY.md) or
email the same address.

## License

MIT. See `LICENSE`.

See [SECURITY.md](./SECURITY.md) for vulnerability reporting and
[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for vendored components.
