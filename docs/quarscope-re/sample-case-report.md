# Case report — Sample triage case

_Case `sample-triage-case-e87ea5` · generated 2026-12-15T22:47:36.090Z by QuarScope RE 0.1.0-beta.1 (offline static triage)._

> Static heuristics only. Not a malware verdict. A clean score does not prove the file is safe.

## Verdict

**High-risk static indicators** — Single triaged artifact; highest static score 61/100. Static review score **61/100** (highest: A1).

| Artifact | Name | Format | Score | Verdict | Evidence |
|---|---|---|---:|---|---|
| A1 | `suspicious-demo.exe` | PE / 64-bit | **61/100** | High-risk static indicators | [triage/a1.md](triage/a1.md) |

## Artifacts

### A1 — `suspicious-demo.exe`

- **Status:** triaged
- **SHA-256:** `589f09f854a493be43c7794d164d5a9d53e399741ee090faba16267752f50fdb` [A1]
- **MD5:** `ed54825879834e16f295741586af6f14` [A1]
- **Format:** PE / 64-bit / x64
- **Verdict:** **High-risk static indicators** — static review score **61/100** [A1]
- **Evidence:** [triage/a1.md](triage/a1.md) · [triage/a1.json](triage/a1.json) · report body SHA-256 `892f3b914f96f4bf2d470acb16838cf4928193e50e63338bf283dff90b262f70`

#### Findings (A1)

- **HIGH** `PE-RWX` — Writable and executable section(s) — Evidence: .text entropy=7.318 — Why it matters: RWX sections are uncommon in normal builds and are used for runtime code injection or unpacking. `ev_0002` [A1]
- **LOW** `PE-NO-IMPORTS` — No import table — Evidence: The import directory is empty or unreadable. — Why it matters: Packers and shellcode loaders often resolve APIs dynamically instead of importing them. `ev_0003` [A1]
- **INFO** `PE-UNSIGNED` — No embedded Authenticode signature — Evidence: Security directory is absent or empty. — Why it matters: Windows catalog signatures are not checked here; absence of an embedded signature is context, not proof of malice. `ev_0004` [A1]
- **LOW** `PE-TIMESTAMP` — Missing or implausible PE timestamp — Evidence: raw=0 — Why it matters: A zero or impossible timestamp can indicate a manipulated or generated PE. `ev_0005` [A1]
- **MEDIUM** `STR-PERSIST` — Persistence-related strings — Evidence: schtasks /create /tn Updater — Why it matters: Strings referencing scheduled tasks, Run keys, or service creation can indicate persistence setup. `ev_0006` [A1]
- **MEDIUM** `STR-INJECT` — Injection-related strings — Evidence: CreateRemoteThread \| WriteProcessMemory — Why it matters: These strings align with process injection or memory manipulation workflows. `ev_0007` [A1]
- **LOW** `STR-EXEC` — Command/interpreter strings — Evidence: powershell -enc SQBFAFgA — Why it matters: Scripting and command interpreters are common in installers and also in loaders. `ev_0008` [A1]
- **LOW** `IOC-URL` — Embedded URL(s) — Evidence: http://demo.invalid/gate.php — Why it matters: URLs in a binary may be update endpoints, telemetry, or command-and-control; correlate before judging. `ev_0009` [A1]

#### Indicators (A1)

- **URLs:** `http://demo.invalid/gate.php` [A1]
- **Paths:** `C:\Users\Public\drop.exe` [A1]
- **Suspicious strings:** `schtasks /create /tn Updater`, `powershell -enc SQBFAFgA`, `CreateRemoteThread`, `WriteProcessMemory` [A1]

## Gaps and limitations

- Static heuristics only: no execution, unpacking, emulation, or dynamic behavior analysis was performed.
- Embedded Authenticode signatures are detected but not cryptographically verified; catalog signatures are not checked.
- A clean static score does not prove the sample is safe.

## Citations

- [A1] `suspicious-demo.exe` — SHA-256 `589f09f854a493be43c7794d164d5a9d53e399741ee090faba16267752f50fdb`; evidence [`triage/a1.json`](triage/a1.json), report [`triage/a1.md`](triage/a1.md), body SHA-256 `892f3b914f96f4bf2d470acb16838cf4928193e50e63338bf283dff90b262f70`.

## Next steps (static-triage playbook)

1. **Preserve the evidence bundle** — Keep case.json, report.md, report.json, samples/, and triage/ unchanged; work on copies for further analysis. [A1]
2. **Escalate to isolated dynamic analysis** — Do not run the sample on a production host. If behavior is needed, use an isolated VM or sandbox and capture process, network, and persistence changes. [A1]
3. **Inspect packing or malformed headers** — Review packer sections, high-entropy sections, and missing imports; unpack or dump memory only in an isolated VM. [A1]
4. **Review network indicators without contacting them** — Treat embedded URLs, IPs, and domains as hostile until proven otherwise; block or alert on them and do not browse them from analysis hosts. [A1]
5. **Map host-behavior strings to host telemetry** — Check persistence, injection, execution, and anti-analysis strings against endpoint or sandbox telemetry; strings alone are capability signals, not proof of execution. [A1]
6. **Correlate hashes and IOCs with external sources** — Use the SHA-256 values and indicators in this report with reputation or threat-intel services chosen by your team; this offline pass queried no network service. [A1]

## Evidence ledger

| ID | Kind | Artifact | Reference | Details |
|---|---|---|---|---|
| `ev_0001` | artifact | A1 | `triage/a1.json` | Artifact evidence: suspicious-demo.exe |
| `ev_0002` | finding | A1 | `triage/a1.json` | Writable and executable section(s) |
| `ev_0003` | finding | A1 | `triage/a1.json` | No import table |
| `ev_0004` | finding | A1 | `triage/a1.json` | No embedded Authenticode signature |
| `ev_0005` | finding | A1 | `triage/a1.json` | Missing or implausible PE timestamp |
| `ev_0006` | finding | A1 | `triage/a1.json` | Persistence-related strings |
| `ev_0007` | finding | A1 | `triage/a1.json` | Injection-related strings |
| `ev_0008` | finding | A1 | `triage/a1.json` | Command/interpreter strings |
| `ev_0009` | finding | A1 | `triage/a1.json` | Embedded URL(s) |

## ATT&CK mapping (static indicators)

| Technique | Name | Tactic | Evidence |
|---|---|---|---|
| `T1027` | Obfuscated Files or Information | Defense Evasion | [A1] PE-RWX |
| `T1053.005` | Scheduled Task | Execution / Persistence | [A1] STR-PERSIST |
| `T1055` | Process Injection | Defense Evasion / Privilege Escalation | [A1] PE-RWX; [A1] STR-INJECT |
| `T1059` | Command and Scripting Interpreter | Execution | [A1] STR-EXEC |
| `T1071.001` | Application Layer Protocol: Web Protocols | Command and Control | [A1] IOC-URL |
| `T1105` | Ingress Tool Transfer | Command and Control | [A1] IOC-URL |
| `T1547.001` | Registry Run Keys / Startup Folder | Persistence | [A1] STR-PERSIST |

_Static indicator mapping only; not attribution and not proof that a technique executed._

## Artifact relations (heuristic)

No heuristic relations between artifacts.

## Disclosure - what left this machine

- **Network requests:** none
- **Model prompts:** none
- **Reputation/IOC lookups:** none
- **Sample uploads:** none
- **External tools:** none

Case triage, report building, and export are offline. No network requests, sample uploads, or model calls were made by QuarScope RE.

## Evidence integrity

- Report body SHA-256: `f50d83cf67d4012614b0dd17997be462ce93d2d23037cb2206e8c36d61a47f41`
- Verify: recompute SHA-256 of everything before this section (LF normalized) and compare, or call re_case_verify.
- Engine: QuarScope RE 0.1.0-beta.1, rules v2
- Schema: `quarscope.re-case-report/1`
- Generated: 2026-12-15T22:47:36.090Z
