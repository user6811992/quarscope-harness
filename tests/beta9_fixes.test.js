const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync, execSync } = require('child_process');
const http = require('http');

process.env.QUARSCOPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-beta9-data-'));
const rb = require('../src/rollback');
const security = require('../src/core/security');
const coding = require('../src/tools/coding');
const toolArgs = require('../src/tool_args');
const { formatPreview } = require('../src/agent/tool_output');
const backends = require('../src/backends');
const { runAgent } = require('../src/agent/run');
const { projectRootPath } = require('../src/core/project_root');

const root = path.join(__dirname, '..');
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const cleanup = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} };

test('safePath rejects root targets and junction escapes', () => {
  const dir = tmp('qs-safe-');
  const outside = tmp('qs-out-');
  const link = path.join(dir, 'linkout');
  let linked = false;
  try {
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET');
    try {
      fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
      linked = true;
    } catch (e) { /* symlink creation needs privileges on some Windows setups */ }
    assert.throws(() => security.safePath(dir, '.', { allowRoot: false }), /project root/);
    assert.throws(() => security.safePath(dir, undefined, { allowRoot: false }), /project root/);
    assert.strictEqual(security.safePath(dir, 'inside.txt', { allowRoot: false }), path.join(dir, 'inside.txt'));
    if (linked) {
      assert.throws(() => security.safePath(dir, 'linkout/secret.txt'), /link target outside|traversal/);
      assert.throws(() => security.safePath(dir, 'linkout/new.txt'), /link target outside|traversal/);
      assert.throws(() => security.safePath(dir, 'linkout', { allowRoot: false }), /link target outside|traversal/);
      assert.strictEqual(security.safePath(dir, 'linkout', { allowRoot: false, allowFinalSymlink: true }), path.join(dir, 'linkout'));
    }
  } finally {
    if (linked) { try { fs.unlinkSync(link); } catch (e) {} }
    cleanup(dir);
    cleanup(outside);
  }
});

test('safePath works with Windows 8.3 short paths', async () => {
  if (process.platform !== 'win32') return;
  const dir = tmp('qs-short-');
  try {
    let short = dir;
    try {
      short = execSync('for %I in ("' + dir + '") do @echo %~sI', { encoding: 'utf8' }).trim();
    } catch (e) { /* 8.3 may be disabled; the canonical path test still runs */ }
    const r = await coding.execCodingTool('write_file', { path: 'short.txt', content: 'ok' }, short);
    assert.strictEqual(r.ok, true, r.output);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'short.txt'), 'utf8'), 'ok');
  } finally { cleanup(dir); }
});

test('delete_file refuses missing and root paths, and link escapes', async () => {
  const dir = tmp('qs-del-');
  const outside = tmp('qs-delout-');
  const link = path.join(dir, 'linkout');
  let linked = false;
  try {
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'keep');
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET');
    try {
      fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
      linked = true;
    } catch (e) {}
    await assert.rejects(() => coding.execCodingTool('delete_file', {}, dir), /path is required|project root/);
    await assert.rejects(() => coding.execCodingTool('delete_file', { path: '.' }, dir), /project root/);
    assert.ok(fs.existsSync(path.join(dir, 'keep.txt')));
    if (linked) {
      await assert.rejects(() => coding.execCodingTool('read_file', { path: 'linkout/secret.txt' }, dir), /link target outside|traversal/);
      await assert.rejects(() => coding.execCodingTool('write_file', { path: 'linkout/evil.txt', content: 'OWNED' }, dir), /link target outside|traversal/);
      assert.strictEqual(fs.existsSync(path.join(outside, 'evil.txt')), false);
      const searched = await coding.execCodingTool('search_files', { pattern: 'SECRET', path: '.' }, dir);
      assert.doesNotMatch(String(searched.output), /SECRET/);
      const delLink = await coding.execCodingTool('delete_file', { path: 'linkout' }, dir);
      assert.strictEqual(delLink.ok, true, delLink.output);
      assert.strictEqual(fs.existsSync(link), false);
      assert.strictEqual(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), 'SECRET');
    }
    const r = await coding.execCodingTool('delete_file', { path: 'keep.txt' }, dir);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(fs.existsSync(path.join(dir, 'keep.txt')), false);
  } finally {
    if (linked) { try { fs.unlinkSync(link); } catch (e) {} }
    cleanup(dir);
    cleanup(outside);
  }
});

test('rollback restores a deleted directory tree', () => {
  const dir = tmp('qs-rbdir-');
  try {
    fs.mkdirSync(path.join(dir, 'deleteme', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'deleteme', 'a.txt'), 'A');
    fs.writeFileSync(path.join(dir, 'deleteme', 'sub', 'b.txt'), 'B');
    const id = rb.snapshotFile('deleteme', dir);
    fs.rmSync(path.join(dir, 'deleteme'), { recursive: true, force: true });
    const r = rb.restore(id);
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(r.kind, 'dir');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'deleteme', 'a.txt'), 'utf8'), 'A');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'deleteme', 'sub', 'b.txt'), 'utf8'), 'B');
    assert.strictEqual(rb.get(id), null);
  } finally { cleanup(dir); }
});

test('projectRootPath honors QUARSCOPE_PROJECT_ROOT', () => {
  const old = process.env.QUARSCOPE_PROJECT_ROOT;
  const dir = tmp('qs-root-');
  try {
    process.env.QUARSCOPE_PROJECT_ROOT = dir;
    assert.strictEqual(projectRootPath(), path.resolve(dir));
  } finally {
    if (old === undefined) delete process.env.QUARSCOPE_PROJECT_ROOT;
    else process.env.QUARSCOPE_PROJECT_ROOT = old;
    cleanup(dir);
  }
});

test('mcp_server tools honor QUARSCOPE_PROJECT_ROOT', async () => {
  const old = process.env.QUARSCOPE_PROJECT_ROOT;
  const dir = tmp('qs-mcp-root-');
  try {
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'MCP_ROOT');
    process.env.QUARSCOPE_PROJECT_ROOT = dir;
    const r = await require('../src/mcp_server').callTool('read_file', { path: 'keep.txt' });
    assert.match(JSON.stringify(r), /MCP_ROOT/);
  } finally {
    if (old === undefined) delete process.env.QUARSCOPE_PROJECT_ROOT;
    else process.env.QUARSCOPE_PROJECT_ROOT = old;
    cleanup(dir);
  }
});

test('rollback restores a junction instead of replacing it with a file', async () => {
  const dir = tmp('qs-rblink-');
  const target = path.join(dir, 'jtarget');
  const link = path.join(dir, 'jlink');
  let linked = false;
  try {
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, 'keep.txt'), 'KEEP');
    try {
      fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
      linked = true;
    } catch (e) { return; }
    const id = rb.snapshotFile('jlink', dir);
    const del = await coding.execCodingTool('delete_file', { path: 'jlink' }, dir);
    assert.strictEqual(del.ok, true, del.output);
    assert.strictEqual(fs.existsSync(link), false);
    assert.strictEqual(fs.readFileSync(path.join(target, 'keep.txt'), 'utf8'), 'KEEP');
    const restored = rb.restore(id);
    assert.strictEqual(restored.ok, true, restored.error);
    assert.strictEqual(fs.lstatSync(link).isSymbolicLink(), true);
    assert.strictEqual(fs.readFileSync(path.join(link, 'keep.txt'), 'utf8'), 'KEEP');
    await assert.rejects(() => coding.execCodingTool('write_file', { path: 'jlink', content: 'X' }, dir), /symlink/);
  } finally {
    if (linked) { try { fs.unlinkSync(link); } catch (e) {} }
    cleanup(dir);
  }
});

test('profiler report works before the first run', () => {
  const profiler = require('../src/profiler');
  profiler.reset();
  const r = profiler.report();
  assert.strictEqual(r.toolCalls, 0);
  assert.strictEqual(r.iterations, 0);
  assert.deepStrictEqual(r.tools, []);
});

test('rollback restores an outside-target junction by recreating only the link', async () => {
  const dir = tmp('qs-rblink-out-');
  const outside = tmp('qs-rblink-outside-');
  const link = path.join(dir, 'jlink');
  let linked = false;
  try {
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'OUTSIDE-SECRET');
    try {
      fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
      linked = true;
    } catch (e) { return; }
    const id = rb.snapshotFile('jlink', dir);
    const del = await coding.execCodingTool('delete_file', { path: 'jlink' }, dir);
    assert.strictEqual(del.ok, true, del.output);
    assert.strictEqual(fs.existsSync(link), false);
    const restored = rb.restore(id);
    assert.strictEqual(restored.ok, true, restored.error);
    assert.strictEqual(fs.lstatSync(link).isSymbolicLink(), true);
    assert.strictEqual(fs.readFileSync(path.join(link, 'secret.txt'), 'utf8'), 'OUTSIDE-SECRET');
  } finally {
    if (linked) { try { fs.unlinkSync(link); } catch (e) {} }
    cleanup(dir);
    cleanup(outside);
  }
});

test('tool argument parsing rejects malformed JSON', () => {
  assert.match(toolArgs.parse('{not json').error, /JSON|Unexpected|Expected/i);
  assert.match(toolArgs.parse('[]').error, /object/i);
  assert.deepStrictEqual(toolArgs.parse('{"path":"x"}').args, { path: 'x' });
  assert.strictEqual(toolArgs.normalize('list_files', {}).path, '.');
});

test('tool previews are never silently truncated', () => {
  const plain = formatPreview('x'.repeat(100), 10, 0);
  assert.match(plain, /truncated/i);
  assert.match(plain, /100/);
  const compressed = formatPreview('x'.repeat(100), 10, 20);
  assert.match(compressed, /truncated from 100/);
  assert.strictEqual(formatPreview('short', 10, 0), 'short');
});

test('harness_generator require is side-effect free and template mode works', () => {
  const quiet = spawnSync(process.execPath, ['-e', "require('./src/harness_generator.js')"], { cwd: root, encoding: 'utf8' });
  assert.strictEqual(quiet.status, 0, quiet.stderr);
  assert.strictEqual(quiet.stdout.trim(), '');

  const dir = tmp('qs-gen-');
  try {
    const run = spawnSync(process.execPath, [path.join(root, 'src', 'harness_generator.js'), '--template', 'research'], { cwd: dir, encoding: 'utf8' });
    assert.strictEqual(run.status, 0, run.stderr);
    const out = path.join(dir, 'generated', 'research-harness-spec');
    assert.ok(fs.existsSync(path.join(out, 'tools.js')));
    assert.ok(fs.existsSync(path.join(out, 'config.json')));
    assert.ok(fs.existsSync(path.join(out, 'session-config.js')));
    const cfg = JSON.parse(fs.readFileSync(path.join(out, 'config.json'), 'utf8'));
    assert.ok(Array.isArray(cfg.safety.deniedTools));
    assert.strictEqual(cfg.safety.deniedTool, undefined);
  } finally { cleanup(dir); }

  const bad = spawnSync(process.execPath, [path.join(root, 'src', 'harness_generator.js'), '--template', 'nope'], { cwd: root, encoding: 'utf8' });
  assert.strictEqual(bad.status, 1);
});

test('run_python executes code when Python is available', async (t) => {
  const py = spawnSync('python', ['--version'], { encoding: 'utf8' });
  if (py.error || py.status !== 0) { t.skip('python not available'); return; }
  const dir = tmp('qs-py-');
  try {
    const r = await coding.execCodingTool('run_python', { code: 'print(6*7)' }, dir);
    assert.strictEqual(r.ok, true, r.output);
    assert.match(r.output, /42/);
  } finally { cleanup(dir); }
});

test('malformed and root delete calls never run', async () => {
  const orig = backends.backendChat;
  const dir = tmp('qs-run-del-');
  try {
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'keep');
    for (const [label, raw] of [['malformed', '{not json'], ['root', JSON.stringify({ path: '.' })]]) {
      let calls = 0;
      const approvals = [];
      backends.backendChat = async () => {
        calls += 1;
        if (calls === 1) return { data: { message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'delete_file', arguments: raw } }] } } };
        return { data: { message: { content: 'done' } } };
      };
      const res = await runAgent({
        model: 'test', messages: [{ role: 'user', content: 'delete it' }], projectRoot: dir,
        autoApprove: false, includeCoding: true, maxIterations: 2,
        approvalHandler: async (name) => { approvals.push(name); return true; },
      });
      assert.ok(fs.existsSync(path.join(dir, 'keep.txt')), label + ' delete must not run');
      assert.strictEqual(approvals.length, 0, label + ' must not ask for approval');
      assert.match(JSON.stringify(res.toolLog), label === 'malformed' ? /invalid tool arguments/ : /invalid path/);
    }
  } finally { backends.backendChat = orig; cleanup(dir); }
});

test('approved writes record a successful internal rollback entry', async () => {
  const orig = backends.backendChat;
  const dir = tmp('qs-run-write-');
  try {
    let calls = 0;
    backends.backendChat = async () => {
      calls += 1;
      if (calls === 1) return { data: { message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'made.txt', content: 'x' }) } }] } } };
      return { data: { message: { content: 'done' } } };
    };
    const res = await runAgent({
      model: 'test', messages: [{ role: 'user', content: 'write it' }], projectRoot: dir,
      autoApprove: false, includeCoding: true, rollback: true, maxIterations: 2,
      approvalHandler: async () => true,
    });
    assert.strictEqual(fs.readFileSync(path.join(dir, 'made.txt'), 'utf8'), 'x');
    const entry = (res.toolLog || []).find((t) => t.name === '__rollback__');
    assert.ok(entry, 'rollback entry recorded');
    assert.strictEqual(entry.ok, true);
  } finally { backends.backendChat = orig; cleanup(dir); }
});

test('full-auto denies destructive run_command unless allowDestructive', async () => {
  const orig = backends.backendChat;
  const dir = tmp('qs-strict-dest-');
  try {
    spawnSync('git', ['init', '-q', dir], { stdio: 'ignore' });
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'keep');
    let calls = 0;
    backends.backendChat = async () => {
      calls += 1;
      if (calls === 1) return { data: { message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command: 'git add keep.txt' }) } }] } } };
      return { data: { message: { content: 'done' } } };
    };
    const res = await runAgent({
      model: 'test', messages: [{ role: 'user', content: 'stage it' }], projectRoot: dir,
      approvalMode: 'full-auto', autoApprove: false, allowDestructive: false,
      includeCoding: true, maxIterations: 2, onEvent: () => {},
    });
    assert.match(JSON.stringify(res.toolLog), /denied/);
    assert.equal(spawnSync('git', ['-C', dir, 'ls-files', '--', 'keep.txt']).stdout, '');
  } finally { backends.backendChat = orig; cleanup(dir); }
});

test('full-auto with allowDestructive executes the destructive command', async () => {
  const orig = backends.backendChat;
  const dir = tmp('qs-strict-allow-');
  try {
    spawnSync('git', ['init', '-q', dir], { stdio: 'ignore' });
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'keep');
    let calls = 0;
    backends.backendChat = async () => {
      calls += 1;
      if (calls === 1) return { data: { message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command: 'git add keep.txt' }) } }] } } };
      return { data: { message: { content: 'done' } } };
    };
    const res = await runAgent({
      model: 'test', messages: [{ role: 'user', content: 'stage it' }], projectRoot: dir,
      approvalMode: 'full-auto', autoApprove: false, allowDestructive: true,
      includeCoding: true, maxIterations: 2, onEvent: () => {},
    });
    assert.ok(res.toolLog.some((t) => t.name === 'run_command' && !(t.denied === true)), 'run_command should execute');
    assert.equal(spawnSync('git', ['-C', dir, 'ls-files', '--', 'keep.txt']).stdout.toString().trim(), 'keep.txt');
  } finally { backends.backendChat = orig; cleanup(dir); }
});

test('large tool output gets a truncation marker', async () => {
  const orig = backends.backendChat;
  const oldLimit = process.env.QUARSCOPE_TOOL_OUTPUT_CHARS;
  const dir = tmp('qs-run-big-');
  process.env.QUARSCOPE_TOOL_OUTPUT_CHARS = '100';
  try {
    fs.writeFileSync(path.join(dir, 'big.txt'), 'X'.repeat(10000));
    let calls = 0;
    backends.backendChat = async () => {
      calls += 1;
      if (calls === 1) return { data: { message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'big.txt' }) } }] } } };
      return { data: { message: { content: 'done' } } };
    };
    const res = await runAgent({ model: 'test', messages: [{ role: 'user', content: 'read it' }], projectRoot: dir, includeCoding: true, maxIterations: 2, onEvent: () => {} });
    const entry = (res.toolLog || []).find((t) => t.name === 'read_file');
    assert.ok(entry);
    assert.match(String(entry.resultPreview), /truncated/i);
    assert.match(String(entry.resultPreview), /10000/);
  } finally {
    backends.backendChat = orig;
    if (oldLimit === undefined) delete process.env.QUARSCOPE_TOOL_OUTPUT_CHARS;
    else process.env.QUARSCOPE_TOOL_OUTPUT_CHARS = oldLimit;
    cleanup(dir);
  }
});

test('headless --json resolves a closed-stdin approval', { timeout: 30000 }, async () => {
  const dir = tmp('qs-headless-');
  const data = tmp('qs-headless-data-');
  let calls = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.url.includes('/models')) {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'test', object: 'model' }] }));
        return;
      }
      calls += 1;
      res.setHeader('Content-Type', 'text/event-stream');
      const send = (obj) => res.write('data: ' + JSON.stringify(obj) + '\n\n');
      if (calls === 1) {
        send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'headless.txt', content: 'x' }) } }] } }] });
        send({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
      } else {
        send({ choices: [{ index: 0, delta: { content: 'done' } }] });
        send({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 1 } });
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const child = spawn(process.execPath, [path.join(root, 'src', 'index.js'), '--json', 'write headless.txt'], {
      cwd: dir,
      env: {
        ...process.env,
        QUARSCOPE_PROJECT_ROOT: dir,
        QUARSCOPE_DATA_DIR: data,
        BACKEND_TYPE: 'openai',
        BACKEND_URL: 'http://127.0.0.1:' + port + '/v1',
        QUARSCOPE_MODEL: 'test',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { try { child.kill(); } catch (e) {} reject(new Error('headless child timed out')); }, 15000);
      child.on('close', (c) => { clearTimeout(timer); resolve(c); });
    });
    assert.strictEqual(code, 0, err);
    const result = JSON.parse(out.trim().split('\n').pop());
    assert.strictEqual(fs.existsSync(path.join(dir, 'headless.txt')), false);
    assert.match(JSON.stringify(result.toolLog), /BLOCKED \(approval denied\)/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    cleanup(dir);
    cleanup(data);
  }
});

test('beta.9 packaging and UI fixes are wired', () => {
  const pkg = require('../package.json');
  assert.ok(pkg.files.includes('tests/'));
  assert.ok(pkg.files.includes('evals/'));
  const css = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');
  assert.match(css, /\.btn-secondary\s*\{[^}]*padding:[^}]*border:/s);
  const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  assert.match(app, /startsWith\('__'\)/);
  assert.match(app, /function Resizer/);
  assert.match(app, /resizer-nav/);
  assert.match(app, /resizer-dock/);
  assert.match(app, /resizer-pane2/);
  assert.match(css, /--navrail-w/);
  assert.match(css, /--dock-w/);
  assert.match(css, /--pane2-w/);
  const run = fs.readFileSync(path.join(root, 'src', 'agent', 'run.js'), 'utf8');
  assert.match(run, /invalid tool arguments/);
  assert.match(run, /ok: true \}\);/);
  const index = fs.readFileSync(path.join(root, 'src', 'index.js'), 'utf8');
  assert.match(index, /QUARSCOPE_PROJECT_ROOT\)\s*roots\.push/);
  assert.match(index, /rl\.on\('close'/);
  assert.match(index, /projectRootPath/);
  const mcpServer = fs.readFileSync(path.join(root, 'src', 'mcp_server.js'), 'utf8');
  assert.match(mcpServer, /projectRootPath\(\)/);
  const installer = fs.readFileSync(path.join(root, 'packaging', 'windows', 'installer.iss'), 'utf8');
  assert.match(installer, /check-node\.js/);
  for (const f of ['channels.js', 'a2a.js', 'brain_sandbox.js', 'benchmarks_real.js', 'pairing.js', 'github_webhooks.js', 'slack_gateway.js', 'pr_review.js', 'scheduled_tasks.js', 'cheapest_model.js', 'memory_extract.js', 'model_probes.js', 'skill_factory.js', 'squeeze.js', 'yaml_eval.js', 'ci_resolver.js']) {
    assert.match(fs.readFileSync(path.join(root, 'src', f), 'utf8'), /projectRootPath/);
  }
  assert.match(index, /const sid = 'proxy_'/);
});
