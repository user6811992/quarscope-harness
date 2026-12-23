// src/sandbox_exec.js
// Container execution for run_command/run_python. The default posture is
// fail-closed: if no runtime/image is available, the command is denied rather
// than run on the host. QUARSCOPE_SANDBOX=restricted is an explicit,
// non-security fallback that uses the old no-shell/minimal-env path.
const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs');

const DEFAULT_IMAGE = process.env.QUARSCOPE_SANDBOX_IMAGE || 'mcr.microsoft.com/devcontainers/universal:2@sha256:dca6a985ffbbc74007a13b6f56ac0fbbc5febae081350b66e865a5549338134b';
const DEFAULT_TIMEOUT = 60000;
const MAX_OUTPUT = 20000;
const MODES = new Set(['off', 'restricted', 'container', 'auto', 'wsl']);
function wslDistro() { return process.env.QUARSCOPE_WSL_DISTRO || 'Ubuntu'; }

let runtimeCache;
function detectRuntime() {
  if (runtimeCache !== undefined) return runtimeCache;
  for (const bin of ['docker', 'podman']) {
    try {
      execSync(bin + ' --version', { stdio: 'ignore', timeout: 3000 });
      runtimeCache = bin;
      return runtimeCache;
    } catch (e) { /* try the next runtime */ }
  }
  runtimeCache = null;
    return runtimeCache;
  }

  function sandboxImage() {
    return process.env.QUARSCOPE_SANDBOX_IMAGE || DEFAULT_IMAGE;
  }

  function imageAvailable(runtime, image) {
    if (!runtime) return false;
    try {
      execFileSync(runtime, ['image', 'inspect', image], { stdio: 'ignore', timeout: 5000 });
      return true;
    } catch (e) {
      return false;
    }
  }

  function resolveMode(opts) {
  let requested = process.env.QUARSCOPE_SANDBOX;
  if (!requested) {
    if (opts && opts.sandbox === 'wsl') requested = 'wsl';
    else if (opts && opts.sandbox) requested = 'auto';
    else requested = 'off';
  }
  if (!MODES.has(requested)) return 'invalid';
  if (requested === 'off') return 'off';
  if (requested === 'restricted') return 'restricted';
  if (requested === 'container') return 'container';
  if (requested === 'wsl') return 'wsl';
  // auto: container when a runtime and image are available; otherwise fail
    // closed. WSL is never selected implicitly because it is a compatibility
    // mode, not a security boundary equivalent to a container.
    const runtime = detectRuntime();
    return runtime && imageAvailable(runtime, sandboxImage()) ? 'container' : 'none';
}

function toDockerPath(p) {
  let s = String(p || '').replace(/\\/g, '/');
  if (/^\/[a-z]\//i.test(s)) s = s.replace(/^\/([a-z])\//i, '$1:');
  return s;
}

function isWindowsHost() { return process.platform === 'win32'; }

function isWslAvailable() {
  if (!isWindowsHost()) return false;
  try {
    execFileSync('wsl.exe', ['-d', wslDistro(), '--', 'true'], { stdio: 'ignore', timeout: 8000 });
    return true;
  } catch (e) { return false; }
}

function toPosixPath(p) {
  return String(p || '').split(String.fromCharCode(92)).join('/');
}

function toWslPath(p) {
  const raw = String(p || '');
  if (raw.slice(0, 2) === String.fromCharCode(92, 92)) return null; // UNC paths are not supported
  const s = toPosixPath(raw);
  const m = /^([a-zA-Z]):\/(.*)$/.exec(s);
  if (m) return '/mnt/' + m[1].toLowerCase() + '/' + m[2];
  if (s.startsWith('/')) return s;
  return null;
}

function buildWslArgs(p, command) {
  const winPath = toPosixPath(p.projectRoot);
  return ['-d', p.distro, '--cd', winPath, '--', ...command];
}

function runChild(bin, args, opts, stdin) {
  const timeout = Math.min(opts.timeout || DEFAULT_TIMEOUT, 300000);
  const started = Date.now();
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ ok: false, error: String(e.message || e), sandbox: opts.__sandbox || 'unknown', runtime: opts.__runtime || 'unknown', durationMs: Date.now() - started });
      return;
    }

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    if (stdin != null) child.stdin.end(stdin);
    else child.stdin.end();

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch (e) {}
      resolve({
        ok: false,
        output: (stdout + (stderr ? '\n' + stderr : '')).slice(0, MAX_OUTPUT),
        error: 'sandbox timeout after ' + timeout + 'ms',
        exitCode: null,
        sandbox: opts.__sandbox || 'unknown',
        runtime: opts.__runtime || 'unknown',
        durationMs: Date.now() - started,
      });
    }, timeout);

    child.on('close', (code) => {
      clearTimeout(timer);
      const output = (stdout + (stderr ? '\n' + stderr : '')).slice(0, MAX_OUTPUT);
      resolve({
        ok: code === 0,
        output,
        exitCode: code,
        sandbox: opts.__sandbox || 'unknown',
        runtime: opts.__runtime || 'unknown',
        durationMs: Date.now() - started,
      });
    });

    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        error: String(e.message || e),
        output: (stdout + (stderr ? '\n' + stderr : '')).slice(0, MAX_OUTPUT),
        sandbox: opts.__sandbox || 'unknown',
        runtime: opts.__runtime || 'unknown',
        durationMs: Date.now() - started,
      });
    });
  });
}

function prepareContainer(opts) {
  const mode = resolveMode(opts);
  if (mode === 'off') return { error: 'sandbox is off', sandbox: 'off' };
  if (mode === 'restricted') return { error: 'restricted mode is handled by the caller', sandbox: 'restricted' };
  if (mode === 'none') return { error: 'no container runtime available; refusing to run unsandboxed', sandbox: 'none' };
  if (mode === 'invalid') return { error: 'invalid QUARSCOPE_SANDBOX value', sandbox: 'none' };

  if (mode === 'wsl') {
    // Explicit compatibility backend: WSL2 is a VM, but it is not a container
    // security boundary (it can see the Windows user's drives by default).
    if (!isWindowsHost()) return { error: 'WSL backend is Windows-only; refusing to run unsandboxed', sandbox: 'none' };
    if (!isWslAvailable()) return { error: 'WSL distro "' + wslDistro() + '" is not available; refusing to run unsandboxed', sandbox: 'none' };
    const projectRoot = opts.projectRoot || process.cwd();
    if (!fs.existsSync(projectRoot)) return { error: 'project root does not exist: ' + projectRoot, sandbox: mode };
    return { mode, runtime: 'wsl', distro: wslDistro(), projectRoot, image: null, security: 'compatibility' };
  }

  const runtime = detectRuntime();
    if (!runtime) return { error: 'no container runtime available; refusing to run unsandboxed', sandbox: 'none' };
    const image = sandboxImage();
    if (!imageAvailable(runtime, image)) return { error: 'sandbox image not available: ' + image + '; refusing to run unsandboxed', sandbox: 'none' };
    const projectRoot = opts.projectRoot || process.cwd();
    if (!fs.existsSync(projectRoot)) return { error: 'project root does not exist: ' + projectRoot, sandbox: mode };
    return { mode, runtime, image, projectRoot };
}

function containerArgs(p, command) {
  const args = [
    'run', '-i', '--rm', '--init',
    '--network', 'none',
    '--read-only',
    '--tmpfs', '/tmp:rw,size=512m',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', '512',
    '--memory', process.env.QUARSCOPE_SANDBOX_MEMORY || '2g',
    '--cpus', process.env.QUARSCOPE_SANDBOX_CPUS || '2',
    '--workdir', '/workspace',
    '--mount', 'type=bind,src=' + toDockerPath(p.projectRoot) + ',dst=/workspace',
    '--env', 'HOME=/tmp',
    '--env', 'TMPDIR=/tmp',
    '--env', 'LANG=C.UTF-8',
  ];
  if (p.runtime === 'docker') args.push('--pull=never');
  if (process.platform !== 'win32' && process.getuid) args.push('--user', process.getuid() + ':' + process.getgid());
  args.push(p.image, ...command);
  return args;
}

function runContainer(p, args, opts, stdin) {
  const timeout = Math.min(opts.timeout || DEFAULT_TIMEOUT, 300000);
  const started = Date.now();
  // A named container so a timeout can actually stop it: killing the docker
  // CLI process leaves the container running otherwise.
  const containerName = 'quarscope-' + process.pid + '-' + Math.random().toString(36).slice(2, 8);
  args = args.slice();
  const imageIdx = args.indexOf(p.image);
  if (imageIdx > 0) args.splice(imageIdx, 0, '--name', containerName);
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(p.runtime, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ ok: false, error: String(e.message || e), sandbox: p.mode, runtime: p.runtime, durationMs: Date.now() - started });
      return;
    }

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    if (stdin != null) child.stdin.end(stdin);
    else child.stdin.end();

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch (e) {}
      try {
        const { spawnSync } = require('child_process');
        spawnSync(p.runtime, ['rm', '-f', containerName], { stdio: 'ignore', timeout: 10000, windowsHide: true });
      } catch (e) {}
      resolve({
        ok: false,
        output: (stdout + (stderr ? '\n' + stderr : '')).slice(0, MAX_OUTPUT),
        error: 'sandbox timeout after ' + timeout + 'ms',
        exitCode: null,
        sandbox: p.mode,
        runtime: p.runtime,
        durationMs: Date.now() - started,
      });
    }, timeout);

    child.on('close', (code) => {
      clearTimeout(timer);
      const output = (stdout + (stderr ? '\n' + stderr : '')).slice(0, MAX_OUTPUT);
      resolve({
        ok: code === 0,
        output,
        exitCode: code,
        sandbox: p.mode,
        runtime: p.runtime,
        durationMs: Date.now() - started,
      });
    });

    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        error: String(e.message || e),
        output: (stdout + (stderr ? '\n' + stderr : '')).slice(0, MAX_OUTPUT),
        sandbox: p.mode,
        runtime: p.runtime,
        durationMs: Date.now() - started,
      });
    });
  });
}

function runWsl(p, command, opts, stdin) {
  return runChild('wsl.exe', buildWslArgs(p, command), Object.assign({}, opts, { __sandbox: 'wsl', __runtime: 'wsl' }), stdin);
}

function runCommand(command, opts) {
  opts = opts || {};
  const p = prepareContainer(opts);
  if (p.error) return { ok: false, error: p.error, sandbox: p.sandbox };
  if (typeof command !== 'string' || command.includes('\0')) return { ok: false, error: 'command must be a string without NUL bytes', sandbox: p.mode };
  if (p.mode === 'wsl') {
    // Kill wsl.exe alone leaves the Linux process tree running; wrap the
    // command in coreutils timeout so it stops itself too.
    const secs = Math.max(1, Math.ceil(Math.min(opts.timeout || DEFAULT_TIMEOUT, 300000) / 1000));
    return runWsl(p, ['timeout', '-k', '5', String(secs), '/bin/sh', '-c', command], opts, null);
  }
  return runContainer(p, containerArgs(p, ['/bin/sh', '-c', command]), opts, null);
}

function runPython(code, opts) {
  opts = opts || {};
  const p = prepareContainer(opts);
  if (p.error) return { ok: false, error: p.error, sandbox: p.sandbox };
  if (typeof code !== 'string' || code.includes('\0')) return { ok: false, error: 'code must be a string without NUL bytes', sandbox: p.mode };
  if (p.mode === 'wsl') {
    const secs = Math.max(1, Math.ceil(Math.min(opts.timeout || DEFAULT_TIMEOUT, 300000) / 1000));
    return runWsl(p, ['timeout', '-k', '5', String(secs), 'python3', '-'], opts, code);
  }
  return runContainer(p, containerArgs(p, ['python3', '-']), opts, code);
}

function autoEnabled() {
  try { return resolveMode({ sandbox: true }) === 'container'; } catch (e) { return false; }
}

function isAvailable() {
  const runtime = detectRuntime();
  return {
    runtime,
    wsl: isWindowsHost() ? isWslAvailable() : false,
    wslDistro: wslDistro(),
    available: Boolean(runtime),
    image: process.env.QUARSCOPE_SANDBOX_IMAGE || DEFAULT_IMAGE,
  };
}

module.exports = { resolveMode, runCommand, runPython, prepareContainer, containerArgs, detectRuntime, isAvailable, isWslAvailable, toWslPath, buildWslArgs, runWsl, DEFAULT_IMAGE, autoEnabled };
