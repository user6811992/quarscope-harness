# Code signing policy

Free code signing provided by SignPath.io, certificate by SignPath Foundation.

## Team roles

- Committers and reviewers: [user6811992](https://github.com/user6811992)
- Approvers: [user6811992](https://github.com/user6811992)

All maintainers use multi-factor authentication for GitHub and SignPath.

## What is signed

The Windows installer `QuarScope-Harness-<version>-Setup.exe` published on the
[GitHub Releases page](https://github.com/user6811992/quarscope-harness/releases).
Installers are built from the tagged commit by the repository's GitHub Actions
release workflow, and every signing request is manually approved.

## Privacy policy

See [PRIVACY.md](./PRIVACY.md). In short: this program will not transfer any
information to other networked systems unless specifically requested by the user
or the person installing or operating it.

## Verifying a release

Each release ships `QuarScope-Harness-<version>-Setup.exe.sha256`. Signed
installers carry an Authenticode signature naming SignPath Foundation as the
publisher; verify a download in PowerShell:

```powershell
Get-AuthenticodeSignature .\QuarScope-Harness-<version>-Setup.exe
```
