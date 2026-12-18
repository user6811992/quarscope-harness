# QuarScope Wave 4 Roadmap — MCP gateway resilience & provider-neutral access

Draft: 2026-12-15 · Updated: 2026-12-17 (shipping in Harness v1.1.0-beta.22 + QuarScope RE v0.1.0-beta.1) ·
Authoritative planning doc for Wave 4 (linked from `ROADMAP.md`).

## 1. Why this wave

Google's November 24, 2026 Workspace announcement (Workspace MCP servers,
`gwscli`, Standard/Scaled usage tiers) makes the direction clear: from
**February 1, 2027**, AI agents calling Gmail/Calendar/Drive REST APIs directly
are capped at Standard-tier quotas, while scaled access moves through
Workspace MCP servers or `gwscli`; **April 1, 2027** brings Scaled-tier billing
(Standard remains free with published daily limits). Other providers are
likely to follow with governed, metered MCP/API gateways.

The strategic risk for QuarScope is not that local models stop working — it is
that real-world workflows (mail, calendar, files, issue trackers) become
dependent on a vendor gateway, vendor OAuth app, and vendor quota. Wave 4 keeps
QuarScope a local-first, provider-neutral **MCP host** with user-owned access,
local budgets/audit, and export-first alternatives.

Non-goals: no QuarScope-hosted credential broker or cloud proxy; no shared
OAuth client IDs baked into the product; no scraping or bypassing provider
terms; no provider-specific coupling in the core agent loop.

## 2. Wave 4 backlog

### 4.1 MCP quota/usage ledger + budget caps + online badges in Settings
- Record local per-server/per-tool counts and timestamps in a local usage ledger
  (never sent anywhere); show last-used time and estimated request volume.
- User-configurable request budgets and optional estimated-cost caps (generic
  per-1,000-request rates or manual quotas) with preflight warnings and hard-cap
  blocking.
- Settings → MCP panel: online/offline badges, requires-env/user-install notes,
  budget editor, usage table, reset/disable controls. Add read-only API route
  for usage summary.
- Basic tests: counter persistence, cap blocking, offline `QUARSCOPE_OFFLINE=1`
  behavior, UI wiring tests.

### 4.2 Workspace MCP/`gwscli` preset + BYO OAuth client guidance
- Add opt-in Workspace MCP / `gwscli` preset entries (no bundled binaries or
  credentials; online-flagged; disabled unless explicitly configured).
- Document BYO OAuth setup: dedicated Google Cloud project, separate OAuth
  client ID, least-privilege scopes, time-limited grants, local token storage /
  revocation, and what QuarScope never stores or proxies.
- Preset validation + offline/env gating tests; docs cross-linked from README,
  connector guide and landing page.

### 4.3 Provider-neutral connector docs + export-first recipes
- Add a connector/gateway guide explaining supported access patterns:
  local files/git/SQLite, user-installed MCP servers (stdio/streamable HTTP),
  `gwscli`/Workspace MCP, and non-Google equivalents.
- Export-first recipes: Gmail `mbox`/EML, Drive exports, Calendar `.ics`,
  contacts CSV → local files that QuarScope can search/analyze without live API
  access. Include a "what leaves this machine" disclosure per connector.
- No provider-specific core dependency; adapters are optional presets/docs.

### 4.4 Extend trajectory audit + policy rules to MCP server calls and outputs
- Extend `src/trajectory_audit.js` and policy/guardrail modules with MCP-aware
  detectors: online MCP egress, quota/policy-denied gateway responses,
  unapproved online calls, prompt injection embedded in MCP tool output,
  secret exposure in MCP args/results.
- Policy support per MCP server/tool (allow/deny, approval requirement, budget
  cap) and local audit entries for online calls; feed the existing approval and
  disclosure surfaces.
- Tests with synthetic MCP call/result trajectories and SARIF/JSON output.

### 4.5 Workspace MCP schema compatibility tests (when public schemas ship)
- Build fixture-based golden MCP tests for official Workspace MCP tool
  schemas/errors/timeouts/resources as they become publicly documented; run
  offline in CI.
- Keep any live smoke test user-configured and skipped by default (no CI
  credentials, no network dependency).
- Track provider policy/quota changes in one place so docs can be updated
  without core changes.

### 4.6 QuarScope local MCP host control plane + own product MCP server
Decision: QuarScope is a **local MCP host** and a **local MCP server for its own
product**, never a hosted cloud MCP gateway / OAuth broker / token relay.
- **Host side (core product):** make the local control plane explicit — policy,
  consent, approval defaults, budgets, offline gating, usage ledger, and
  “what left this machine” disclosure across MCP calls. Show/pin server tool
  definitions and surface schema diffs on server update; verify `mcp_pinning`
  and `mcp_security` on reconnect; treat server-provided descriptions,
  resources and prompts as untrusted data. Keep loopback/token/PAT scopes and
  per-server enable/health controls in Settings.
- **Product server side (`quarscope-re-mcp`):** productize QuarScope RE’s own
  MCP surface beyond the existing Harness `/mcp` endpoint:
  - Dedicated stdio entry point + loopback HTTP with the same token/CORS/host
    guards; document configs for common MCP hosts.
  - Scoped profiles: **analyst/read-only** (list/get cases, artifacts, evidence,
    reports, board, playbook, read-only analyst context) and **case-admin**
    (create/add/triage/report/verify/export; approval-gated where actions are
    consequential).
  - Expose MCP resources for cases/evidence/reports and prompts for playbooks,
    with stable versioned tool schemas and citation/`ev_XXXX` references.
  - Enforce project-root allowlists, sample size caps, no sample execution, and
    explicit `confirmed: true` for optional local analyzer adapters; no network
    dependency for offline tools.
  - Golden `mcp_inspect` + conformance tests covering `initialize`, tool
    schemas, error shapes, resources/prompts, stdio and loopback HTTP; add
    schema fixtures before release.
- Explicitly out of scope: QuarScope-hosted credential broker, shared OAuth
  client IDs, cloud token custody, or per-request paid gateway.

## 3. Carry-over from Wave 3 (tracked in `ROADMAP.md`)
- RE analyst chat: strict read-only case-tool subset behind an explicit
  approval gate (currently prompt-only).
- Remaining reliability/UX items: mid-stream retry/failover after partial
  tokens, auto-approve safe read-only commands with stderr/exit, persistent
  shell state, per-message token usage/timestamps, doc-conversion UI wiring,
  MCP Apps/Tasks decision.
- Tauri wrapper decision gate after beta feedback; signing (SignPath reapply or
  paid certificate) and remaining launch/visibility work.
- Curated skill pack expansion + MCP registry/preset UI wiring (approval, pin,
  scan, tool toggles).

## 4. Wave 4 progress (2026-12-15)

- **REA 7.2.0 sync (2026-12-17):** added user-installed `rea` MCP preset
  (`rea mcp`, `QUARSCOPE_REA_MCP_BIN` override, `requiresUserInstall`),
  `docs/REA.md` with 7.2.0 highlights/breaking-change notes and Node
  requirement, updated `docs/rea-mcp.example.json`; clarified legacy
  `src/rea.js` is a 3-tool CLI wrapper and the full surface is REA MCP.
  Nothing bundled; upstream `rea-agents@7.2.0` is MIT and user-installed.
- **4.1 — core shipped:** `src/mcp_usage.js` local usage ledger (per-server/tool/day
  counts, errors, last-used), budget normalization + enforcement in the guarded
  MCP client (`maxRequestsPerDay`/`maxRequestsTotal` stored in `mcp.json`
  `budgets`), `GET /api/mcp/usage`, `POST /api/mcp/budget`, `/api/mcp` includes
  `online`/`budget`/`usage`, Settings MCP modal shows Online/Local badges, usage
  and budget inputs. Tests: `tests/mcp_usage_policy.test.js`, API/UI assertions.
- **4.4 — core shipped:** `src/mcp_policy.js` (`allow`/`ask`/`deny`, per-server/tool,
  `onlineDefaultAction`, offline gate), enforced in guarded client (`deny`
  before request, `ask` requires approval or `MCP_APPROVAL_REQUIRED`) and in the
  agent approval loop; `trajectory_audit.js` adds MCP detectors (online
  unapproved, policy/approval bypass, secret egress, quota/policy denials,
  tool-output injection); JSON + SARIF covered by tests.
- **4.6 — shipped (2026-12-17):**
  `src/re_mcp_server.js` + `bin/quarscope-re-mcp.js` (registered bin) provide
  stdio JSON-RPC lines and loopback HTTP `POST /mcp` (optional `QUARSCOPE_TOKEN`),
  `analyst` (default read-only) and `case-admin` profiles, tools/resources/
  prompts, allowed-root + `confirmed: true` enforcement, and golden
  `mcp_inspect`/transport tests (`tests/re_mcp_server.test.js`). Host-side policy/
  budgets/audit are covered by 4.1/4.4; host control plane now also pins tool
  schemas on first connect, scans tool/resource/prompt definitions on reconnect,
  surfaces `configDrift`/`toolDrift` diffs + security findings in
  `GET /api/mcp` and the Settings MCP modal, requires host review approval
  (`MCP_HOST_REVIEW_REQUIRED`) until `POST /api/mcp/pin` re-pins
  (`src/mcp_pinning.js`, `src/mcp_security.js`, `tests/mcp_host_workspace.test.js`).
- **4.3 — shipped:** `docs/MCP-GATEWAYS.md` covers provider-neutral access,
  BYO OAuth for governed gateways, Workspace MCP/`gwscli` context, local
  budgets/policy, export-first recipes (Gmail/Drive/Calendar → local files),
  `quarscope-re-mcp`, and MCP trajectory audit.
- **4.2 — shipped (2026-12-17):** opt-in remote presets for all nine GA Google
  Workspace MCP endpoints (`workspace_*`, `/mcp/v1self` self-mode by default,
  People API `/mcp/v1`), `online` + `requiresEnv: QUARSCOPE_WORKSPACE_ACCESS_TOKEN`
  gating, `tokenEnv` runtime bearer resolution (no token values stored), preset
  validation, and BYO OAuth/`gwscli` guidance in `docs/MCP-GATEWAYS.md`.
- **4.5 — shipped (2026-12-17):** offline official-schema fixtures
  (`tests/fixtures/workspace-mcp-tools.json`, captured from unauthenticated
  official Workspace `tools/list` responses with descriptions stripped) and
  golden tests covering tool schemas/annotations, primary/self-mode counts,
  preset endpoint alignment, scanner false-positive checks, and no-network CI.
  Live Workspace smoke remains user-configured and is not run in CI.
- **Curated skill pack v3 (2026-12-18):** audited
  `sickn33/agentic-awesome-skills` at commit `33a5115a` (code MIT, original
  content CC BY 4.0) and `zhaoxuya520/reverse-skill` at commit `b972ad0e` (MIT);
  adapted nine safe/self entries into `src/skill_pack_v2.js`
  (`audit-run-evidence`, `prompt-regression-testing`, `harness-fault-injection`,
  `tool-routing-register`, `package-install-review`, `re-case-evidence-review`,
  `re-ghidra-workflow`, `re-binary-diff`, `re-protocol-recovery`), with
  attribution in `THIRD_PARTY_NOTICES.md`, audit notes in
  `docs/SKILL-AUDIT-2026-12-18.md`, and hygiene/scanner/lint tests
  (`tests/skill_pack_v3.test.js`). Bulk catalog and offensive/critical entries
  remain excluded.

## 5. Exit criteria
- Settings shows per-server usage/online badges; budgets/caps enforce locally;
  tests/lint/version clean.
- Workspace MCP/`gwscli` and provider-neutral/export-first docs are live with
  BYO OAuth guidance; presets pass validation and offline/env gates.
- MCP-aware trajectory/policy rules have unit + SARIF tests.
- `quarscope-re-mcp` (stdio + loopback HTTP) ships with scoped read-only vs
  case-admin profiles, case/evidence resources, playbook prompts, and golden
  `mcp_inspect`/conformance tests; local host control plane enforces policy,
  approvals, budgets, offline gating and disclosure for MCP calls.
- No new hosted QuarScope broker, bundled credentials, bundled RE binaries,
  shared OAuth client IDs, or provider-specific dependency in the core loop.
- Public docs/landing/CHANGELOG/ROADMAP updated with each change; release notes
  keep signing claims off until a certificate is live.
