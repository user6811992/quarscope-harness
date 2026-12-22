# Security policy

QuarScope Harness runs model-generated tools on your machine. Approval prompts,
tool allow/deny lists, sandbox flags and the path allowlist are the security
boundary. Treat models, MCP servers, plugins, skills and imported artifacts as
untrusted code.

`--add-dir <path>` deliberately widens the file-tool boundary to the named
directories, and `--allow-shell` lets `run_command` pass a full shell command
string on trusted task workspaces or orchestrator workers. Neither flag changes
the approval model; keep them off for untrusted projects and pass only paths the
task owns.

## Supported versions

Security fixes land on the latest 1.x release and on `main`.

## Reporting a vulnerability

Use GitHub private vulnerability reporting:

https://github.com/user6811992/quarscope-harness/security/advisories/new

Or email **contact@quarscope.com** (brand aliases: `contact@quarscope.net`,
`contact@quarscope.dev`).

Do not open a public issue for a vulnerability. Include the version, operating
system, a minimal reproduction and the impact. This is a volunteer project, so
acknowledgement is best effort; no bounty is offered.

## Scope

- Approval or sandbox bypasses, path traversal, and arbitrary file access.
- Endpoint keys or secrets exposed in logs, exports, backups or the UI.
- Command injection through tools, MCP servers, skills or imported artifacts.
- Supply-chain issues in vendored or optional dependencies.
