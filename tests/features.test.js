const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

test('MCP health and restart endpoints exist', () => {
  const src = read('src/index.js');
  assert.match(src, /'\/api\/mcp'/);
  assert.match(src, /'\/api\/mcp\/restart'/);
  assert.match(src, /alive:/);
});

test('collect endpoint is allowlisted and returns the digest', () => {
  const src = read('src/index.js');
  assert.match(src, /'\/api\/collect'/);
  assert.match(src, /assertAllowedPath\(target\)/);
  assert.match(src, /raw', 'digest\.md'/);
});

test('UI exposes MCP, collect, and tool arguments', () => {
  const app = read('public/app.js');
  assert.match(app, /label: 'MCP Servers'/);
  assert.match(app, /label: 'Collect Facts'/);
  assert.match(app, /class="tool-args"/);
  assert.match(app, /\/api\/collect/);
});

test('backup script covers artifacts outside the repo', () => {
  const src = read('scripts/backup.ps1');
  assert.match(src, /Compress-Archive/);
  assert.match(src, /'investigations'/);
  assert.match(src, /git.*bundle create/);
});

test('REPL Ctrl+C stops the active run before exiting', () => {
  const src = read('src/index.js');
  assert.match(src, /let replAbort = null/);
  assert.match(src, /rl\.on\('SIGINT'/);
  assert.match(src, /replAbort\.abort\(\)/);
});

test('skills are appended to the user message, not the system prompt', () => {
  const src = read('src/agent/run.js');
  assert.match(src, /msgs\[ui\] = Object\.assign/);
  assert.doesNotMatch(src, /msgs\[idx\] = Object\.assign\(\{\}, msgs\[idx\], \{ content: String\(msgs\[idx\]\.content/);
});

test('collector falls back to Rizin analysis when decompilation is unavailable', () => {
  const src = read('scripts/collect.js');
  assert.ok(src.includes('aaa; afl~?; afl'));
  assert.match(src, /Top functions by size/);
  const prompt = read('scripts/investigate.ps1');
  assert.match(prompt, /decompilation is unavailable/);
  assert.match(prompt, /pd N @ 0x/);
});

test('collector skips decompilation when the provider cannot', () => {
  const src = read('scripts/collect.js');
  assert.match(src, /skip entry: provider cannot decompile/);
  assert.match(src, /Ghidra on win32 handles PE\/DOS only/);
  assert.match(src, /canDecompile/);
});

test('collector picks a dependency probe per detected format', () => {
  const src = read('scripts/collect.js');
  assert.match(src, /inspect_elf_dependencies/);
  assert.match(src, /fmt === 'pe'/);
  assert.match(src, /fmt === 'elf'/);
  assert.match(src, /unsupported format/);
});

test('the investigation prompt uses valid REA argument shapes', () => {
  const src = read('scripts/investigate.ps1');
  assert.doesNotMatch(src, /rea_procedure_pseudo_code \{[^}]*max_output_bytes/);
  assert.match(src, /rea_procedure_pseudo_code \{"procedure":"0x\.\.\."\}/);
  assert.match(src, /rea_search_strings \{"pattern"/);
});

test('approved writes can be undone from the Files dock', () => {
  const src = read('src/index.js');
  assert.match(src, /rollback: true/);
  assert.match(src, /'\/api\/rollbacks'/);
  assert.match(src, /'\/api\/rollback'/);
  const app = read('public/app.js');
  assert.match(app, /async function undoWrite/);
  assert.match(app, /Recent writes/);
  assert.match(app, /body: JSON.stringify\(\{ id: rb\.id \}\)/);
});

test('progressive tools keep everyday tools available', () => {
  const src = read('src/agent/run.js');
  // Discovery may add tools, but these must never depend on the wording.
  assert.match(src, /'read_file', 'write_file', 'list_files'/);
  assert.match(src, /'todo_write', 'skill'/);
  assert.doesNotMatch(src, /\.slice\(0, progressiveTools\)/);
});

test('a model error does not silently strip every tool', () => {
  const src = read('src/agent/run.js');
  assert.match(src, /toolsRejected/);
  assert.doesNotMatch(src, /if \(tools && tools\.length > 0\) \{/);
});

test('skills and MCP servers are selectable from the UI', () => {
  const app = read('public/app.js');
  assert.match(app, /\/api\/skills/);
  assert.match(app, /class="skill-menu"/);
  assert.match(app, /skills: pickedSkills/);
  assert.match(app, /\/api\/mcp\/toggle/);
  assert.match(app, /class="mcp-tool-list"/);
  const src = read('src/index.js');
  assert.match(src, /skillsBlock\(parsed\.skills/);
  assert.match(src, /function activeMcpTools/);
  assert.match(src, /'\/api\/skills'/);
});

test('a backend key is write-only and a proxy stays configurable', () => {
  const src = read('src/index.js');
  assert.match(src, /BACKEND_API_KEY_SET:/);
  assert.doesNotMatch(src, /BACKEND_API_KEY: process\.env\.BACKEND_API_KEY/);
  assert.match(read('scripts/launch-quarscope.ps1'), /NODE_USE_ENV_PROXY/);
  assert.match(read('public/app.js'), /type="password" autocomplete="off"/);
});

test('the backends do not double /v1 in endpoint URLs', () => {
  const { apiUrl } = require('../src/backends');
  assert.strictEqual(apiUrl('http://127.0.0.1:8080', '/chat/completions'), 'http://127.0.0.1:8080/v1/chat/completions');
  assert.strictEqual(apiUrl('https://openrouter.ai/api', '/chat/completions'), 'https://openrouter.ai/api/v1/chat/completions');
  assert.strictEqual(apiUrl('http://localhost:1234/v1/', '/chat/completions'), 'http://localhost:1234/v1/chat/completions');
});

test('pipeline state never stores endpoint keys', () => {
  const job = read('src/pipeline_job.js');
  assert.match(job, /stageModels\[stage\] = \{ endpoint: spec\.endpointId \|\| null, model: spec\.model \|\| null, cloud: !!spec\.cloud \}/);
  assert.doesNotMatch(job, /apiKey/);
});

test('worktrees and endpoints can be managed from the UI', () => {
  const src = read('src/index.js');
  for (const p of ['/api/worktrees', '/api/worktrees/prune', '/api/pipeline/merge', '/api/endpoints/delete']) {
    assert.ok(src.includes(p), 'missing route ' + p);
  }
  const app = read('public/app.js');
  for (const fn of ['pruneWorktrees', 'mergeBranch', 'deleteEndpoint']) assert.ok(app.includes(fn), fn);
  assert.match(read('src/pipeline.js'), /deniedTools: spec\.cloud \? \['\*'\]/);
});

test('the pipeline isolates git runs in a worktree', () => {
  const src = read('src/pipeline.js');
  assert.match(src, /setupWorktree/);
  assert.match(src, /'worktree', 'add', '-b', branch/);
  assert.match(src, /'diff', '--cached'/);
  assert.match(src, /'pipeline\/' \+ id/);
  const app = read('public/app.js');
  assert.match(app, /pipeIsolate/);
  assert.match(app, /pipeline\.branch/);
  assert.match(read('src/index.js'), /isolate: parsed\.isolate !== false/);
});

test('stage tool restrictions cover appended tools and subagents', () => {
  const src = read('src/agent/run.js');
  assert.match(src, /filterTools\(tools, \{ allowedTools, deniedTools \}\)/);
  assert.match(src, /allowedTools: allowedTools \|\| subProfile\.allowedTools/);
  assert.match(src, /deniedTools: \(deniedTools \|\| \[\]\)\.concat/);
});

test('the pipeline runs from the web with approvals and a chat lock', () => {
  const src = read('src/index.js');
  assert.match(src, /'\/api\/pipeline'/);
  assert.match(src, /'\/api\/pipeline\/stop'/);
  assert.match(src, /'\/api\/pipeline\/approve'/);
  assert.match(src, /pipeline running; stop it or wait/);
  assert.match(src, /pipelineJob\.start/);
  assert.match(src, /\/\^pl_\//);
  const app = read('public/app.js');
  assert.match(app, /\['pipeline', 'Pipeline'\]/);
  assert.match(app, /Pipeline running — chat paused/);
  assert.match(app, /answerPipelineApproval/);
  assert.match(app, /setInterval\(loadPipeline, 5000\)/);
});

test('the launcher refuses to serve stale code', () => {
  const src = read('scripts/launch-quarscope.ps1');
  assert.match(src, /StartTime/);
  assert.match(src, /LastWriteTime/);
});

test('the active chat survives a reload', () => {
  const app = read('public/app.js');
  assert.match(app, /localStorage.getItem\('currentSession'\)/);
  assert.match(app, /\/api\/sessions\?id=' \+ encodeURIComponent\(currentSession\)/);
  assert.doesNotMatch(app, /\/api\/sessions\?id=' \+ encodeURIComponent\('default'\)/);
});

test('destructive tools prompt for approval in the web UI', () => {
  const src = read('src/index.js');
  assert.match(src, /approvalHandler: \(toolName, toolArgs, meta\) => requestApproval\(sid, toolName, toolArgs, writeEvent, meta\)/);
  assert.match(src, /type: 'approval_request'/);
  assert.match(src, /\/api\/approve/);
  assert.match(src, /p\.resolve\(!!parsed\.allow\)/);
  // Stopping a run must not leave the tool awaiting a decision.
  assert.match(src, /denyApprovalsFor\(sid\)/);
  const app = read('public/app.js');
  assert.match(app, /data\.type === 'approval_request'/);
  assert.match(app, /answerApproval\(true\)/);
  assert.match(app, /body: JSON.stringify\(\{ id: a\.id, allow \}\)/);
});

test('the launcher clears orphaned harness servers before starting', () => {
  const src = read('scripts/launch-quarscope.ps1');
  assert.match(src, /CommandLine -match 'src\\\\index\\\.js'/);
});

test('split chat is minimizable and restores its session', () => {
  const app = read('public/app.js');
  assert.match(app, /chat-pane2/);
  assert.match(app, /class="chat-col"/);
  assert.match(app, /localStorage.getItem\('chat2Session'\)/);
  assert.match(app, /aria-label="Minimize chat 2"/);
  assert.match(read('public/style.css'), /\.chat-pane2\.collapsed/);
});

test('the dock becomes a drawer on narrow screens', () => {
  const app = read('public/app.js');
  assert.match(app, /dock-backdrop/);
  assert.match(app, /dock-close/);
  const css = read('public/style.css');
  assert.match(css, /@media \(max-width: 1000px\) \{[\s\S]{0,200}position: fixed/);
});

test('parallel slots are configurable for future split chats', () => {
  assert.match(read('src/local_stack.js'), /cfg\.np \|\| 1/);
});

test('the right dock exposes tools, job, files and evidence', () => {
  const app = read('public/app.js');
  assert.match(app, /class="dock"/);
  assert.match(app, /'files', 'Files'/);
  assert.match(app, /'evidence', 'Evidence'/);
  assert.match(read('public/style.css'), /\.dock \{ width: var\(--dock-w, 360px\)/);
});

test('static assets are not pinned by stale caches', () => {
  assert.match(read('src/index.js'), /'Cache-Control': 'no-store'/);
  const sw = read('public/sw.js');
  assert.match(sw, /cache: 'reload'/);
  assert.match(sw, /network-first so a new build wins/);
});

test('packaged builds can point at an external public directory', () => {
  assert.match(read('src/index.js'), /QUARSCOPE_PUBLIC_DIR/);
});

test('the UI uses a left navigation rail', () => {
  const app = read('public/app.js');
  assert.match(app, /class="navrail"/);
  assert.match(app, /function NavButton/);
  assert.match(app, /aria-label=\$\{label\}/);
  const css = read('public/style.css');
  assert.match(css, /\.navrail \{/);
  assert.match(css, /@media \(max-width: 900px\)/);
});

test('markdown headings and lists are accessible', () => {
  const md = read('public/markdown.js');
  assert.doesNotMatch(md, /<h3>/);
  assert.match(md, /<ul>/);
});

test('backends are OpenAI-compatible and Ollama-free', () => {
  const b = read('src/backends/index.js');
  assert.doesNotMatch(b, /ollama|11434/i);
  assert.match(b, /sglang/);
  assert.match(b, /strata/);
  const p = read('src/providers.js');
  assert.doesNotMatch(p, /id: 'ollama'/);
  assert.match(p, /id: 'sglang'/);
  assert.match(p, /id: 'strata'/);
});

test('expert cache is configurable and the launcher is single-flight', () => {
  const s = read('src/local_stack.js');
  assert.match(s, /moeCacheMib/);
  assert.match(s, /--moe-cache-mib/);
  assert.match(read('scripts/launch-quarscope.ps1'), /launch\.lock/);
});

test('investigation jobs have start, status, and stop endpoints', () => {
  const src = read('src/index.js');
  assert.match(src, /'\/api\/investigate'/);
  assert.match(src, /'\/api\/investigate\/stop'/);
  assert.match(src, /investigate\.ps1/);
  assert.match(src, /taskkill/);
  const app = read('public/app.js');
  assert.match(app, /label: 'Investigation'/);
  assert.match(app, /\/api\/investigate/);
});

test('the context meter uses the effective context size', () => {
  const src = read('src/index.js');
  assert.match(src, /function contextLimit\(\)/);
  assert.match(src, /const limit = contextLimit\(\)/);
});

test('watchdog restarts the stack and is installable at logon', () => {
  const src = read('scripts/watchdog.ps1');
  assert.match(src, /launch-quarscope/);
  assert.match(src, /QuarScope Watchdog\.vbs/);
  assert.match(read('scripts/launch-quarscope.ps1'), /RedirectStandardError/);
  assert.match(read('src/index.js'), /uncaughtException/);
});

test('TUI Ctrl+C stops the active run before exiting', () => {
  const tui = read('src/tui.js');
  assert.match(tui, /setStopHandler/);
  assert.match(tui, /if \(this\.onStop && this\.onStop\(\)\) return;/);
  const src = read('src/index.js');
  assert.match(src, /tuiAbort\.abort\(\)/);
  assert.match(src, /signal: ac\.signal/);
});

test('empty tool paths normalise to the project root', () => {
  const { normalize } = require('../src/tool_args');
  assert.equal(normalize('list_files', { path: '' }).path, '.');
  assert.equal(normalize('list_files', {}).path, '.');
  assert.equal(normalize('search_files', { pattern: 'x', path: '  ' }).path, '.');
  assert.equal(normalize('search_files', { pattern: 'x', path: 'src' }).path, 'src');
  assert.equal(normalize('read_file', { path: '' }).path, '');
});

test('eval set covers the documented harness facts', () => {
  const set = JSON.parse(read('evals/harness.json'));
  assert.ok(set.cases.length >= 6);
  const ids = new Set(set.cases.map((c) => c.id));
  for (const id of ['web-port', 'reference-backend', 'approvals', 'undo', 'skills', 'tests']) {
    assert.ok(ids.has(id), 'missing eval case ' + id);
  }
  for (const c of set.cases) assert.ok(Array.isArray(c.must) && c.must.length > 0);
});
