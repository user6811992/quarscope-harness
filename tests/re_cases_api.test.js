// tests/re_cases_api.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const rm = (d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {} };

function request(port, method, p, body, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}) }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (e) {}
        resolve({ status: res.statusCode, headers: res.headers, body: text, json });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

function boot(args, env) {
  return new Promise((resolve, reject) => {
    const port = 23000 + Math.floor(Math.random() * 900);
    const child = spawn(process.execPath, [path.join(ROOT, 'src', 'index.js')].concat(args), {
      cwd: ROOT,
      env: Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', QUARSCOPE_AUTO_START_OLLAMA: 'false' }, env || {}),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString(); if (/Web UI at/.test(out)) resolve({ child, port }); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('exit', (code) => reject(new Error('exited ' + code + ': ' + out.slice(0, 400))));
    setTimeout(() => reject(new Error('boot timeout: ' + out.slice(0, 300))), 15000).unref();
  });
}

function suspiciousSample() {
  const header = Buffer.alloc(0x58);
  header.write('MZ', 0);
  header.writeUInt32LE(0x40, 0x3c);
  header.write('PE\u0000\u0000', 0x40, 'latin1');
  const strings = Buffer.from('http://evil.example/gate.php\nschtasks /create /tn Updater /tr C:\\Users\\Public\\drop.exe\npowershell -enc SQBFAFgA');
  return Buffer.concat([header, Buffer.from('\n'), strings]);
}

test('RE case API: auth gate, static workspace, full case flow', async () => {
  const data = tmp('qs-reapi-data-');
  const sampleDir = tmp('qs-reapi-samples-');
  const token = 're-api-test-token';
  const { child, port } = await boot(['--web'], { QUARSCOPE_DATA_DIR: data, QUARSCOPE_TOKEN: token, QUARSCOPE_PROJECT_ROOT_ALLOWLIST: sampleDir });
  const auth = { Authorization: 'Bearer ' + token };
  try {
    // Static shell is public; API requires the token.
    const page = await request(port, 'GET', '/re.html');
    assert.strictEqual(page.status, 200);
    assert.match(page.body, /QuarScope RE/);
    const script = await request(port, 'GET', '/re.js');
    assert.strictEqual(script.status, 200);
    assert.strictEqual((await request(port, 'GET', '/api/re/cases')).status, 401);

    const created = await request(port, 'POST', '/api/re/cases', { name: 'HTTP flow case', description: 'API test' }, auth);
    assert.strictEqual(created.status, 201, created.body);
    const id = created.json.case.id;
    assert.match(id, /^http-flow-case-[a-f0-9]{6}$/);

    const listed = await request(port, 'GET', '/api/re/cases', undefined, auth);
    assert.strictEqual(listed.status, 200);
    assert.ok(listed.json.cases.some((c) => c.id === id));

    // Upload raw binary (browser drag/drop path).
    const upload = await request(port, 'POST', '/api/re/cases/' + id + '/upload?name=' + encodeURIComponent('lure.exe'), suspiciousSample(), Object.assign({ 'Content-Type': 'application/octet-stream' }, auth));
    assert.strictEqual(upload.status, 200, upload.body);
    assert.strictEqual(upload.json.artifact.label, 'A1');
    assert.strictEqual(upload.json.artifact.format, 'PE');

    // Path-based add + duplicate detection.
    const samplePath = path.join(sampleDir, 'second.bin');
    fs.writeFileSync(samplePath, 'plain text second sample');
    const added = await request(port, 'POST', '/api/re/cases/' + id + '/artifacts', { path: samplePath }, auth);
    assert.strictEqual(added.status, 200, added.body);
    assert.strictEqual(added.json.artifact.label, 'A2');
    const dupe = await request(port, 'POST', '/api/re/cases/' + id + '/artifacts', { path: samplePath }, auth);
    assert.strictEqual(dupe.status, 200);
    assert.strictEqual(dupe.json.duplicate, true);
    const outside = await request(port, 'POST', '/api/re/cases/' + id + '/artifacts', { path: path.join(data, 'outside.bin') }, auth);
    assert.strictEqual(outside.status, 403, outside.body);
    assert.strictEqual(outside.json.code, 'outside_roots');

    const triage = await request(port, 'POST', '/api/re/cases/' + id + '/triage', {}, auth);
    assert.strictEqual(triage.status, 200, triage.body);
    assert.strictEqual(triage.json.results.length, 2);
    assert.ok(triage.json.results.every((r) => r.ok));
    assert.strictEqual(triage.json.case.status, 'triaged');

    const report = await request(port, 'POST', '/api/re/cases/' + id + '/report', {}, auth);
    assert.strictEqual(report.status, 200, report.body);
    assert.match(report.json.markdown, /## Verdict/);
    assert.match(report.json.markdown, /## Citations/);
    assert.ok(report.json.report.findings.some((f) => f.id === 'IOC-URL' && f.citation === '[A1]'));

    const gotReport = await request(port, 'GET', '/api/re/cases/' + id + '/report', undefined, auth);
    assert.strictEqual(gotReport.status, 200);
    assert.strictEqual(gotReport.json.report.reportSha256, report.json.reportSha256);

    const pb = await request(port, 'GET', '/api/re/cases/' + id + '/playbook', undefined, auth);
    assert.strictEqual(pb.status, 200, pb.body);
    assert.strictEqual(pb.json.readOnly, true);
    assert.ok(pb.json.steps.length >= 3);

    const verify = await request(port, 'GET', '/api/re/cases/' + id + '/verify', undefined, auth);
    assert.strictEqual(verify.status, 200, verify.body);
    assert.strictEqual(verify.json.ok, true, verify.body);

    const md = await request(port, 'GET', '/api/re/cases/' + id + '/export?format=md', undefined, auth);
    assert.strictEqual(md.status, 200);
    assert.match(md.headers['content-disposition'], /attachment; filename=".*-report\.md"/);
    assert.match(md.body, /# Case report/);
    const json = await request(port, 'GET', '/api/re/cases/' + id + '/export?format=json', undefined, auth);
    assert.strictEqual(json.status, 200);
    assert.equal(json.body.includes(sampleDir), false, 'API export must not leak absolute sample paths');
    assert.equal(json.body.includes(data), false, 'API export must not leak data-dir paths');
    const bundle = JSON.parse(json.body);
    assert.strictEqual(bundle.schema, 'quarscope.re-case-export/1');
    assert.strictEqual(bundle.evidence.length, 2);

    // Missing/invalid cases and bad payloads return JSON errors, not crashes.
    assert.strictEqual((await request(port, 'GET', '/api/re/cases/no-such-case', undefined, auth)).status, 404);
    assert.strictEqual((await request(port, 'GET', '/api/re/cases/..%2F..%2Fsecret', undefined, auth)).status, 404);
    const noName = await request(port, 'POST', '/api/re/cases', { name: '' }, auth);
    assert.strictEqual(noName.status, 400);
    assert.strictEqual((await request(port, 'POST', '/api/re/cases/' + id + '/artifacts', { path: path.join(sampleDir, 'missing.bin') }, auth)).status, 404);
    assert.strictEqual((await request(port, 'GET', '/api/re/cases/' + id + '/export?format=xml', undefined, auth)).status, 400);
  } finally {
    try { child.kill(); } catch (e) {}
    rm(data); rm(sampleDir);
  }
});
