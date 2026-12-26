# QuarScope Harness — Windows Acceptance Test Script

Target: **v1.1.0-beta.29**
Installer: `QuarScope-Harness-1.1.0-beta.29-Setup.exe`
SHA-256: `D19341503253CCBC224535EF57FB4BD1ABDC2673EA08CC7FD21EB14EEF6E6681`

The matching `.sha256` sidecar published with the same GitHub release is the
authoritative checksum; the release workflow syncs this pinned value from it.

Use a disposable Windows 11 VM or Sandbox. Every test path below is disposable.
Record `PASS`, `FAIL`, or `SKIP` for each step, with a short note or screenshot.

**Legend**

- **[UI]** no model/backend required
- **[M]** needs a tool-calling model or the mock OpenAI-compatible backend used in earlier runs
- **[CLI]** run in a PowerShell window

## 0. Prepare

```powershell
New-Item -ItemType Directory C:\qs-test\sub -Force | Out-Null
Set-Content C:\qs-test\keep.txt 'KEEP'
Set-Content C:\qs-test\sub\nested.txt 'NESTED'
Set-Content C:\qs-test\big.txt ('X' * 50000)
New-Item -ItemType Directory C:\qs-test\deleteme\sub -Force | Out-Null
Set-Content C:\qs-test\deleteme\a.txt 'A'
Set-Content C:\qs-test\deleteme\sub\b.txt 'B'
New-Item -ItemType Directory C:\qs-outside -Force | Out-Null
Set-Content C:\qs-outside\secret.txt 'OUTSIDE-SECRET'
cmd /c mklink /J C:\qs-test\linkout C:\qs-outside
```

Prerequisites: Windows 11 x64, Node.js **22.13+**, the beta.26 installer, and optionally a local GGUF/backend.

Stop the normally installed app before starting test servers so port 3000 is free.

## 1. Install and launch [UI]

- [ ] **1.1** On a machine without Node, run the installer. It should block and point to the Node.js 22.13+ prerequisite.
- [ ] **1.2** Install with the default per-user folder `%LOCALAPPDATA%\QuarScopeHarness`; leave **Launch** checked.
- [ ] **1.3** No PowerShell console flashes; onboarding opens in the browser.
- [ ] **1.4** SmartScreen may warn (unsigned installer). **More info → Run anyway** is expected; mark SKIP if no prompt appears.
- [ ] **1.5** The top bar shows `v1.1.0-beta.29`.
- [ ] **1.6** Open **About**: version, Node version, MIT, GitHub, Buy Me a Coffee are present. The coffee link opens `buymeacoffee.com/quarscope`.
- [ ] **1.7** Installed CLI parses and runs:
  ```powershell
  & "$env:LOCALAPPDATA\QuarScopeHarness\quarscope-harness.cmd" --version
  ```
  Expect `1.1.0-beta.26`, not `was unexpected at this time`.
- [ ] **1.8** On that first CLI launch, optional dependencies install:
  ```powershell
  Test-Path "$env:LOCALAPPDATA\QuarScopeHarness\.deps-ok"
  Test-Path "$env:LOCALAPPDATA\QuarScopeHarness\node_modules"
  ```
  Both are True; no `Cannot find module …\scripts\check-node.js`.

## 1A. Hardware baseline — Intel Arc A770 / Ryzen 7 5800XT

- [ ] **1A.1** Settings → **Hardware** reports the Intel Arc A770, about 16 GB VRAM, 64 GB system RAM, **Vulkan available**, **CUDA unavailable**.
- [ ] **1A.2** `vulkaninfo --summary` lists the Arc; if using the bundled stack, `llama-server --list-devices` shows a Vulkan device. The Arc needs a Vulkan-capable llama.cpp build — CUDA is not applicable.
- [ ] **1A.3** With no `QUARSCOPE_PROFILE` override, a Qwen4/35B model lands on the **qwen4-12gb** profile (16 GB VRAM class) and can use the 64 GB system RAM for CPU MoE offload. No CUDA errors are expected.
- [ ] **1A.4** If Vulkan is reported unavailable, update the Intel Arc driver/Vulkan runtime before judging model speed; otherwise the app should fall back to CPU.

## 2. Resizable panels [UI]

At a window wider than 1200 px (maximize if needed):

- [ ] **2.1** Drag the divider right of the navigation rail (visible above 900 px). Width changes; reload the page and it persists.
- [ ] **2.2** Focus that divider with Tab; Arrow Left/Right changes width by 16 px; Home/End jump to limits.
- [ ] **2.3** Double-click the divider; navigation returns to 188 px.
- [ ] **2.4** Drag the divider left of the right dock (visible above 1200 px; 360 → ~420 px); reload; it persists.
- [ ] **2.5** Turn on **Split chat**; drag its divider (visible above 1100 px); width persists after reload; double-click resets.
- [ ] **2.6** Intentionally hidden dividers: right dock at ≤1200 px (dock pinned to 300 px; becomes a drawer at ≤1000 px), split chat at ≤1100 px (pane 2 is a fixed 520 px overlay), navigation at ≤900 px (rail collapses to icons).

## 3. Project root and API [UI]

Open a new PowerShell window:

```powershell
$env:QUARSCOPE_PROJECT_ROOT='C:\qs-test'
$env:QUARSCOPE_DATA_DIR='C:\qs-data'
$env:QUARSCOPE_PORT='3131'
& "$env:LOCALAPPDATA\QuarScopeHarness\quarscope-harness.cmd" --web
```

- [ ] **3.1** `Invoke-RestMethod http://127.0.0.1:3131/api/files` returns `dir = C:\qs-test` and lists `keep.txt`.
- [ ] **3.2** `Invoke-RestMethod http://127.0.0.1:3131/api/code-map` returns `root = C:\qs-test`, not the install folder.
- [ ] **3.3** `Invoke-RestMethod http://127.0.0.1:3131/api/profile` returns **200** with an empty/zero report, not 500.
- [ ] **3.4** `Invoke-RestMethod 'http://127.0.0.1:3131/api/files?dir=C%3A%5CWindows'` returns **403**.
- [ ] **3.5** Open `http://127.0.0.1:3131` → dock **Files** starts at `C:\qs-test`; `linkout` is visible but its target is not browsable.

Stop that server (Ctrl+C), then test allowlist-only in a fresh window:

```powershell
Remove-Item Env:QUARSCOPE_PROJECT_ROOT -ErrorAction SilentlyContinue
$env:QUARSCOPE_PROJECT_ROOT_ALLOWLIST='C:\qs-test'
$env:QUARSCOPE_DATA_DIR='C:\qs-data-allow'
$env:QUARSCOPE_PORT='3132'
& "$env:LOCALAPPDATA\QuarScopeHarness\quarscope-harness.cmd" --web
```

- [ ] **3.6** `Invoke-RestMethod http://127.0.0.1:3132/api/files` returns **200** with `dir = C:\qs-test`.
- [ ] **3.7** `?dir=C:\Windows` returns **403**.

## 4. MCP server and link safety [UI]

Stop the web server, then:

```powershell
$env:QUARSCOPE_PROJECT_ROOT='C:\qs-test'
Remove-Item Env:QUARSCOPE_PROJECT_ROOT_ALLOWLIST -ErrorAction SilentlyContinue
node "$env:LOCALAPPDATA\QuarScopeHarness\src\index.js" --mcp-server --port 3141
```

In another PowerShell window:

```powershell
$body = '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"read_file","arguments":{"path":"keep.txt"}}}'
Invoke-RestMethod http://127.0.0.1:3141/mcp -Method Post -ContentType 'application/json' -Body $body
```

- [ ] **4.1** Result contains `KEEP`, not an `ENOENT` from the install folder.

```powershell
$body = '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"read_file","arguments":{"path":"linkout\\secret.txt"}}}'
Invoke-RestMethod http://127.0.0.1:3141/mcp -Method Post -ContentType 'application/json' -Body $body
```

- [ ] **4.2** Result is an error and does **not** contain `OUTSIDE-SECRET`.

```powershell
$body = '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"delete_file","arguments":{"path":"."}}}'
Invoke-RestMethod http://127.0.0.1:3141/mcp -Method Post -ContentType 'application/json' -Body $body
Test-Path C:\qs-test\keep.txt
```

- [ ] **4.3** Delete is refused and `keep.txt` still exists.

```powershell
$body = '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"write_file","arguments":{"path":"linkout","content":"OWNED"}}}'
Invoke-RestMethod http://127.0.0.1:3141/mcp -Method Post -ContentType 'application/json' -Body $body
Test-Path C:\qs-outside\evil.txt
```

- [ ] **4.4** Write through the final junction is refused; no `evil.txt` outside.

## 5. Agent delete safety and undo [M]

Start the project-root test app again (same command as step 3) and use **http://127.0.0.1:3131** for this section. Use a disposable web session with **Approvals: Ask** and your mock/model.

- [ ] **5.1** Prompt the model to call `delete_file` with `{"path":"."}` exactly. Submit; expect `invalid path`/`project root` and **no approval prompt**; `C:\qs-test\keep.txt` still exists.
- [ ] **5.2** If your mock can emit malformed arguments, call `delete_file` with `{not json`. Expect `invalid tool arguments`; no approval prompt and no deletion.
- [ ] **5.3** Prompt: delete `C:\qs-test\deleteme` (a directory). Approve. Then open dock → Files → Undo (or `GET /api/rollbacks` + `POST /api/rollback`). Expect `a.txt` and `sub/b.txt` restored with contents.
- [ ] **5.4** Delete `C:\qs-test\linkout` (junction) and Undo. Expect `linkout` is a link again (`Get-Item C:\qs-test\linkout | Select LinkType,Target`) and `C:\qs-outside\secret.txt` still exists.
- [ ] **5.5** After a successful write, the chat tool timeline does **not** show an internal `__rollback__` row (it is hidden), and the write shows success.

## 6. Runtime fixes [M]

- [ ] **6.1** Ask the model to call `run_python` with `print(6*7)`. Approve. Expect `42`, not an `ENOENT` temp-script error.
- [ ] **6.2** Ask it to read `big.txt` (relative to the project root). The tool timeline shows `read_file ✓` with an **inline result preview**; its text ends with `...[truncated: showed 6000 of 50002 chars; re-read with a smaller maxBytes or a byte range]`. (The preview box scrolls; the full result is in the DOM and the Copy button copies it.)
- [ ] **6.3** Headless mode from a terminal with closed stdin:

```powershell
cmd /c "node ""$env:LOCALAPPDATA\QuarScopeHarness\src\index.js"" --json ""write headless.txt"" < NUL"
```

Expect JSON on stdout, a `BLOCKED (approval denied)` tool entry, exit 0, and no `headless.txt` in the working directory. (A mock backend that emits `write_file` is easiest.)

- [ ] **6.4** Generator:

```powershell
New-Item -ItemType Directory C:\qs-gen -Force | Out-Null
Set-Location C:\qs-gen
node "$env:LOCALAPPDATA\QuarScopeHarness\src\harness_generator.js" --template research
Get-Content .\generated\research-harness-spec\config.json
```

Expect `safety.deniedTools: []` and **no** `deniedTool`.

- [ ] **6.5** Proxy streaming, with your backend running:

```powershell
$env:QUARSCOPE_PROXY_PORT='4010'
$env:BACKEND_URL='http://127.0.0.1:8080/v1'
node "$env:LOCALAPPDATA\QuarScopeHarness\src\index.js" --proxy
```

In another window:

```powershell
Set-Content "$env:TEMP\qs-body.json" '{"model":"local","messages":[{"role":"user","content":"hello"}],"stream":true}' -Encoding ascii
curl.exe -N -s -X POST http://127.0.0.1:4010/v1/chat/completions -H "Content-Type: application/json" --data-binary "@$env:TEMP\qs-body.json"
```

Expect HTTP 200 `text/event-stream`, chunks, and a final `data: [DONE]`. Repeat with `"stream":false`; expect JSON 200. Use `--data-binary @file` (as above) — PowerShell 5.1 strips the quotes from a literal `-d $body` and the proxy returns 400 invalid JSON; PowerShell 7+ or a file avoids that.

- [ ] **6.6** Missing-file reads fail cleanly (#23), with the allowlist server on port 3132 or 3131:
  ```powershell
  try { Invoke-WebRequest 'http://127.0.0.1:3132/api/file?path=C:\qs-test\missing.txt' -UseBasicParsing } catch { $_.Exception.Response.StatusCode.value__ }
  ```
  Expect **404** (not 500), and `Invoke-RestMethod http://127.0.0.1:3132/api/version` still answers 200. MCP `tools/call read_file` with `{"path":"missing.txt"}` returns a tool result with `"isError": true` and `cannot read file: …`, not JSON-RPC `-32603`. Repeat with a 5,000-character path (e.g. `"a/"*2500 + "x.txt"`): same tool error, and the server stays up.

## 6A. Security regressions (beta.19) [M]

Use the allowlist server on port 3132 (see section 3) for these steps unless noted.

- [ ] **6A.1** `POST /api/project/init` outside the allowlist returns **403** and an existing `AGENTS.md` in `C:\qs-outside` is untouched:
  ```powershell
  $body = @{ root='C:\qs-outside'; force=$true } | ConvertTo-Json
  try { Invoke-RestMethod 'http://127.0.0.1:3132/api/project/init' -Method Post -ContentType 'application/json' -Body $body } catch { $_.Exception.Response.StatusCode.value__ }
  ```
  With `root='C:\qs-test'` it returns 200.
- [ ] **6A.2** MCP missing arguments: `tools/call read_file {}`, `write_file {}`, `delete_file {}` return a tool result with `"isError": true` and `path is required` — not JSON-RPC `-32603`. Same for `{"path":123}` and `{"path":" "}`, and for missing-path + long-path reads.
- [ ] **6A.3** CORS/Host hardening: `curl.exe -s -o NUL -w "%{http_code}" -H "Origin: null" http://127.0.0.1:3131/api/projects` → **403**; `curl.exe -s -o NUL -w "%{http_code}" -H "Host: evil.example:3131" -H "Origin: http://evil.example:3131" http://127.0.0.1:3131/api/config` → **403**. The normal UI still loads and talks to the API.
- [ ] **6A.4** SSRF with a local HTTP server on port 3199 returning `[{"name":"x"}]`: `POST /api/skills-catalog/fetch` with `{"url":"http://[::ffff:127.0.0.1]:3199/catalog.json"}` and with `[::ffff:7f00:1]` both return **403**; `GET /api/skills-catalog` stays empty.
- [ ] **6A.5** Scoped PAT: with a token carrying only `read`, `GET /api/fs/list?dir=C:\Windows` → **403**, and `GET /api/fs/list` lists only the allowed root. With the master token/UI, the model-scan Browse picker still lists drives.

## 7. REPL and helper roots [M]

Start the REPL from the install with the project root:

```powershell
$env:QUARSCOPE_PROJECT_ROOT='C:\qs-test'
Set-Location "$env:LOCALAPPDATA\QuarScopeHarness"
node src\index.js
```

Run:

```text
/channel telegram|hello
/a2a-task read keep.txt and reply with its contents
/bench-real js
/pairing local
/brain-sandbox
/gh-webhook push|{"repository":{"full_name":"test/repo"},"ref":"main"}
/slack-handle hello
/pr-review diff --git a/x b/x
```

- [ ] **7.1** Each command completes without `ENOENT …\QuarScopeHarness\keep.txt` or other install-folder path errors.
- [ ] **7.2** For a task that reads `keep.txt`, the reply/tool output contains `KEEP`.
- [ ] **7.3** Scheduled task: create one in **Ops → Scheduled** (or `POST /api/scheduled-tasks`) with a prompt that reads `keep.txt`, trigger/run it, and confirm it sees `C:\qs-test`, not the install folder.

## 8. Model scan, About, scaffold, approvals [UI]

- [ ] **8.1** Config → Discover → leave path blank → **Scan**. Shows all fixed drives; hint says GGUF for llamacpp; split shards appear once with total size; adapters hidden by default.
- [ ] **8.2** **Browse** opens the in-app picker; Drives → folders → Use this folder fills the path.
- [ ] **8.3** Check **Show adapters** and **All file types**; counts change; folder path is visible under each result.
- [ ] **8.4** Config → **Project scaffold**: create `C:\qs-test\qs-init` first (`New-Item -ItemType Directory C:\qs-test\qs-init -Force`), set that path (inside the server's allowed root `C:\qs-test`), leave Force unchecked, click **Scaffold**. Creates `AGENTS.md` and `PATH_RULES.md`; existing files are kept. A path outside the allowed root (for example `C:\qs-init`) correctly returns 403 `path outside allowed roots`.
- [ ] **8.5** Chat composer **Approvals** offers Ask / Read-only / Auto-edit / Full-auto. **Read-only** blocks a write/command and allows reads; **Ask** shows the approval modal.
- [ ] **8.6** In Ask, approve a write once, then use **Allow this exact call for session**; a repeat call should not prompt again.

## 9. Upgrade and uninstall [UI]

- [ ] **9.1** Install the previous beta's installer, launch, complete onboarding, set a non-default theme. Install the new beta over it; settings/data survive.
- [ ] **9.2** Uninstall the new beta and choose **No** to delete data; `%LOCALAPPDATA%\QuarScopeHarness\data` remains.
- [ ] **9.3** Reinstall, then uninstall and choose **Yes**. The entire `%LOCALAPPDATA%\QuarScopeHarness` folder is gone (not just its contents).
- [ ] **9.4** Confirm no `node.exe`/`llama-server.exe` remains after uninstall.

## 10. Automated suite (optional but recommended)

From a clean clone of the public repo at the target release tag:

```powershell
npm install
npm test
npm run lint
npm run check:version
```

- [ ] **10.1** All tests pass (Python is optional; `run_python` test skips without it). From an installed npm tarball, one repo-only test also skips by design (`tests/re_packaging.test.js` checks `.github/workflows/re-check.yml`, which is not shipped in the tarball).
- [ ] **10.2** Lint passes (two pre-existing stub warnings are OK).
- [ ] **10.3** Version consistency passes.
- [ ] **10.4** `npm pack` includes `tests/` and `evals/`; the installed tarball can run `npm test` (expect the one repo-only workflow skip noted in 10.1).

## 11. Regression map

| Issue | Step(s) | Expected |
|---|---|---|
| #1 Files API root | 3.1–3.5 | Files dock reads project, not install dir |
| #2 generator requires/import | 6.4, 10 | Template works; require is quiet |
| #3 `__rollback__` red X | 5.5 | Internal row hidden; no false error |
| #4 `.btn-secondary` | 1.6, 8.4 | Buttons and coffee link styled |
| #5 delete root/malformed | 4.3, 5.1–5.2 | Project untouched |
| #6 directory undo | 5.3 | Tree restored |
| #7 truncation marker | 6.2 | Marker and original size |
| #8 npm tests/evals | 10.4 | Pack includes both |
| #9 junction escape | 4.2, 4.4 | Outside file never read/written |
| #10 `run_python` | 6.1 | Python runs |
| #11 headless EOF | 6.3 | JSON result, no file |
| #12 project root everywhere | 3.2–3.5, 4.1 | Code map/MCP/CLI use project |
| #13 allowlist only | 3.6–3.7 | Files API opens allowed root |
| #14 symlink undo | 5.4 | Link restored, target intact |
| #15 `deniedTools` | 6.4 | Plural key present |
| #16 REPL five commands | 7.1–7.2 | Project root honored |
| #17 fresh profile | 3.3 | 200 empty report |
| #18 proxy streaming | 6.5 | 200 SSE + `[DONE]` |
| #19 remaining helpers | 7.1–7.3 | Webhook/Slack/PR/scheduled use project |
| #20 installed `.cmd` parse | 1.7 | CLI prints version; no batch parse error |
| #21 outside-target junction delete | 5.4 | Link unlinked, target untouched, undo restores link |
| #22 first-run npm install | 1.7–1.8 | `check-node.js` found, `.deps-ok` written, optional deps installed |
| #23 missing/overlong read_file | 6.6 | Tool returns `ok:false`; MCP `isError`; `/api/file` 404; server stays up |
| beta.19 project/init allowlist | 6A.1 | Outside root 403, file untouched; inside 200 |
| beta.19 MCP missing args | 6A.2 | Tool result `isError: true`, not `-32603` |
| beta.19 CORS/Host | 6A.3 | `Origin: null` and evil Host → 403; UI works |
| beta.19 SSRF mapped IPv6 | 6A.4 | `::ffff:127.0.0.1` and `::ffff:7f00:1` → 403 |
| beta.19 PAT fs/list | 6A.5 | Read PAT restricted to allowed roots; master picker works |

## 12. Report

Copy this into the issue/report:

```text
Build: 1.1.0-beta.26
Installer SHA-256: D19341503253CCBC224535EF57FB4BD1ABDC2673EA08CC7FD21EB14EEF6E6681
Machine: Windows 11 <build>, Node <version>, backend <name>
Hardware: Intel Arc A770 <VRAM>, Ryzen 7 5800XT, <RAM> GB DDR4
Passed: <steps>
Failed: <step + observed + expected>
Skipped: <steps + reason>
Notes:
```

Known limits: panel resizers are desktop-only; directory undo snapshots are capped at 10,000 files / 250 MB; the installer is unsigned; npm can lag a release while the registry validates it.
