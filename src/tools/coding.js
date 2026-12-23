// src/tools/coding.js
const fs = require('fs');
const path = require('path');
const security = require('../core/security');
const packageGuard = require('../package_guard');
const sandboxExec = require('../sandbox_exec');
const auditGate = require('../audit_gate');
const isDangerousCmd = security.isDangerousCmd;

function targetPath(projectRoot, p, opts) {
  if (typeof p !== 'string' || !p.trim()) throw new Error('path is required');
  const resolved = security.safePath(projectRoot, p, Object.assign({ allowRoot: false }, opts || {}));
  // Harness state (sessions, endpoints, vault, rollback snapshots) is not a
  // model-visible file, even when it lives under the project root.
  const dataDir = require('../core/config').DATA_DIR;
  if (security.isInside(security.realpathLoose(dataDir), security.realpathLoose(resolved))) throw new Error('path is inside the harness data directory');
  return resolved;
}

// Classic catastrophic-backtracking shape: a quantified group whose body is
// itself quantified, e.g. (a+)+ or (\w+\s?)*. Heuristic, not a proof, but it
// keeps a model-supplied search regex from freezing the event loop.
function riskyRegex(src) {
  return /\([^()]*[*+][^()]*\)\s*[*+]/.test(String(src || '')) || /\([^()]*\{\d+,?\d*\}[^()]*\)\s*[*+{]/.test(String(src || ''));
}

function pathOpts(opts, extra) {
  return Object.assign({ extraRoots: opts && opts.allowedRoots }, extra || {});
}

// Commands run by the model do not need the harness's own credentials, and
// `echo %QUARSCOPE_TOKEN%` / `env` would otherwise print them. --allow-shell is
// the explicit trusted mode and keeps the full environment.
function sanitizedEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|CREDENTIAL|PRIVATE_KEY|VAULT|PASSPHRASE|COOKIE|SESSION)/i.test(k)) continue;
    env[k] = v;
  }
  return env;
}

// cmd.exe expands %NAME% before parsing separators, so a variable value like
// "A&B" becomes a second command. Only expansions that name a real variable
// are risky; format strings such as `git log --format=%h` are not.
const CMD_PSEUDO_VARS = new Set(['CD', 'DATE', 'TIME', 'RANDOM', 'ERRORLEVEL', 'CMDEXTVERSION', 'CMDCMDLINE', '__CD__', '__APPDIR__', '__PROMPT__']);
function hasRiskyCmdExpansion(cmd, env) {
  const names = new Set(Object.keys(env || {}).map((k) => k.toUpperCase()));
  const re = /%([^%\r\n]*)%/g;
  let m;
  while ((m = re.exec(String(cmd)))) {
    // %VAR:~0,999% and friends: cmd expands the base variable, then applies
    // substring/replace modifiers, so compare only the base name.
    const name = m[1].toUpperCase().split(':')[0];
    if (names.has(name) || CMD_PSEUDO_VARS.has(name)) return true;
  }
  return false;
}

async function auditBlock(projectRoot, opts) {
  if (!auditGate.isEnabled({ enforce: opts.auditEnforce })) return null;
  const gate = await auditGate.checkProject(projectRoot, {
    enforce: opts.auditEnforce !== false,
    failOn: opts.auditFailOn || process.env.QUARSCOPE_AUDIT_FAIL_ON || 'high',
    auditProject: opts.auditProject,
  });
  if (gate.ok) return null;
  const details = (gate.blocking || []).slice(0, 5).map(auditGate.describeFinding).join('; ');
  return {
    ok: false,
    output: 'BLOCKED (audit): ' + (gate.error || (details ? 'findings: ' + details : 'vulnerabilities at or above ' + gate.failOn)) +
      (gate.root ? ' [' + gate.root + ']' : ''),
  };
}

async function execCodingTool(name, args, projectRoot, opts) {
  opts = opts || {};
  const offline = (opts.offline !== undefined) ? opts.offline : require('../core/config').isOffline();
  const sandbox = !!opts.sandbox;
  const sandboxMode = sandboxExec.resolveMode({ sandbox });
  const a = args || {};
  if (typeof a.path === 'string' && a.path) a.path = require('../fs_robust').normalizePath(a.path);
  switch (name) {
    case 'list_files': {
      const dir = security.safePath(projectRoot, a.path || '.', pathOpts(opts));
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
      catch (e) { return { ok: false, output: 'cannot read directory: ' + (e.message || e) }; }
      const out = entries.map((e) => (e.isDirectory() ? e.name + '/' : e.name)).join('\n');
      return { ok: true, output: out || '(empty)' };
    }
    case 'read_file': {
      const p = targetPath(projectRoot, a.path, pathOpts(opts));
      let st, buf;
      try {
        st = fs.statSync(p);
        if (!st.isFile()) return { ok: false, output: 'cannot read file: not a file' };
        if (st.size > 2 * 1024 * 1024) return { ok: false, output: 'file too large (>2MB)' };
        buf = security.readFileInside(p, [projectRoot].concat((opts && opts.allowedRoots) || []));
      } catch (e) { return { ok: false, output: 'cannot read file: ' + (e.message || e) }; }
      if (buf.includes(0)) return { ok: false, output: 'binary file (' + st.size + ' bytes)' };
      const content = buf.toString('utf8');
      const max = a.maxBytes || 200000;
      return { ok: true, output: content.slice(0, max) };
    }
    case 'write_file': {
      const p = targetPath(projectRoot, a.path, pathOpts(opts, { rejectFinalSymlink: true }));
      security.mkdirInside(path.dirname(p), [projectRoot].concat((opts && opts.allowedRoots) || []));
      security.writeFileInside(p, [projectRoot].concat((opts && opts.allowedRoots) || []), a.content == null ? '' : String(a.content));
      return { ok: true, output: 'written ' + a.path };
    }
    case 'delete_file': {
      const p = targetPath(projectRoot, a.path, pathOpts(opts, { allowFinalSymlink: true }));
      try {
        const st = fs.lstatSync(p);
        if (st.isSymbolicLink()) fs.unlinkSync(p);
        else if (st.isDirectory()) fs.rmSync(p, { recursive: true, force: true });
        else fs.unlinkSync(p);
      } catch (e) { return { ok: false, output: 'delete failed: ' + (e.message || e) }; }
      return { ok: true, output: 'deleted ' + a.path };
    }
    case 'search_files': {
      const root = security.safePath(projectRoot, a.path || '.', pathOpts(opts));
      if (typeof a.pattern === 'string' && a.pattern.length > 500) return { ok: false, output: 'pattern too long' };
      if (riskyRegex(a.pattern)) return { ok: false, output: 'pattern rejected: nested quantifiers can cause catastrophic backtracking; simplify the regex' };
      try { new RegExp(a.pattern || '', a.flags || 'i'); }
      catch (e) { return { ok: false, output: 'invalid regex: ' + (e.message || e) }; }
      // Run in a worker so a slow-but-valid regex can be terminated on a deadline.
      const limit = Math.max(1, Math.min(Number(a.limit) || 100, 1000));
      const timeoutMs = Math.max(1000, Math.min(Number(a.timeoutMs) || 10000, 60000));
      const outcome = await new Promise((resolve) => {
        const { Worker } = require('worker_threads');
        let settled = false;
        const w = new Worker(path.join(__dirname, '..', 'search_worker.js'), {
          workerData: { root, pattern: a.pattern || '', flags: a.flags || 'i', limit, projectRoot, excludeDir: require('../core/config').DATA_DIR },
        });
        const done = (v) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          w.terminate().catch(() => {});
          resolve(v);
        };
        const timer = setTimeout(() => done({ ok: false, error: 'search timed out after ' + timeoutMs + 'ms (possible catastrophic regex)' }), timeoutMs);
        w.on('message', done);
        w.on('error', (e) => done({ ok: false, error: String((e && e.message) || e) }));
        w.on('exit', (code) => { if (!settled && code !== 0) done({ ok: false, error: 'search worker exited with ' + code }); });
      });
      if (!outcome.ok) return { ok: false, output: outcome.error };
      return { ok: true, output: (outcome.results || []).join('\n') || '(no matches)' };
    }
    case 'run_command': {
      const cmd = String(a.command == null ? '' : a.command);
            if (!cmd.trim()) return { ok: false, output: 'BLOCKED: empty command' };
            const auditBlocked = await auditBlock(projectRoot, opts);
            if (auditBlocked) return auditBlocked;
            if (opts.packageGuard !== false && process.env.QUARSCOPE_PACKAGE_GUARD !== 'off') {
        const guard = packageGuard.checkCommand(cmd);
        if (guard.decision === 'deny') return { ok: false, output: 'BLOCKED (package guard): ' + guard.reasons.join('; ') };
      }
      const cmdPolicy = require('../command_policy').evaluateCommand(cmd, {
        allowDestructive: opts.allowDestructive === true,
        allowedDestructive: opts.allowedDestructive || (process.env.QUARSCOPE_ALLOW_DESTRUCTIVE || '').split(',').map((s) => s.trim()).filter(Boolean),
      });
      if (!cmdPolicy.allowed) return { ok: false, output: 'BLOCKED (command policy): ' + cmdPolicy.reason };
      if (sandboxMode === 'wsl') return sandboxExec.runCommand(cmd, { projectRoot, timeout: a.timeout || 60000, signal: opts.signal, sandbox: 'wsl' });
      if (sandboxMode === 'container') return sandboxExec.runCommand(cmd, { projectRoot, timeout: a.timeout || 60000, signal: opts.signal });
      if (sandboxMode === 'none') return { ok: false, output: 'BLOCKED: sandbox unavailable; refusing to run unsandboxed (set QUARSCOPE_SANDBOX=off only if you accept host execution)' };
      if (sandboxMode === 'invalid') return { ok: false, output: 'BLOCKED: invalid QUARSCOPE_SANDBOX value' };
      const allowShell = !!opts.allowShell && sandboxMode === 'off';
      const childEnv = allowShell ? process.env : sanitizedEnv();
      if (!allowShell) {
        if (/[;&|`$()<>]/.test(cmd)) return { ok: false, output: 'BLOCKED: shell metacharacters not allowed' };
        // cmd.exe expands %VAR% before parsing separators, so a value like
        // "A&B" turns into a second command after this filter. Only the
        // explicit --allow-shell mode may use expansion.
        if (process.platform === 'win32' && hasRiskyCmdExpansion(cmd, childEnv)) return { ok: false, output: 'BLOCKED: cmd.exe variable expansion not allowed' };
        if (/[\r\n]/.test(cmd)) return { ok: false, output: 'BLOCKED: newlines not allowed' };
      }
      const parts = [];
      let cur = '', quote = null;
      for (let i = 0; i < cmd.length; i++) {
        const ch = cmd[i];
        if (quote) { if (ch === quote) quote = null; else cur += ch; }
        else if (ch === '"' || ch === "'") quote = ch;
        else if (/\s/.test(ch)) { if (cur) { parts.push(cur); cur = ''; } }
        else cur += ch;
      }
      if (cur) parts.push(cur);
      if (parts.length === 0) return { ok: false, output: 'BLOCKED: empty command' };
      const useShell = process.platform === 'win32' && sandboxMode === 'off';
      if (sandboxMode === 'restricted') {
        // Explicit non-security fallback: no shell, minimal env, strict timeout cap.
        return security.runProcess(parts[0], parts.slice(1), { cwd: projectRoot, timeout: Math.min(a.timeout || 30000, 30000), shell: false, env: childEnv, signal: opts.signal });
      }
      if (allowShell) {
        return security.runProcess(cmd, [], { cwd: projectRoot, timeout: a.timeout || 60000, shell: true, env: childEnv, signal: opts.signal });
      }
      if (useShell) return security.runProcess(require('../fs_robust').shellCompatible(cmd), [], { cwd: projectRoot, timeout: a.timeout || 60000, shell: true, env: childEnv, signal: opts.signal });
      return security.runProcess(parts[0], parts.slice(1), { cwd: projectRoot, timeout: a.timeout || 60000, shell: false, env: childEnv, signal: opts.signal });
    }
    case 'run_python': {
          const code = String(a.code || '');
          const auditBlocked = await auditBlock(projectRoot, opts);
          if (auditBlocked) return auditBlocked;
          if (sandboxMode === 'wsl') return sandboxExec.runPython(code, { projectRoot, timeout: a.timeout || 60000, signal: opts.signal, sandbox: 'wsl' });
          if (sandboxMode === 'container') return sandboxExec.runPython(code, { projectRoot, timeout: a.timeout || 60000, signal: opts.signal });
          if (sandboxMode !== 'off') return { ok: false, output: 'BLOCKED: run_python is not supported in the restricted sandbox; use QUARSCOPE_SANDBOX=off if you accept host execution' };
          if (!code.trim()) return { ok: false, output: 'BLOCKED: empty Python code' };
          const pyDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'harness-py-'));
          const tmp = path.join(pyDir, 'code.py');
      fs.writeFileSync(tmp, code, 'utf8');
      try {
        return await security.runProcess('python', [tmp], { cwd: projectRoot, timeout: a.timeout || 60000, signal: opts.signal, env: sanitizedEnv() });
      } finally {
        try { fs.rmSync(pyDir, { recursive: true, force: true }); } catch (e) {}
      }
    }
    default:
      return { ok: false, output: 'unknown tool: ' + name };
  }
}

const CODING_TOOLS = [
  { name: 'list_files', description: 'List files in a directory within the project root.', inputSchema: { type: 'object', properties: { path: { type: 'string' } } } },
  { name: 'read_file', description: 'Read a file within the project root.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxBytes: { type: 'number' } }, required: ['path'] } },
  { name: 'write_file', description: 'Write a file within the project root.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path'] } },
  { name: 'delete_file', description: 'Delete a file or directory within the project root.', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'search_files', description: 'Search file contents by regex within the project root.', inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' }, flags: { type: 'string' }, limit: { type: 'number' } }, required: ['pattern'] } },
  { name: 'run_command', description: 'Run a shell command (no shell metacharacters) in the project root. Install commands must use exact versions and pass the package guard; destructive commands require explicit approval. With a sandbox profile this runs in a Linux container with networking off by default.', inputSchema: { type: 'object', properties: { command: { type: 'string' }, timeout: { type: 'number' } }, required: ['command'] } },
  { name: 'run_python', description: 'Run Python code.', inputSchema: { type: 'object', properties: { code: { type: 'string' }, timeout: { type: 'number' } }, required: ['code'] } },
];

function codingToolsAsOpenai() {
  return CODING_TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
}

module.exports = { execCodingTool, codingToolsAsOpenai, CODING_TOOLS, isDangerousCmd };
