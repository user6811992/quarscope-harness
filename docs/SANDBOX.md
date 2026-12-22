# Sandboxed `run_command` — design and spike status

Status: default profile sandboxed with the dev image; spike-tested. This is not
yet a full Windows Sandbox/WSL2 or Linux landlock/seccomp platform sandbox.

## Goal

Run model-chosen shell commands with the project writable and everything else on
the host either unmounted or read-only, with networking denied by default. The
existing destructive-command policy and package guard still run before the
container.

## Threat model

The adversary is a malicious or hallucinated model/tool call, not a compromised
Docker daemon. The sandbox should limit:

- reads/writes outside the project,
- access to host credentials, SSH agents, Docker socket, and other mounts,
- network egress (default: denied),
- persistent container state and excessive resource use.

It is not a substitute for OS hardening, a hardened Docker daemon, or a review
of image contents. Container escapes and daemon compromises are out of scope.

## Modes

| Setting | Behavior |
|---|---|
| `QUARSCOPE_SANDBOX` unset, `sandbox:false` | Host execution (explicit/non-profile opt-out). |
| `sandbox:true` / default profile / `/agent coder` | Container when Docker/Podman is available; if not, deny (fail closed). |
| `QUARSCOPE_SANDBOX=container` | Container for `run_command`/`run_python`; fail closed if runtime/image is missing. |
| `QUARSCOPE_SANDBOX=auto` | Container when a runtime and image are available; otherwise deny. WSL is never selected implicitly. |
| `QUARSCOPE_SANDBOX=wsl` | Explicit WSL2 Linux backend (`wsl.exe`, default distro `Ubuntu`, override `QUARSCOPE_WSL_DISTRO`). Runs Linux commands in the WSL VM with the project on `/mnt/c`; **not a container security boundary** (same Windows user, default drive visibility, network on). Use only when Docker is unavailable and the code is trusted, or as an explicit compatibility mode. |
| `QUARSCOPE_SANDBOX=restricted` | Explicit non-security fallback: host no-shell/minimal-env path. Not a sandbox boundary. |
| `QUARSCOPE_SANDBOX=off` | Explicit host escape hatch; not a sandbox. |

The default profile has `sandbox: true`; set `QUARSCOPE_SANDBOX=off` or use a
profile with `sandbox:false` to opt out.

## Container profile

- Runtime: Docker or Podman (Docker detected first).
- Image: `QUARSCOPE_SANDBOX_IMAGE`, default
  `mcr.microsoft.com/devcontainers/universal:2@sha256:dca6a985ffbbc74007a13b6f56ac0fbbc5febae081350b66e865a5549338134b`
  (git, Node 22, npm, Python 3.12, make/gcc, Go, Java). Pull it once with
  `docker pull mcr.microsoft.com/devcontainers/universal:2`; the adapter uses
  `--pull=never` and does not pull automatically.
- Project: bind-mounted read-write at `/workspace`; no other host paths are
  mounted. The container root is read-only; `/tmp` is a tmpfs.
- Isolation flags: `--network none`, `--read-only`, `--cap-drop ALL`,
  `--security-opt no-new-privileges`, `--pids-limit 512`, default 2 GiB memory
  and 2 CPUs (override with `QUARSCOPE_SANDBOX_MEMORY`/`QUARSCOPE_SANDBOX_CPUS`).
- No host environment is passed by default (`HOME`/`TMPDIR`/`LANG` only).
- On Linux the container runs as the host UID/GID; on Windows Docker Desktop
  file mapping applies. The Docker socket is never mounted.
- Commands run as `/bin/sh -c` inside the Linux container. Windows-native
  commands (`dir`, `rm`, PowerShell) are not supported in this adapter.
- WSL mode (`QUARSCOPE_SANDBOX=wsl`) runs Linux commands through `wsl.exe`
  with the project as the working directory. It writes through `/mnt/c`, runs
  `run_python` via `python3 -` on stdin, and is routed by
  `execCodingTool`; it is not a container boundary and does not provide the
  container's network/root/host-path restrictions.

`run_python` runs in the same container via `python3 -` with code on stdin; it
does not mount a host temp file. If the selected image lacks `python3`, the
call fails closed. `QUARSCOPE_SANDBOX=off` restores host execution explicitly.

## Policy still applies

The package guard and destructive-command policy run before the container.
Exact-pinned installs, allowlists, and the `allowDestructive` rule are unchanged.
The container contains the command but does not make an unpinned install safe.

## Spike results

Environment: Windows 11 build 26300, Docker Engine 29.10.2,
`mcr.microsoft.com/devcontainers/universal:2`.

Verified:

- project write inside the container is visible on the host;
- `/c/Users` is absent from the container;
- the container root is read-only (`/root` writes fail);
- outbound TCP to `1.1.1.1:53` fails with `ENETUNREACH`;
- a missing image fails closed and does not execute on the host;
- `execCodingTool(..., { sandbox: true })` routes `run_command` and `run_python`
  to the container, and their writes reach the project;
- the default image provides `git`, Node/npm, and Python 3.
- WSL2 Ubuntu is available on this host: `pwd`, `python3`, project writes, and
  `execCodingTool` routing through `wsl` were verified. This is a compatibility
  path, not a security-equivalent sandbox.

`tests/sandbox_exec.test.js` covers container behavior and the WSL adapter/backend
(9 tests, all passing here when WSL is available).

## Limitations / not covered

- No native Windows command support yet. Windows Sandbox is not installed or
  enabled on this host; enabling it is a host/system change. A Windows Sandbox
  or Windows-container adapter would be needed for PowerShell/native `.exe`
  commands. WSL mode is Linux-only.
- No Linux bubblewrap/firejail adapter yet; Docker/Podman is the Linux path.
- The default image covers git/Node/npm/Python/make/gcc/Go/Java; Rust was not
  verified in the spike. Override `QUARSCOPE_SANDBOX_IMAGE` for other
  toolchains.
- Network is off by default, so package installs need a preloaded image/cache or
  an explicit network/allowlist mode (next phase).
- No custom seccomp profile, audit log, or per-command resource accounting yet.
- The Docker daemon and image supply chain are trusted inputs; this does not
  harden the daemon. The default is a mutable tag; pin a digest for reproducibility.
- PAT auth hardening (hashed storage, header-only tokens, migration) and the
  read-only dependency audit (npm, pip, Cargo, Poetry/uv, pyproject) with an
  opt-in pre-execution gate are implemented; reachability/malicious-package
  checks remain.
- WSL2 is a compatibility adapter, not a security boundary; native Windows
  commands still need Windows Sandbox or a Windows container.

## Next steps

1. Add a Windows Sandbox/Windows-container adapter for native Windows commands
   (not available/enabled on this host).
2. Add an allowlisted network/package-cache mode if installs must work offline.
3. Add audit logging and resource/timeout accounting; test on the target CI.
4. Extend package audit reachability/malicious-package checks; the opt-in
   pre-execution audit gate is implemented (`QUARSCOPE_AUDIT_ENFORCE=1`).