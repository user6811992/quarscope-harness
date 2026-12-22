# QuarScope RE

QuarScope RE is the case-first static triage product on the QuarScope engine.
It is local-first and offline by default: samples are hashed, copied into a
case folder, and analyzed without execution, network calls, child processes, or
bundled models. QuarScope RE v0.1.0-beta.1 is the first product beta line
(separate from the QuarScope Harness beta version).

- License: MIT (same as QuarScope Harness). See `LICENSE` and `THIRD_PARTY_NOTICES.md`.
- No bundled models or weights. Connect any OpenAI-compatible local backend for
  the optional read-only analyst chat.
- No bundled third-party RE tools. Optional external analyzers (YARA/YARA-X,
  Detect It Easy, capa, olevba) are user-installed and approval-gated.

## Quick start

Requirements: Node.js 22.13 or newer (the Windows installer checks this too).

### Windows installer

Built from this repo with:

```powershell
.\packaging\build-re.ps1
```

Output: `dist\QuarScope-RE-<version>-Setup.exe` plus a `.sha256` file. The
installer installs per-user to `%LOCALAPPDATA%\QuarScopeRE`, creates Start Menu
and desktop shortcuts, and launches the case workspace at
`http://127.0.0.1:3010/re.html`. Uninstall asks before deleting
`%LOCALAPPDATA%\QuarScopeRE\data` (cases, copied samples, evidence, logs).

### From source / npm

```powershell
node bin\quarscope-re.js triage suspicious.exe
node bin\quarscope-re.js verify data\re-evidence\<bundle>.json --report data\re-evidence\<bundle>.md
node src\index.js --web
```

Then open `http://127.0.0.1:3000/re.html` (or the port you configured, e.g.
`QUARSCOPE_PORT=3010`). The Harness UI also links to the RE case workspace.

Data locations:

- QuarScope RE installer launcher: `%LOCALAPPDATA%\QuarScopeRE\data` (port 3010, start page `/re.html`).
- Harness install / source runs: `%LOCALAPPDATA%\QuarScopeHarness\data` or `QUARSCOPE_DATA_DIR`.
- Cases live under `<DATA_DIR>\re-cases\<case-id>\` (`case.json`, `samples/`, `triage/`, `report.md`, `report.json`).

## Case workflow (10-minute first run)

1. Open `/re.html` and create a case.
2. Add a sample by drag/drop or **Choose file** (streamed upload), by local
   path, or with **Import folder** (up to 50 files, one subfolder level).
   Path-based add/import is limited to `QUARSCOPE_PROJECT_ROOT` /
   `QUARSCOPE_PROJECT_ROOT_ALLOWLIST` roots (default: the server working
   directory). Uploaded and path-added artifacts are copied into the case
   folder and hashed (MD5/SHA-1/SHA-256); duplicates by SHA-256 are ignored.
3. Run **Run static triage**. Each artifact gets a Markdown report and a
   hash-stamped JSON evidence bundle under `triage/`, with case-relative paths
   so reports and exports are shareable without host paths. Deterministic
   formats: PE, ELF, Mach-O, PowerShell/JavaScript/VBScript/Batch/Shell/Python
   scripts, ZIP archives, OOXML documents, APK, DEX, OLE compound files, and
   basic .NET metadata.
4. Click **View** on an artifact to open the artifact viewer: hashes, format,
   sections, imports, findings, indicators, format-specific details (script
   features, archive/APK contents, Office/OLE indicators, .NET metadata, DEX
   counts), the per-artifact report, and the optional external analyzer control.
5. **Build report** for a verdict-first cited report with findings, indicators,
   gaps/limitations, next steps, citations, a stable `ev_XXXX` evidence ledger,
   static-indicator ATT&CK mapping, and a "what left this machine" disclosure
   block. Adding an artifact after a report clears it and shows a
   regenerate-on-change notice until rebuilt.
6. **Verify** checks the report body hash, every artifact evidence bundle,
   stored sample hashes, and citation/ledger coverage for every finding.
7. **Export Markdown**, **Export JSON** (portable bundle with report and
   evidence; no absolute host paths), **Export PDF**, or use the export
   selector for STIX 2.1, self-contained HTML, IOC JSON, IOC CSV, ATT&CK JSON,
   and draft YARA/Sigma rules (drafts marked "draft"/experimental; review
   before deployment).
8. Add analyst **notes** and review the case **timeline** (case created,
   artifacts added/triaged, notes, report built). The **Case board** shows
   format/triage totals, heuristic artifact relations (shared infrastructure,
   overlapping findings as a same-family guess, archive `contains`, and
   name/hash `references`, each with confidence and `[A1]` citations), and
   **Changes since previous report** after a report is rebuilt following a
   change. Report snapshots (`report.prev.md`/`report.prev.json`) are kept
   automatically when a report is invalidated or replaced.
9. Optional **external analyzer**: in the artifact viewer pick an installed
   tool (`yara`, `die`, `capa`, `olevba`), tick the confirmation box, and run
   it on the stored sample only. No binaries are bundled. Set
   `QUARSCOPE_YARA_BIN`, `QUARSCOPE_DIE_BIN`, `QUARSCOPE_CAPA_BIN`, or
   `QUARSCOPE_OLEVBA_BIN` to point at a local binary; otherwise common names
   (`yara-x`/`yr`/`yara`, `diec`, `capa`, `olevba`) are looked up on `PATH`.
   YARA also requires a local rules file inside the allowed roots. Each run is
   recorded on the artifact and in the report ledger/disclosure; the adapter
   uses fixed arguments (no shell), scrubbed environment variables, timeouts,
   and capped, host-path-sanitized output. Analyzer runs invalidate an existing
   report so it can be rebuilt with the new evidence.
10. Use the **Playbook & analyst chat** panel: pick a playbook from the library
    (static triage, script, Office document, APK/DEX, firmware/archive) for
    format-specific deterministic steps, then send the read-only prompt to the
    configured local backend with `readOnly: true` and
    `approvalMode: 'read-only'`. The prompt carries the curated case evidence
    (artifacts, cited findings with `ev_XXXX` ids, ATT&CK hypotheses, heuristic
    relations, disclosure). The beta chat stays **prompt-only**: the model
    receives no case-tool execution path and cannot run tools or write files.
    Replies render `[A1]` and `ev_XXXX` tokens as links that open the matching
    artifact viewer. Harness **Settings -> Backend** exposes the engine's opt-in
    backend setup/lifecycle, portable hardware profiles, batch model canary, and
    portable model registry export (routes listed below).

Scope limits for v0.1.0-beta.1: deterministic static parsing is capped and
heuristic; format parsers cover PE, ELF, Mach-O, scripts, ZIP, OOXML, APK, DEX,
OLE, and basic .NET metadata, and unknown files fall back to generic string and
entropy analysis. The static score is heuristic and is **not** a malware
verdict; ATT&CK mappings and artifact relations are static-indicator
hypotheses, not attribution. The playbook and case workspace do not execute
samples or query network services. External analyzers run only after explicit
confirmation and are never bundled or downloaded. Model trust/canary/allowlist
policy is enforced at launch (`local_stack.ensure` and `backend_setup.ensure`).
The read-only analyst chat is intentionally prompt-only in this beta (no
case-tool execution); a strict read-only tool subset can be added later behind
an explicit approval gate.

## CLI

`quarscope-re` wraps the same offline engine:

```text
quarscope-re triage <file> [--out <dir>] [--json] [--no-write] [--print]
quarscope-re verify <evidence.json> [--report <file>] [--input <file>] [--json]
quarscope-re --version
```

## HTTP API (token/CORS/host guarded like Harness)

- `GET /api/re/analyzers` (optional analyzer availability; no binaries bundled)
- `GET /api/re/cases`, `POST /api/re/cases`
- `GET /api/re/cases/:id`
- `POST /api/re/cases/:id/artifacts` `{ "path": "..." }` (allowed roots only)
- `POST /api/re/cases/:id/import-folder` `{ "dir": "..." }` (allowed roots only, max 50 files)
- `POST /api/re/cases/:id/upload?name=<file>` (raw body, streamed, max 256 MB)
- `GET /api/re/cases/:id/artifacts/:artifactId` (viewer: artifact, evidence, markdown)
- `POST /api/re/cases/:id/analyze` `{ "artifactId": "A1", "analyzer": "yara|die|capa|olevba", "confirmed": true, "rules": "..." }` (rules for yara; allowed roots only)
- `POST /api/re/cases/:id/notes` `{ "text": "..." }`, `GET /api/re/cases/:id/timeline`
- `POST /api/re/cases/:id/triage`
- `POST/GET /api/re/cases/:id/report`, `GET /api/re/cases/:id/report/diff` (previous vs current report diff)
- `GET /api/re/cases/:id/board` (artifact board, heuristic relations, playbook catalog)
- `GET /api/re/cases/:id/playbook` (`?playbook=static|script|office|apk|firmware`)
- `GET /api/re/cases/:id/verify`
- `GET /api/re/cases/:id/export?format=md|json|pdf|stix|html|iocs|iocs-csv|attack|yara|sigma`

Engine admin routes (used by Harness Settings -> Backend; token/CORS/host guarded):

- `GET/POST /api/backend/setup?type=llamacpp`, `POST /api/backend/lifecycle` (`status|plan|start|stop`, start requires `confirmed: true`)
- `GET/POST /api/hardware-profiles`, `GET /api/hardware-profiles/export?name=`, `GET /api/hardware-profiles/suggest`
- `POST /api/models/canary/batch`, `GET /api/models/export` (portable metadata, no paths)

## MCP tools

`re_triage`, `re_case_create`, `re_case_list`, `re_case_add`, `re_case_triage`,
`re_case_report`, `re_case_playbook` (optional `playbook` id),
`re_case_board`, `re_case_verify`, `re_case_analyze` (served at `/mcp`;
`re_case_analyze` requires explicit `confirmed: true` and enforces allowed
roots for YARA rules).

For external MCP hosts, use the dedicated local product server
`quarscope-re-mcp` (stdio by default, or loopback HTTP with `--http`):

```powershell
node bin\quarscope-re-mcp.js                       # analyst profile (read-only, default)
node bin\quarscope-re-mcp.js --profile case-admin  # adds case mutations
node bin\quarscope-re-mcp.js --http --port 3020    # POST /mcp on 127.0.0.1
```

- Profiles: `analyst` exposes read-only case/report/board/playbook tools plus
  resources (`quarscope-re://version`, `quarscope-re://cases`,
  `quarscope-re://case/<id>/report`, `quarscope-re://case/<id>/board`) and
  prompts (`case_playbook`, `case_triage_brief`); `case-admin` adds
  create/add/triage/build-report/note/export/analyze (allowed roots and
  `confirmed: true` still enforced).
- Transports: stdio JSON-RPC lines or loopback HTTP `POST /mcp`; set
  `QUARSCOPE_TOKEN` to require bearer auth. No hosted gateway or token relay.

## Testing

See `WINDOWS-TEST-SCRIPT.md` for the manual acceptance script (installer hash,
first-run case flow, verification, exports, uninstall). Automated checks live
in `.github/workflows/re-check.yml`, `scripts/smoke-re-installer.ps1`, and
`scripts/smoke-re-ui.mjs`.

## Samples

- `sample-report.md` + `sample-evidence.json` - standalone triage report/evidence for the synthetic demo fixture.
- `sample-case-report.md` + `sample-case-export.json` - cited case report and portable JSON export, including the evidence ledger, ATT&CK mapping, heuristic artifact relations, and disclosure block.
- Regenerate with `node scripts\make-re-sample-docs.js`; the fixture is built by
  `scripts\make-re-demo.js` (synthetic, non-executable, not malware).

## Verification and privacy

- Evidence bundles include `reportSha256`; verify with
  `quarscope-re verify <evidence.json> --report <report.md> --input <sample>`.
- Case reports assign stable `ev_XXXX` evidence ledger ids; `verify` checks
  citation/ledger coverage for every finding. Every report includes a
  "what left this machine" disclosure block (offline triage shows no network,
  model calls, lookups, or uploads; confirmed local analyzer runs are listed).
- Case export strips local absolute paths; stored case evidence uses relative
  `samples/...` and `triage/...` paths. STIX/IOC/ATT&CK/YARA/Sigma/HTML exports
  are generated offline from the report and contain no host paths.
- No telemetry, accounts, or cloud calls from triage, cases, reports, or exports.
- Uploaded samples are untrusted input: static parsing is heuristic and capped
  (256 MB); use an isolated VM if you run dynamic analysis separately. External
  analyzers are user-installed local binaries executed only on explicit
  confirmation; QuarScope does not sandbox them, so use them on untrusted
  samples at your own risk.

## Contact

Questions and private reports: **contact@quarscope.com** (brand aliases:
`contact@quarscope.net`, `contact@quarscope.dev`). For vulnerabilities, use
GitHub private reporting or email the same address.

## Licensing

QuarScope RE is MIT-licensed original QuarScope code. The web UI redistributes
Preact, htm, KaTeX, Mermaid, and Tailwind under their own licenses (see
`THIRD_PARTY_NOTICES.md` and `public/vendor/licenses/`). No third-party RE
tools, skill packs, or models are bundled; optional external analyzers are
invoked only from user-installed local binaries and remain under their own
licenses. Any future adapted third-party skills or analyzers must be recorded
in `THIRD_PARTY_NOTICES.md` with their license and attribution before merging.
