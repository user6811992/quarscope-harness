# Static triage — suspicious-demo.exe

_Generated offline by QuarScope RE v0.1.0-beta.1 at 2026-12-15T23:31:57.351Z._

## Verdict

**High-risk static indicators** — static review score **61/100**

> Static heuristics only. Not a malware verdict. A clean score does not prove the file is safe.

## File

| Field | Value |
|---|---|
| Name | `suspicious-demo.exe` |
| Path | `quarscope-re/demo/suspicious-demo.exe` |
| Size | 1.0 KB |
| Format | PE / 64-bit |
| Architecture | x64 |
| File entropy | 4.878 / 8 |
| Subsystem | console |
| Entry point | `0x1000` |
| Image base | `0x140000000` |
| Compile timestamp | not set |
| Authenticode (embedded) | not present; catalog signatures are not checked |
| .NET | no |
| Imports | 0 DLL(s), 0 function(s) |

## Hashes

| Algorithm | Value |
|---|---|
| SHA256 | `589f09f854a493be43c7794d164d5a9d53e399741ee090faba16267752f50fdb` |
| SHA1 | `ce25f2a104e7a1ff55fe0f5dfef2684aec862d81` |
| MD5 | `ed54825879834e16f295741586af6f14` |

## Sections

| Name | Virtual address | Raw size | Entropy | Flags |
|---|---:|---:|---:|---|
| `.text` | `0x1000` | 512 B | 7.318 | RWX |

## Indicators

**URLs**

- `http://demo.invalid/gate.php`

**Filesystem paths**

- `C:\Users\Public\drop.exe`

**Suspicious strings**

| Group | String |
|---|---|
| persistence | `schtasks /create /tn Updater` |
| execution | `powershell -enc SQBFAFgA` |
| injection | `CreateRemoteThread` |
| injection | `WriteProcessMemory` |

## Score breakdown

| Rule | Severity | Weight |
|---|---|---:|
| `PE-RWX` | high | 25 |
| `PE-NO-IMPORTS` | low | 4 |
| `PE-UNSIGNED` | info | 0 |
| `PE-TIMESTAMP` | low | 4 |
| `STR-PERSIST` | medium | 10 |
| `STR-INJECT` | medium | 10 |
| `STR-EXEC` | low | 4 |
| `IOC-URL` | low | 4 |
| **Total** | | **61/100** |

## Findings

### **HIGH** — Writable and executable section(s)

- **Rule:** `PE-RWX`
- **Evidence:** .text entropy=7.318
- **Why it matters:** RWX sections are uncommon in normal builds and are used for runtime code injection or unpacking.

### **LOW** — No import table

- **Rule:** `PE-NO-IMPORTS`
- **Evidence:** The import directory is empty or unreadable.
- **Why it matters:** Packers and shellcode loaders often resolve APIs dynamically instead of importing them.

### **INFO** — No embedded Authenticode signature

- **Rule:** `PE-UNSIGNED`
- **Evidence:** Security directory is absent or empty.
- **Why it matters:** Windows catalog signatures are not checked here; absence of an embedded signature is context, not proof of malice.

### **LOW** — Missing or implausible PE timestamp

- **Rule:** `PE-TIMESTAMP`
- **Evidence:** raw=0
- **Why it matters:** A zero or impossible timestamp can indicate a manipulated or generated PE.

### **MEDIUM** — Persistence-related strings

- **Rule:** `STR-PERSIST`
- **Evidence:** schtasks /create /tn Updater
- **Why it matters:** Strings referencing scheduled tasks, Run keys, or service creation can indicate persistence setup.

### **MEDIUM** — Injection-related strings

- **Rule:** `STR-INJECT`
- **Evidence:** CreateRemoteThread \| WriteProcessMemory
- **Why it matters:** These strings align with process injection or memory manipulation workflows.

### **LOW** — Command/interpreter strings

- **Rule:** `STR-EXEC`
- **Evidence:** powershell -enc SQBFAFgA
- **Why it matters:** Scripting and command interpreters are common in installers and also in loaders.

### **LOW** — Embedded URL(s)

- **Rule:** `IOC-URL`
- **Evidence:** http://demo.invalid/gate.php
- **Why it matters:** URLs in a binary may be update endpoints, telemetry, or command-and-control; correlate before judging.

## Limitations

- Static heuristic triage only; this is not a malware verdict.
- No execution, unpacking, emulation, or dynamic behavior analysis.
- Embedded Authenticode signatures are detected but not cryptographically verified; catalog signatures are not checked.
- Imports and strings are capability signals; legitimate software can match the same patterns.
- A PE file's own exports and imports, API-set names, and common Microsoft schema/CRL URLs are excluded from string scoring; signature presence is context, not verification.
- Parser caps: files over 256 MB are rejected; PE sections are capped at 512; section entropy is capped at 64 MB; strings are scanned from the first 64 MB.
- No wall-clock timeout is imposed; use an isolated VM for hostile samples.

## Evidence integrity

- Report body SHA-256: `b77e8b620de56290281710ecad3c1a2ad52e6d02fd5be294b7263b41fac057da`
- Verify: `quarscope-re verify <evidence.json> --report <report.md>`
- Engine: QuarScope RE 0.1.0-beta.1, rules v2
- Schema: `quarscope.re-triage/1`
- Generated: 2026-12-15T23:31:57.351Z
