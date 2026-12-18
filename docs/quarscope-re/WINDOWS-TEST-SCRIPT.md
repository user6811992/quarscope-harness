# QuarScope RE v0.1.0-beta.1 - Windows manual test script

Run on a clean Windows 10/11 x64 machine or VM with Node.js 22.13+ installed.
No real malware is needed; use `C:\Windows\System32\notepad.exe` as a benign
sample, or any local test file.

## 0. Installer checksum

Installer: `QuarScope-RE-0.1.0-beta.1-Setup.exe`

```powershell
Get-FileHash .\QuarScope-RE-0.1.0-beta.1-Setup.exe -Algorithm SHA256
```

Expected SHA-256 (lowercase):

```
d22e80f4ccfebcba22f84ed7cf4bf8cc96793a26142965a26a55bd831f37e057
```

The matching `.sha256` sidecar published with the same GitHub release is the
authoritative checksum; the release workflow syncs this pinned value from it.

If the hash does not match, stop and report it before installing. The installer
is currently unsigned, so SmartScreen may show an unknown-publisher warning.

## 1. Install

1. Run the installer. It must ask for no admin rights and install per-user.
2. Confirm these files exist under `%LOCALAPPDATA%\QuarScopeRE`:
   `quarscope-re.cmd`, `bin\quarscope-re.js`, `src\re_cases.js`, `public\re.html`.
3. Launch **QuarScope RE** from the Start menu. The browser app window should
   open `http://127.0.0.1:3010/re.html` and show the case workspace.
4. Confirm `%LOCALAPPDATA%\QuarScopeRE\data` is created for app data.

## 2. Case flow (10-minute first run)

1. Create a case (for example "Tester case").
2. Add a sample with **Choose file** (or drag/drop): pick
   `C:\Windows\System32\notepad.exe`. The artifact row should show `A1`,
   format `PE`, status `pending`, and a SHA-256 prefix.
3. Add the same file again: it should be ignored as a duplicate by SHA-256.
4. Try **Add path** with a path outside the server working directory (for
   example `C:\Windows\System32\calc.exe`): it should be refused with a
   path-outside-allowed-roots message unless `QUARSCOPE_PROJECT_ROOT` /
   `QUARSCOPE_PROJECT_ROOT_ALLOWLIST` includes that folder. Try **Import
   folder** similarly (allowed folder adds up to 50 files, one subfolder level).
5. Click **Run static triage**. Status should become `triaged`, a score and
   verdict should appear, and **Build report** should enable. Click **View** on
   `A1`: the artifact viewer should show hashes, format, findings, indicators,
   format-specific details when present (script/archive/Office/OLE/.NET/DEX),
   the per-artifact report, and an **External analyzer (optional, user-installed)**
   section with the confirmation checkbox unchecked. Close it.
   (Optional: if a local analyzer such as `diec` or `yara` is installed, confirm
   the checkbox, run it, rebuild the report, and check that the report's
   disclosure block lists it. Without an installed binary or without ticking the
   box, the run should be refused with a clear message.)
6. Add a note in **Notes & timeline** (for example "opened in VM"); it should
   appear under Notes and in the Timeline. Confirm the Timeline also lists case
   created, artifact added, artifact triaged.
7. Click **Build report**. The Cited report panel should render a verdict,
   artifacts table, findings with `[A1]` citations and `ev_XXXX` ledger ids,
   gaps/limitations, citations, next steps, an **Evidence ledger**, an
   **ATT&CK mapping (static indicators)** section, an **Artifact relations
   (heuristic)** section, and a **Disclosure - what left this machine** block.
   The **Case board** section should show artifact/format totals, any
   heuristic relations, and a note that no previous report exists yet.
8. Click **Verify**. The box should read **Verified** with all checks passing
   (including citation/ledger coverage).
9. Click **Export Markdown**, **Export JSON** and **Export PDF**, then use the
   export selector with **Export** to try STIX 2.1 and HTML (and optionally IOC
   JSON/CSV, ATT&CK JSON, YARA/Sigma drafts). Confirm:
   - the PDF opens and contains "Case report", "Evidence ledger",
     "ATT&CK mapping", and "Disclosure - what left this machine";
   - `schema` is `quarscope.re-case-export/1`;
   - `reportMarkdown` matches the exported Markdown;
   - STIX export parses as a `bundle` object and HTML opens offline;
   - YARA/Sigma exports are clearly marked as draft/experimental;
   - no absolute local path (`C:\Users\...`, `%LOCALAPPDATA%`, or temp paths)
     appears in any export.
10. Add another small file to the case after the report. The report panel should
    show the regenerate-on-change notice and **Build report** should rebuild it
    (the notice disappears). The **Case board** should now list **Changes since
    previous report** (for example "Artifact A2 added" and any new findings).
11. In the right panel, confirm the **Playbook library** selector lists static
    triage, script analysis, Office document, APK/DEX triage, and
    firmware/archive triage, and selecting another playbook updates the steps
    and prompt (3+ steps are always listed). The read-only analyst prompt
    textarea should be populated with the case evidence, `ev_XXXX` ids, ATT&CK
    candidates, and disclosure note. If a local backend is configured, ask a
    question: it should answer using the evidence only, and `[A1]`/`ev_XXXX`
    tokens in the reply should be clickable links that open the artifact
    viewer; it must not execute tools or write files.
12. Close and reopen `http://127.0.0.1:3010/re.html`: the case, artifacts,
    notes and report should still be listed.
13. Optional engine admin UI: open the Harness UI (the installer exposes the
    same server on port 3010; `/` shows the Harness UI). Open **Settings ->
    Backend** and confirm status, plans, portable hardware profile save/apply/
    export/import, batch canary, and registry export controls load without
    errors (no changes are required for the basic case-flow test).

## 3. CLI

In a terminal:

```powershell
& "$env:LOCALAPPDATA\QuarScopeRE\quarscope-re.cmd" --version
# expect: 0.1.0-beta.1

& "$env:LOCALAPPDATA\QuarScopeRE\quarscope-re.cmd" triage C:\Windows\System32\notepad.exe --json
# note the evidence and report paths from the JSON

& "$env:LOCALAPPDATA\QuarScopeRE\quarscope-re.cmd" verify <evidence.json> --report <report.md> --input C:\Windows\System32\notepad.exe
# expect: all checks PASS / exit code 0
```

## 4. Uninstall

1. Uninstall **QuarScope RE** from Windows Settings > Apps.
2. The uninstaller should ask whether to delete
   `%LOCALAPPDATA%\QuarScopeRE\data`:
   - choose **No** first: cases/evidence under `data` should remain;
   - reinstall if desired, then uninstall and choose **Yes**: the `data` folder
     should be removed.
3. The install folder, Start Menu shortcut, desktop shortcut, and uninstall
   entry should be gone. The server process on port 3010 should be stopped.

## Report back

Please include: Windows version, Node version, checksum result, which steps
passed or failed, any console/server error text (from
`%LOCALAPPDATA%\QuarScopeRE\data\server.err.log` or launcher log), and the case
export bundle if export/privacy failed.
