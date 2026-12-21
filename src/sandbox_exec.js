// src/sandbox_exec.js
// Container execution for run_command. The default posture is fail-closed:
// if no runtime/image is available, the command is denied rather than run on
// the host. QUARSCOPE_SANDBOX=restricted is an explicit, non-security fallback
// that uses the old no-shell/minimal-env path.
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const DEFAULT_IMAGE = process.env.QUARSCOPE_SANDBOX_IMAGE || 'node:24.24.0-bookworm-slim';
const DEFAULT_TIMEOUT = 60000;
const MAX_OUTPUT = 20000;
const MODES = new Set(['off', 'restricted', 'container', 'auto']);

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

function resolveMode(opts) {
  const requested = process.env.QUARSCOPE_SANDBOX || (opts && opts.sandbox ? 'auto' : 'off');
  if (!MODES.has(requested)) return 'invalid';
  if (requested === 'off') return 'off';
  if (requested === 'restricted') return 'restricted';
  if (requested === 'container') return 'container';
  // auto: container when a runtime exists; otherwise fail closed.
  return detectRuntime() ? 'container' : 'none';
}

function toDockerPath(p) {
  let s = String(p || '').replace(/\\/g, '/');
  if (/^\/[a-z]\//i.test(s)) s = s.replace(/^\/([a-z])\//i, '$1:');
  return s;
}

function runCommand(command, opts) {
  opts = opts || {};
  const mode = resolveMode(opts);
  if (mode === 'off') return { ok: false, error: 'sandbox is off', sandbox: 'off' };
  if (mode === 'restricted') return { ok: false, error: 'restricted mode is handled by the caller', sandbox: 'restricted' };
  if (mode === 'none') return { ok: false, error: 'no container runtime available; refusing to run unsandboxed', sandbox: 'none' };
  if (mode === 'invalid') return { ok: false, error: 'invalid QUARSCOPE_SANDBOX value', sandbox: 'none' };

  const runtime = detectRuntime();
  if (!runtime) return { ok: false, error: 'no container runtime available; refusing to run unsandboxed', sandbox: 'none' };
  if (typeof command !== 'string' || command.includes('\0')) return { ok: false, error: 'command must be a string without NUL bytes', sandbox: mode };
  const projectRoot = opts.projectRoot || process.cwd();
  if (!fs.existsSync(projectRoot)) return { ok: false, error: 'project root does not exist: ' + projectRoot, sandbox: mode };

  const image = process.env.QUARSCOPE_SANDBOX_IMAGE || DEFAULT_IMAGE;
  const args = [
    'run', '--rm', '--init',
    '--network', 'none',
    '--read-only',
    '--tmpfs', '/tmp:rw,size=512m',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', '512',
    '--memory', process.env.QUARSCOPE_SANDBOX_MEMORY || '2g',
    '--cpus', process.env.QUARSCOPE_SANDBOX_CPUS || '2',
    '--workdir', '/workspace',
    '--mount', 'type=bind,src=' + toDockerPath(projectRoot) + ',dst=/workspace',
    '--env', 'HOME=/tmp',
    '--env', 'TMPDIR=/tmp',
    '--env', 'LANG=C.UTF-8',
  ];
  if (runtime === 'docker') args.push('--pull=never');
  if (process.platform !== 'win32' && process.getuid) args.push('--user', process.getuid() + ':' + process.getgid());
  args.push(image, '/bin/sh', '-c', command);

  const timeout = Math.min(opts.timeout || DEFAULT_TIMEOUT, 300000);
  const started = Date.now();
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(runtime, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ ok: false, error: String(e.message || e), sandbox: mode, runtime: runtime || null, durationMs: Date.now() - started });
      return;
    }

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch (e) {}
      resolve({
        ok: false,
        output: (stdout + (stderr ? '\n' + stderr : '')).slice(0, MAX_OUTPUT),
        error: 'sandbox timeout after ' + timeout + 'ms',
        exitCode: null,
        sandbox: mode,
        runtime,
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
        sandbox: mode,
        runtime,
        durationMs: Date.now() - started,
      });
    });

    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        error: String(e.message || e),
        output: (stdout + (stderr ? '\n' + stderr : '')).slice(0, MAX_OUTPUT),
        sandbox: mode,
        runtime,
        durationMs: Date.now() - started,
      });
    });
  });
}

function isAvailable() {
  const runtime = detectRuntime();
  return {
    runtime,
    available: Boolean(runtime),
    image: process.env.QUARSCOPE_SANDBOX_IMAGE || DEFAULT_IMAGE,
  };
}

module.exports = { resolveMode, runCommand, detectRuntime, isAvailable, DEFAULT_IMAGE };