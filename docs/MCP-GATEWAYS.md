# MCP gateways, provider access, and export-first workflows

QuarScope is a **local MCP host** and a **local MCP server for its own product**
(`quarscope-re-mcp`). It is not a hosted cloud gateway, OAuth broker, or token
relay. This guide covers provider-neutral access, BYO OAuth setup for governed
gateways such as Google Workspace MCP, local budgets/policy, and export-first
recipes so workflows do not depend on one vendor's gateway.

## What changed with Google Workspace (context)

Google made Workspace MCP servers and `gwscli` generally available on
November 24, 2026 alongside Standard/Scaled usage tiers and admin controls:

- From **February 1, 2027**, AI agents/access tools using Workspace data are
  expected to go through Workspace MCP servers or `gwscli`; direct
  Gmail/Calendar/Drive REST calls by external agents are capped at Standard
  tier quotas regardless of the project's tier.
- **Standard tier** remains free with published limits (5,000 requests/day per
  Cloud project per product on GA MCP servers, plus per-minute limits).
- **Scaled tier** billing starts **April 1, 2027**; Gmail/Calendar/Drive MCP
  calls on Scaled are billed from the first request, with per-request tiers
  (roughly $0.10-$0.50 per 1,000 requests depending on operation).
- Internal-use exceptions exist for eligible projects. Check Google's current
  official developer documentation before designing around exact dates/limits.

The takeaway for QuarScope: keep the agent loop, policy, approvals, budgets and
audit local and provider-neutral; let users connect official MCP/CLI surfaces
with their own credentials when they choose.

## How QuarScope stays provider-neutral

- **Local host, not broker.** QuarScope runs on your machine, stores usage and
  policy locally, and never offers a QuarScope-hosted identity/token gateway.
- **Offline by default.** `QUARSCOPE_OFFLINE=1` blocks online presets and HTTP
  MCP servers; online presets require explicit opt-in.
- **BYO OAuth clients.** For hosted gateways, register your own dedicated
  OAuth client ID in your own project, use least-privilege scopes and
  time-limited grants, and revoke tokens locally. No shared QuarScope client ID
  or client secret is bundled.
- **Pluggable transports.** Stdio and Streamable HTTP MCP servers, official
  `gwscli`/Workspace MCP, local filesystem/git/SQLite, and community servers
  are all optional adapters; none are required by the core loop.
- **No scraping or ToS bypass.** Use supported APIs, CLIs, MCP servers, or user
  data exports.

## Local usage ledger, budgets, and policy

- `src/mcp_usage.js` records per-server/per-tool call counts, errors, and daily
  buckets in `DATA_DIR/mcp-usage.json` (local only; never uploaded).
- Budget caps are stored per server in `mcp.json` (`budgets` map):
  `maxRequestsPerDay` and `maxRequestsTotal`. The guarded MCP client enforces
  caps before sending a request and records successes/failures after.
- API: `GET /api/mcp` includes `online`, `budget`, and `usage` per connected
  server; `GET /api/mcp/usage` returns the ledger and budgets;
  `POST /api/mcp/budget` sets/clears caps.
- Settings UI: the **MCP Servers** modal shows **Online/Local** badges, call
  counts/today/errors/last-used, and Daily/Total cap inputs with **Save budget**.
- `src/mcp_policy.js` evaluates per-server/per-tool policy from
  `DATA_DIR/mcp-policy.json` (or `QUARSCOPE_MCP_POLICY_FILE`):

```json
{
  "schema": "quarscope.mcp-policy/1",
  "defaultAction": "allow",
  "onlineDefaultAction": "ask",
  "servers": {
    "gmail-work": {
      "action": "ask",
      "tools": { "send_email": { "action": "deny", "reason": "review before send" } }
    }
  }
}
```

Actions: `allow`, `ask`, `deny`. Online servers hit by `onlineDefaultAction`
use that action unless a server/tool rule overrides it; `offline` denies online
servers while offline mode is active. `deny` blocks before the request in the
guarded client with `MCP_POLICY_DENIED`; `ask` requires approval in the agent
loop (direct client calls without approval fail with
`MCP_APPROVAL_REQUIRED`). Policy blocks are recorded locally and flagged by
trajectory audit.

## Host schema pinning, reconnect review, and untrusted definitions

- On first connect, the local host records a pin for the server launch config
  and a canonical snapshot/hash of its tool definitions (`name`, `description`,
  `inputSchema`, `annotations`) in local SQLite tables (`mcp_pins`,
  `mcp_tool_pins`). Nothing is uploaded.
- On every reconnect (startup, `/api/mcp/restart`, or transport recovery), the
  host re-verifies the config pin, hashes the current tool definitions, and
  scans tool/resource/prompt descriptions with `mcp_security` (including
  credential parameter names in MCP `inputSchema`). Official Google
  documentation/OAuth-scope links are treated as informational rather than
  embedded-URL egress.
- `GET /api/mcp` includes a per-server `host` state: `pinned`, `firstSeen`,
  `configDrift`, `toolDrift`, `diff` (`added`/`removed`/`changed` names and
  changed fields), `security` (`safe` + findings), `untrusted: true`, and
  `needsReview`.
- When definitions change or security flags something, the Settings **MCP
  Servers** modal shows **Review required**, the schema diff/findings, and a
  **Re-pin after review** button (`POST /api/mcp/pin`). Until re-pinned, direct
  client calls fail with `MCP_HOST_REVIEW_REQUIRED` and agent-loop calls go
  through the approval flow; approved one-off calls remain possible. Server
  descriptions, resources, and prompts are always treated as untrusted data.
- `mcp_registry.installVerified` still pins registry specs before first launch;
  manual `mcp.json` entries are trusted-on-first-use and pinned at that point.

## BYO OAuth guidance (Workspace or any hosted MCP gateway)

1. Create/choose your own Cloud project for the integration; do not reuse a
   shared third-party project.
2. Create an OAuth client dedicated to QuarScope on this machine; keep the
   client secret out of source control (environment variable or local vault).
3. Request the narrowest scopes needed (for example read-only Mail/Calendar or
   a single Drive folder); avoid broad `*.readonly` grants when a narrower
   scope exists.
4. Prefer time-limited approvals and short-lived tokens. Revoke the client or
   tokens in the provider console when no longer needed.
5. Configure the user-installed MCP server or `gwscli` command locally, put it
   behind a budget cap and policy (`ask`/`deny` for sends/deletes), and start
   with the `analyst`-style read-only set of tools.
6. Never paste tokens into chat or commit them. QuarScope does not log request
   headers by default; check MCP logs under `DATA_DIR/mcp-*.log` if you opt into
   debugging.

QuarScope ships **opt-in remote presets** for the nine generally available
Google Workspace MCP servers (no binaries, credentials, OAuth client IDs, or
token values are bundled or saved). Presets use the self-mode `/mcp/v1self`
endpoint where Google provides one, so QuarScope does not depend on MCP form
elicitation; configure the primary `/mcp/v1` URL manually if your host supports
elicitation and you need actions that always require interactive approval.

| Preset ID | Workspace MCP endpoint used by preset | Primary endpoint |
|---|---|---|
| `workspace_gmail` | `https://gmailmcp.googleapis.com/mcp/v1self` | `https://gmailmcp.googleapis.com/mcp/v1` |
| `workspace_drive` | `https://drivemcp.googleapis.com/mcp/v1self` | `https://drivemcp.googleapis.com/mcp/v1` |
| `workspace_docs` | `https://docsmcp.googleapis.com/mcp/v1self` | `https://docsmcp.googleapis.com/mcp/v1` |
| `workspace_sheets` | `https://sheetsmcp.googleapis.com/mcp/v1self` | `https://sheetsmcp.googleapis.com/mcp/v1` |
| `workspace_slides` | `https://slidesmcp.googleapis.com/mcp/v1self` | `https://slidesmcp.googleapis.com/mcp/v1` |
| `workspace_calendar` | `https://calendarmcp.googleapis.com/mcp/v1self` | `https://calendarmcp.googleapis.com/mcp/v1` |
| `workspace_chat` | `https://chatmcp.googleapis.com/mcp/v1self` | `https://chatmcp.googleapis.com/mcp/v1` |
| `workspace_tasks` | `https://tasksmcp.googleapis.com/mcp/v1self` | `https://tasksmcp.googleapis.com/mcp/v1` |
| `workspace_people` | `https://people.googleapis.com/mcp/v1` | same (no self-mode endpoint) |

- Presets are marked `online` and `requiresEnv: ['QUARSCOPE_WORKSPACE_ACCESS_TOKEN']`;
  `buildPresets` refuses them when `QUARSCOPE_OFFLINE=1` or the token env var
  is missing. The generated spec stores only `tokenEnv`, never the token value;
  `McpHttpClient` resolves the bearer header from the environment at runtime.
- Set `QUARSCOPE_WORKSPACE_ACCESS_TOKEN` to a short-lived user-delegated OAuth
  access token (or service-account token with domain-wide delegation) minted
  from your own project/client after completing the BYO OAuth steps above.
  Google's docs note that Workspace MCP `tools/list` may work unauthenticated
  while `tools/call` enforces OAuth scopes and project/MCP service enablement.
- Use the official setup guide for current endpoints, scopes, and quotas:
  <https://developers.google.com/workspace/guides/configure-mcp-servers>.
- `GET /api/mcp/presets` returns `url`, `transport: 'http'`, `online`, and
  `requiresEnv` for each preset; `POST /api/mcp/install` still requires
  `confirmed: true`, remote opt-in, and passes through the security scan/pin
  flow for custom entries.

### `gwscli` route

Google's official Workspace CLI (`gwscli`) is a CLI route to the same Workspace
MCP services, not an MCP server command. QuarScope does not bundle it; install
it user-side with `npm install -g @googleworkspace/gwscli` (or the official
installer), then authenticate interactively in your local terminal:

```bash
gwscli version
gwscli auth setup --oauth_client_file=/path/to/client_secret.json
gwscli auth login --bundle=readonly
gwscli commands gmail drive
```

`gwscli auth login` uses a localhost browser redirect and stores its own OAuth
client/token per OS user; for automation pass a short-lived token through
`GWSCLI_OAUTH_TOKEN` instead of a command-line flag. Its services, actions, and
output schemas are discovered dynamically at runtime (`gwscli <service>
<action> --help`, `--schema`), so QuarScope does not hardcode CLI command
signatures. If you install its packaged agent skills (`gwscli skills install
--dir ~/.agents/skills`), review them with the skill scanner before use. See
<https://developers.google.com/workspace/guides/workspace-cli>.

### Workspace MCP schema fixtures

`tests/fixtures/workspace-mcp-tools.json` stores an offline snapshot captured
from the official Workspace MCP `tools/list` responses (tool names, input
schemas, required fields, enums, annotations, primary/self-mode tool counts,
and endpoint URLs; schema descriptions are stripped for size). The offline
tests in `tests/mcp_host_workspace.test.js` validate all nine servers with
`mcp_inspect`, verify preset endpoints/counts, and check the security scanner.
No live Workspace calls run in CI; a user-configured live smoke test remains
optional.

## Export-first recipes

Live APIs are optional. When you want provider independence (or are offline),
bring local exports into QuarScope and cite/analyze them as local files:

| Provider data | Local export | QuarScope workflow |
|---|---|---|
| Gmail | Takeout `.mbox` / per-message `.eml` | Store under an allowed project root; search/read or convert with `src/doc_convert.js`; keep evidence copies in the case folder. |
| Google Drive | Drive folder export (`.zip`, Docs/Sheets/Slides converted to Office/PDF/CSV) | Extract into a disposable folder; use file search, doc conversion, or triage/analyzer workflows locally. |
| Google Calendar | Calendar `.ics` export | Keep locally; search/parse with scripts or an MCP tool you control; no live calendar access needed for review. |
| Contacts / other CSVs | CSV export | Local search, dedupe, and conversion; avoid uploading contact lists to cloud agents. |

For non-Google stacks, use equivalent user-controlled connections: local
files/git/SQLite, IMAP/SMTP or CalDAV/WebDAV sync tools you run yourself, or
user-installed MCP servers. The same local policy, budget, approval and audit
controls apply to every MCP server.

## `quarscope-re-mcp` (QuarScope RE's own local MCP server)

```powershell
# stdio (default, read-only analyst profile)
node bin\quarscope-re-mcp.js
# case admin profile (can create/add/triage/build/export/analyze)
node bin\quarscope-re-mcp.js --profile case-admin
# loopback HTTP (POST /mcp, 127.0.0.1:3020; set QUARSCOPE_TOKEN to require auth)
node bin\quarscope-re-mcp.js --http --profile analyst --port 3020
```

- **Profiles:** `analyst` (default) exposes read-only tools, resources and
  prompts; `case-admin` adds case mutations (add/triage/report/export/note/
  analyze). Path-based add and analyzer rules still enforce
  `QUARSCOPE_PROJECT_ROOT(_ALLOWLIST)` and `confirmed: true`.
- **Tools:** read-only `re_case_list`, `re_case_get`, `re_case_artifact`,
  `re_case_timeline`, `re_case_report`, `re_case_board`, `re_case_playbook`,
  `re_case_verify`; case-admin adds `re_case_create`, `re_case_add`,
  `re_case_triage`, `re_case_build_report`, `re_case_add_note`,
  `re_case_export`, `re_case_analyze`.
- **Resources:** `quarscope-re://version`, `quarscope-re://cases`,
  `quarscope-re://case/<id>/report`, `quarscope-re://case/<id>/board`.
- **Prompts:** `case_playbook`, `case_triage_brief`.
- Golden `mcp_inspect` + stdio/HTTP transport tests live in
  `tests/re_mcp_server.test.js`.

## Trajectory audit for MCP

`scripts/trajectory-audit.js` understands MCP call/result events (`mcp_call`,
`mcp_result`, or events carrying `mcpServer`/`server`/`online`/`mcp` fields) and
flags online calls without approval, policy/approval bypasses, secret material
in online arguments, quota/rate-limit/policy denials, and prompt-injection
language in MCP tool output. Pass `mcpPolicy` in the API/module call or inspect
JSON/JSONL logs from your host.
