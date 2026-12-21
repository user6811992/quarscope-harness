# Sandboxed `run_command` — design and spike status

Status: implemented as an opt-in container adapter and spike-tested. This is not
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
| `QUARSCOPE_SANDBOX` unset, `sandbox:false` | Existing host execution (current compatibility default). |
| `sandbox:true` / `/agent coder` | Container when Docker/Podman is available; if not, deny (fail closed). |
| `QUARSCOPE_SANDBOX=container` | Container for `run_command`; fail closed if runtime/image is missing. |
| `QUARSCOPE_SANDBOX=auto` | Container when a runtime exists; otherwise deny. |
| `QUARSCOPE_SANDBOX=restricted` | Explicit non-security fallback: host no-shell/minimal-env path. Not a sandbox boundary. |
| `QUARSCOPE_SANDBOX=off` | Explicit host escape hatch; not a sandbox. |

The default profile remains host-execution for compatibility; the `coder`
profile has `sandbox: true`. Flip the default profile only after selecting a
dev image that includes the toolchain the workflow needs.

## Container profile

- Runtime: Docker or Podman (Docker detected first).
- Image: `QUARSCOPE_SANDBOX_IMAGE`, default
  `node:24.24.0-bookworm-slim`. Images must already be present; the adapter uses
  `--pull=never` and does not pull.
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

`run_python` is denied in container/restricted modes because the default image
does not include Python. Use a Python image via `QUARSCOPE_SANDBOX_IMAGE`, or
`QUARSCOPE_SANDBOX=off` if you explicitly accept host execution.

## Policy still applies

The package guard and destructive-command policy run before the container.
Exact-pinned installs, allowlists, and the `allowDestructive` rule are unchanged.
The container contains the command but does not make an unpinned install safe.

## Spike results

Environment: Windows 11 build 26300, Docker Engine 29.10.2, local
`node:24.24.0-bookworm-slim` image.

Verified:

- project write inside the container is visible on the host;
- `/c/Users` is absent from the container;
- the container root is read-only (`/root` writes fail);
- outbound TCP to `1.1.1.1:53` fails with `ENETUNREACH`;
- a missing image fails closed and does not execute on the host;
- `execCodingTool(..., { sandbox: true })` routes `run_command` to the container
  and denies `run_python`.

`tests/sandbox_exec.test.js` covers these cases (4 tests, all passing here).

## Limitations / not covered

- No Windows-native command support yet; that needs Windows Sandbox, a Windows
  container image, or a WSL2 adapter.
- No Linux bubblewrap/firejail adapter yet; Docker/Podman is the Linux path.
- The default image has Node/npm but not git or common build toolchains. Set a
  dev image or approve pulling one before using this as the global default.
- Network is off by default, so package installs need a preloaded image/cache or
  an explicit network/allowlist mode (next phase).
- No custom seccomp profile, audit log, or per-command resource accounting yet.
- The Docker daemon and image supply chain are trusted inputs; this does not
  harden the daemon.
- Package lockfile/transitive audit and auth hardening (PAT hashing, URL tokens)
  remain a separate phase.

## Next steps

1. Choose/approve a dev image with git and the needed toolchains (or add a
   Windows/WSL2 adapter for native Windows commands).
2. Add an allowlisted network/package-cache mode if installs must work offline.
3. Add `run_python` container support with a Python image.
4. Add audit logging and resource/timeout accounting; test on the target CI.
5. Then start lockfile/transitive package audit and auth hardening.