// Regression tests for issues #149-#175 (beta.31 hardening pass).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

function tempDir(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-' + label + '-'));
  const data = path.join(dir, 'data');
  process.env.QUARSCOPE_DATA_DIR = data;
  fs.mkdirSync(data, { recursive: true });
  // Core config captures DATA_DIR at module load time; refresh cached modules
  // that depend on it so each test gets an isolated data directory.
  delete require.cache[require.resolve('../src/core/config')];
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(path.resolve(__dirname, '..', 'src') + path.sep) && !key.includes('index.js')) {
      delete require.cache[key];
    }
  }
  return dir;
}

test('#149 model_compare.compare loads charter from project root without ReferenceError', async () => {
  const dir = tempDir('149');
  fs.mkdirSync(path.join(dir, '.quarscope'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.quarscope', 'charter.yaml'), 'forbidden_tools:\n  - run_command\n');
  // Stub runAgent so no backend is needed; verify charter is passed correctly.
  const agent = require('../src/agent/run');
  const mc = require('../src/model_compare');
  const agentExports = require.cache[require.resolve('../src/agent/run')].exports;
  const orig = agentExports.runAgent;
  const seen = [];
  agentExports.runAgent = async (opts) => { seen.push(opts); return { final: { final: 'ok' } }; };
  try {
    const r = await mc.compare('hi', ['m1'], { projectRoot: dir });
    assert.equal(r.results[0].ok, true);
    assert.equal(seen.length, 1);
    assert.equal(path.resolve(seen[0].charter.projectRoot), path.resolve(dir));
    assert.deepEqual(seen[0].charter.forbidden_tools, ['run_command']);
    assert.equal(seen[0].readOnly, true);
  } finally { agentExports.runAgent = orig; }
});

test('#150 MCP fetch_url returns a clean block offline instead of ReferenceError', async () => {
  tempDir('150');
  delete process.env.QUARSCOPE_OFFLINE;
  const mcp = require('../src/mcp_server');
  const online = mcp.toolsList().some((t) => t.name === 'fetch_url');
  assert.equal(online, true);
  process.env.QUARSCOPE_OFFLINE = 'true';
  try {
    delete require.cache[require.resolve('../src/core/config')];
    delete require.cache[require.resolve('../src/mcp_server')];
    const offlineMcp = require('../src/mcp_server');
    assert.equal(offlineMcp.toolsList().some((t) => t.name === 'fetch_url'), false);
    const r = await offlineMcp.callTool('fetch_url', { url: 'http://example.com' });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /BLOCKED/);
  } finally {
    delete process.env.QUARSCOPE_OFFLINE;
    delete require.cache[require.resolve('../src/core/config')];
    delete require.cache[require.resolve('../src/mcp_server')];
  }
});

test('#151 event_bus preserves events(), once, and async emit results', async () => {
  const { EventBus } = require('../src/event_bus');
  const b = new EventBus();
  let n = 0;
  b.on('x', () => n++, { once: true });
  assert.deepEqual(b.events(), ['x']);
  assert.deepEqual(await b.emit('x'), [0]);
  assert.deepEqual(await b.emit('x'), []);
  assert.equal(n, 1);
  assert.deepEqual(await b.emit('y', 1), []);
});

test('#152 native_adapters loadApp works for hyphenated names and restores legacy exports', () => {
  const dir = tempDir('152');
  const na = require('../src/native_adapters');
  assert.ok(na.windowsRPA && typeof na.windowsRPA.click === 'function');
  assert.ok(na.inProcessModel && typeof na.inProcessModel.load === 'function');
  const apps = path.join(dir, 'data', 'applications');
  fs.mkdirSync(apps, { recursive: true });
  fs.writeFileSync(path.join(apps, 'my-app.json'), JSON.stringify({ name: 'my-app' }));
  assert.deepEqual(na.loadApp('my-app'), { name: 'my-app' });
  assert.throws(() => na.loadApp('../outside'), /invalid app name/);
  assert.equal(na.withSafetyCheck((s) => s)('C:\\models\\x.json'), 'C:\\models\\x.json');
  assert.equal(na.withSafetyCheck((s) => s)('C:/models/my-app.json'), 'C:/models/my-app.json');
});

test('#153 sanitizers preserve valid hyphen/underscore/dot IDs and reject traversal', () => {
  const dir = tempDir('153');
  const ct = require('../src/conversation_templates');
  const saved = ct.save({ name: 'My Custom Template', body: 'hello' });
  assert.equal(saved.id, 'my-custom-template');
  assert.equal(ct.remove(saved.id).ok, true);
  assert.equal(ct.remove('../../outside').ok, false);

  const ms = require('../src/mcp_skills');
  const skills = path.join(dir, 'data', 'skills');
  fs.mkdirSync(skills, { recursive: true });
  fs.writeFileSync(path.join(skills, 'my-skill.md'), 'skill body');
  assert.equal(ms.get('my-skill').content, 'skill body');
  assert.equal(ms.get('../outside'), null);

  const pt = require('../src/prompt_templates');
  assert.equal(pt.save('my-template', 'x'), 'my-template');
  assert.equal(pt.save('code_review', 'x'), 'code_review');
  assert.throws(() => pt.save('my template/../../escape', 'x'), /disallowed/);

  const gems = require('../src/gems');
  assert.equal(gems.importGem({ name: 'my-gem' }).name, 'my-gem');
  assert.throws(() => gems.importGem({ name: '../evil' }), /disallowed/);
});

test('#154 hybrid_search caps total work and skips indexing on empty query', () => {
  const dir = tempDir('154');
  const hs = require('../src/hybrid_search');
  const empty = hs.hybridSearch({ roots: [dir], q: '' });
  assert.equal(empty.meta.files, 0);
  assert.equal(empty.meta.chunks, 0);
  // Create 3 x 1 KB files with maxTotalBytes=1500 -> truncates.
  for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(dir, `f${i}.js`), 'x'.repeat(1000));
  const idx = hs.buildIndex({ roots: [dir], includeMemory: false, maxTotalBytes: 1500, maxFiles: 10 });
  assert.equal(idx.meta.truncated, true);
  assert.ok(idx.meta.bytes <= 2000);
  assert.ok(hs.DEFAULT_MAX_TOTAL_BYTES <= 20 * 1024 * 1024);
  assert.ok(hs.DEFAULT_MAX_CHUNKS <= 5000);
});

test('#155 security_kb.addIndicators / importToKb report inserted ids', () => {
  tempDir('155');
  const ii = require('../src/ioc_import');
  const kb = require('../src/security_kb');
  const parsed = ii.parseFeed('evil.example.com\nhttp://evil.example/x\n');
  const r = ii.importToKb(parsed);
  assert.equal(r.added, kb.loadIndicators().length);
  assert.equal(r.ids.length, r.added);
  const r2 = ii.importToKb(parsed);
  assert.equal(r2.added, 0);
});

test('#156 vuln_templates blocks loopback, link-local, and redirect bypasses', async () => {
  tempDir('156');
  const vt = require('../src/vuln_templates');
  const srv = http.createServer((req, res) => {
    if (req.url === '/redirect') { res.writeHead(302, { Location: 'http://127.0.0.1:' + srv.address().port + '/secret' }); return res.end(); }
    res.writeHead(200); res.end('matched');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const run = (target) => vt.runTemplate({ id: 't', info: {}, requests: [{ method: 'GET', path: [target], matchers: [{ type: 'word', words: ['matched'] }], extractors: [] }] }, '', {});
  try {
    // IP literal / loopback / link-local / redirect targets are rejected
    // synchronously without spawning DNS lookups.
    for (const target of [`http://127.0.0.2:${port}/x`, 'http://169.254.169.254/latest/meta-data', `http://localhost:${port}/x`, `http://127.0.0.1:${port}/redirect`]) {
      const r = await run(target);
      assert.equal(r[0].matched, false, 'should block ' + target);
      assert.match(r[0].error || '', /SSRF guard|private|blocked|not allowed/i);
    }
    await assert.rejects(() => require('../src/ssrf_guard').assertPublicHttpUrl('http://127.0.0.2:8080/x'), /not allowed/);
    await assert.rejects(() => require('../src/ssrf_guard').assertPublicHttpUrl('http://169.254.169.254/latest/meta-data'), /not allowed/);
  } finally { await new Promise((r) => srv.close(r)); }
});

test('#157 re_analyst_tools ignores model-supplied caseId', () => {
  tempDir('157');
  const re = require('../src/re_cases');
  const ra = require('../src/re_analyst_tools');
  const A = re.createCase({ name: 'Case Alpha' });
  const B = re.createCase({ name: 'Case Beta' });
  const r = ra.invoke('re_analyst_case', { caseId: B.case.id }, { caseId: A.case.id });
  assert.equal(r.ok, false);
  assert.match(r.error, /override/);
  const ok = ra.invoke('re_analyst_case', {}, { caseId: A.case.id });
  assert.equal(ok.case.name, 'Case Alpha');
  assert.ok(ra.TOOLS.every((t) => !Object.keys(t.inputSchema.properties || {}).includes('caseId')));
});

test('#161 verifyCase caps artifact count / bytes', () => {
  const dir = tempDir('161');
  const re = require('../src/re_cases');
  const c = re.createCase({ name: 'Big Case' });
  // Manifest with >100 artifacts must trigger verify-limit rather than reading all.
  const casePath = path.join(dir, 'data', 're-cases', c.case.id, 'case.json');
  const manifest = JSON.parse(fs.readFileSync(casePath, 'utf8'));
  for (let i = 0; i < 105; i++) manifest.artifacts.push({ id: 'a' + i, label: 'A' + i, status: 'pending', stored: 'samples/x' });
  fs.writeFileSync(casePath, JSON.stringify(manifest, null, 2));
  const r = re.verifyCase(c.case.id);
  assert.equal(r.ok, false);
  assert.ok(r.checks.some((k) => k.name === 'verify-limit' && k.ok === false));
});

test('#162 state.js and proof_of_work.js reject traversal ids', () => {
  const dir = tempDir('162');
  const st = require('../src/state');
  const pow = require('../src/proof_of_work');
  assert.throws(() => st.filePath('../../escaped-session'));
  assert.throws(() => st.save('../../escaped-session', { x: 1 }));
  assert.throws(() => pow.create('../../escaped-pow', {}));
  assert.equal(fs.existsSync(path.join(dir, 'escaped-session.json')), false);
  assert.equal(fs.existsSync(path.join(dir, 'escaped-pow.json')), false);
  st.save('session_1', { ok: true });
  assert.deepEqual(st.load('session_1'), { ok: true });
  st.remove('session_1');
  assert.equal(st.load('session_1'), null);
});

test('#171/#172 HF download: URL-encodes filename and arms an idle timeout', async () => {
  const dir = tempDir('hf');
  const md = require('../src/model_discovery');
  const requested = [];
  let mode = 'ok';
  const srv = http.createServer((req, res) => {
    requested.push(req.url);
    if (mode === 'stall') {
      res.writeHead(200, { 'Content-Length': '1000' });
      res.write('A');
      return;
    }
    res.writeHead(200, { 'Content-Length': '2' });
    res.end('ok');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  try {
    const r = await md.downloadHuggingFace('u/r', 'model#1.gguf', {
      dest: path.join(dir, 'out'), hfBase: base, apiBase: base + '/api/models',
      idleTimeoutMs: 5000,
    });
    assert.equal(r.ok, true);
    assert.ok(requested.some((u) => u.endsWith('/model%231.gguf')), 'encoded # in URL: ' + requested.join(','));
    mode = 'stall';
    await assert.rejects(
      () => md.downloadHuggingFace('u/r', 'stall.gguf', {
        dest: path.join(dir, 'out'), hfBase: base, apiBase: base + '/api/models',
        idleTimeoutMs: 5000, timeoutMs: 2500,
      }),
      /timed out|aborted/i
    );
  } finally { srv.close(); }
});

test('#173 code_map import parsing is linear, not quadratic', () => {
  const dir = tempDir('173');
  const cm = require('../src/code_map');
  const f = path.join(dir, 'manyimports.js');
  fs.writeFileSync(f, 'import '.repeat(8000));
  const t0 = Date.now();
  cm.analyzeFile(f, dir);
  assert.ok(Date.now() - t0 < 150, '8000 import tokens should parse quickly');
});

test('#174/#175 Docker compose and pinned build tools', () => {
  const root = path.resolve(__dirname, '..');
  const compose = path.join(root, 'docker-compose.yml');
  if (fs.existsSync(compose)) {
    const dc = fs.readFileSync(compose, 'utf8');
    assert.match(dc, /QUARSCOPE_ALLOW_INSECURE_BIND=1/);
  }
  const tool = fs.readFileSync(path.join(root, 'packaging', 'pkg-tool.sh'), 'utf8');
  assert.match(tool, /PKG_VERSION="6\.27\.0"/);
  assert.match(tool, /PKG_INTEGRITY="sha512-/);
  for (const f of ['packaging/linux/build-appimage.sh', 'packaging/linux/build-deb.sh', 'packaging/build-binary.sh', 'packaging/build.ps1']) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    assert.doesNotMatch(s, /@yao-pkg\/pkg@6\b/);
  }
});
