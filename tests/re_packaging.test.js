// tests/re_packaging.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const cmd = process.env.ComSpec || 'cmd';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('QuarScope RE product identity and installer are separate from Harness', () => {
  const product = require('../src/re_product');
  assert.equal(product.NAME, 'QuarScope RE');
  assert.match(product.VERSION, /^\d+\.\d+\.\d+(?:-beta\.\d+)?$/);
  assert.equal(product.DATA_DIR_NAME, 'QuarScopeRE');
  assert.equal(product.DEFAULT_PORT, 3010);
  assert.equal(product.CLI, 'quarscope-re');
  assert.notEqual(product.VERSION, require('../package.json').version);

  const iss = read('packaging/re/windows/installer.iss');
  const harnessIss = read('packaging/windows/installer.iss');
  assert.match(iss, /AppName=QuarScope RE/);
  assert.match(iss, new RegExp('AppVersion=' + product.VERSION.replace(/\./g, '\\.')));
  assert.match(iss, new RegExp('OutputBaseFilename=QuarScope-RE-' + product.VERSION.replace(/\./g, '\\.') + '-Setup'));
  assert.match(iss, /DefaultDirName=\{localappdata\}\\QuarScopeRE/);
  assert.match(iss, /UninstallDisplayIcon=\{app\}\\public\\quarscope\.ico/);
  assert.match(iss, /-Port 3010 -DataDirName QuarScopeRE -Page re\.html/);
  assert.match(iss, /\{localappdata\}\\QuarScopeRE\\data/);
  const reAppId = (iss.match(/AppId=(\{\{[^}]+\}\})/) || [])[1];
  const harnessAppId = (harnessIss.match(/AppId=(\{\{[^}]+\}\})/) || [])[1];
  assert.ok(reAppId && harnessAppId && reAppId !== harnessAppId, 'QuarScope RE needs its own installer AppId');
  assert.match(iss, /where node/);
  assert.match(iss, /22\.13/);
  assert.match(iss, /\[UninstallDelete\]/);
  assert.match(iss, /quarscope-re\.cmd/);

  const build = read('packaging/build-re.ps1');
  assert.match(build, /src\\re_product\.js/);
  assert.match(build, /check-version-consistency/);
  assert.match(build, /Get-FileHash/);
  assert.match(build, /QuarScope-RE-\$Version-Setup/);

  const versionCheck = require('../scripts/check-version-consistency').check();
  assert.deepEqual(versionCheck.issues, []);
  assert.equal(versionCheck.reVersion, product.VERSION);
});

test('launcher and stop script default to Harness and are parameterizable for RE', () => {
  const launch = read('scripts/launch-app.ps1');
  assert.match(launch, /\[int\]\$Port = 3000/);
  assert.match(launch, /\[string\]\$DataDirName = 'QuarScopeHarness'/);
  assert.match(launch, /\[string\]\$Page = ''/);
  assert.match(launch, /\$BaseUrl\/api\/version/);
  assert.match(launch, /\$Url = if \(\$Page\)/);
  const stop = read('scripts/stop-app.ps1');
  assert.match(stop, /\[int\]\$Port = 3000/);
  assert.match(stop, /\[string\]\$DataDirName = 'QuarScopeHarness'/);
  assert.match(stop, /Get-NetTCPConnection -LocalPort \$Port/);
});

test('public RE workspace shell wires the case API, citations and read-only chat', () => {
  const html = read('public/re.html');
  const js = read('public/re.js');
  const css = read('public/re.css');
  assert.match(html, /<title>QuarScope RE<\/title>/);
  assert.match(html, /href="\/re\.css"/);
  assert.match(html, /src="\/markdown\.js"/);
  assert.match(html, /src="\/re\.js"/);
  assert.match(html, /id="newCaseForm"/);
  assert.match(html, /id="casePane"/);
  assert.match(html, /id="playbookBody"/);
  assert.match(html, /Not a malware verdict/);
  assert.match(js, /\/api\/re\/cases/);
  assert.match(js, /\/upload\?name=/);
  assert.match(js, /\/export\?format=/);
  assert.match(js, /'\/api\/re\/chat'/);
  assert.match(js, /caseId: state\.active\.id/);
  assert.doesNotMatch(js, /'\/api\/chat'/);
  assert.match(js, /HarnessMarkdown\.render/);
  assert.match(js, /data-dropzone|dropzone/);
  assert.doesNotMatch(js, /localStorage/);
  const server = read('src/index.js');
  assert.match(server, /'\/api\/re\/chat'/);
  assert.match(server, /reAnalyst: true/);
  assert.match(server, /reCaseId: caseId/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /@media \(max-width: 760px\)/);
  // Wave 3A workspace features
  assert.match(html, /id="caseSearch"/);
  assert.match(html, /id="artifactViewer"/);
  assert.match(js, /\/import-folder/);
  assert.match(js, /\/notes/);
  assert.match(js, /\/timeline/);
  assert.match(js, /\/artifacts\//);
  assert.match(js, /downloadExport\('pdf'\)/);
  assert.match(js, /id="exportFormat"/);
  assert.match(js, /downloadExport\(formatSelect\.value\)/);
  for (const fmt of ['stix', 'html', 'iocs', 'iocs-csv', 'attack', 'yara', 'sigma']) assert.ok(js.includes('value="' + fmt + '"'), 'missing export format ' + fmt);
  assert.match(js, /case 'stix'|format === 'stix'|stix: 'json'/);
  assert.match(js, /Case changed since the last report/);
  assert.match(js, /renderViewer/);
  assert.match(css, /\.viewer-backdrop/);
  assert.match(css, /\.notice/);
  // Wave 3C board, report diff, playbook library and citation-linked chat.
  assert.match(js, /\/board/);
  assert.match(js, /\/report\/diff/);
  assert.match(js, /id="boardSection"/);
  assert.match(js, /renderBoardHtml/);
  assert.match(js, /id="playbookSelect"/);
  assert.match(js, /Playbook library/);
  assert.match(js, /citationHtml/);
  assert.match(js, /data-cite-artifact/);
  assert.match(css, /\.cite-link/);
});

test('Harness MCP settings wire budgets, usage, online badges and schema pin review', () => {
  const app = read('public/app.js');
  const css = read('public/style.css');
  for (const needle of ['/api/mcp/budget', 'saveMcpBudget', 'Save budget', 'mcp-badge', 'Online', 'Local', 'mcp-usage', 'mcp-budget', '/api/mcp/pin', 'pinMcp', 'mcp-host', 'Re-pin after review', 'mcp-warning', 'server-provided descriptions are untrusted']) {
    assert.ok(app.includes(needle) || css.includes(needle), 'missing MCP settings UI marker ' + needle);
  }
  assert.match(css, /\.mcp-badge\.online/);
  assert.match(css, /\.mcp-badge\.local/);
  assert.match(css, /\.mcp-budget input/);
  assert.match(css, /\.mcp-host\.warn/);
  const docs = read('docs/MCP-GATEWAYS.md');
  for (const needle of ['quarscope-re-mcp', 'BYO OAuth', 'Export-first', 'MCP_POLICY_DENIED', 'Workspace', 'gwscli', 'workspace_gmail', 'QUARSCOPE_WORKSPACE_ACCESS_TOKEN', 'tests/fixtures/workspace-mcp-tools.json']) assert.ok(docs.includes(needle), 'docs/MCP-GATEWAYS.md missing ' + needle);
});

test('Harness Settings UI wires deferred backend, hardware profile, canary and registry routes', () => {
  const app = read('public/app.js');
  for (const route of ['/api/backend/setup', '/api/backend/lifecycle', '/api/hardware-profiles', '/api/models/canary/batch', '/api/models/export']) {
    assert.ok(app.includes(route), 'app.js missing ' + route);
  }
  assert.match(app, /tab === 'backend'/);
  assert.match(app, /Backend setup & lifecycle/);
  assert.match(app, /Portable hardware profiles/);
  assert.match(app, /Batch model canary/);
});

test('no legacy branding in Wave 2C product files', () => {
  const files = [
    'src/re_product.js', 'src/re_cases.js', 'public/re.html', 'public/re.js', 'public/re.css',
    'packaging/re/windows/installer.iss', 'packaging/re/windows/quarscope-re.cmd', 'packaging/build-re.ps1',
    'scripts/launch-app.ps1', 'scripts/stop-app.ps1',
  ];
  const legacy = new RegExp('ae' + 'gis', 'i');
  for (const rel of files) {
    assert.doesNotMatch(read(rel), legacy, rel + ' must not mention legacy branding');
  }
});

test('RE workspace is linked from Harness UI and the landing page', () => {
  const app = read('public/app.js');
  assert.match(app, /label: 'RE Cases'/);
  assert.match(app, /window\.location\.href = '\/re\.html'/);
  assert.match(app, /href="\/re\.html"/);
  const site = read('docs/index.html');
  assert.match(site, /id="quarscope-re"/);
  assert.match(site, /href="#quarscope-re"/);
  assert.match(site, /Offline static triage with cited, verifiable reports/);
  assert.match(site, /quarscope-re\/sample-case-report\.md/);
  assert.match(site, /quarscope-re\/README\.md/);
});

test('QuarScope RE sample docs match the current product version and have no host paths', () => {
  const product = require('../src/re_product');
  const report = read('docs/quarscope-re/sample-report.md');
  const evidence = JSON.parse(read('docs/quarscope-re/sample-evidence.json'));
  const caseReport = read('docs/quarscope-re/sample-case-report.md').replace(/\r\n/g, '\n');
  const caseExportText = read('docs/quarscope-re/sample-case-export.json');
  const caseExport = JSON.parse(caseExportText);
  assert.match(report, new RegExp('QuarScope RE v' + product.VERSION.replace(/\./g, '\\.')));
  assert.equal(evidence.engine.name, 'QuarScope RE');
  assert.equal(evidence.engine.version, product.VERSION);
  assert.equal(evidence.markdownPath, 'docs/quarscope-re/sample-report.md');
  assert.match(caseReport, new RegExp('by QuarScope RE ' + product.VERSION.replace(/\./g, '\\.')));
  assert.equal(caseExport.schema, 'quarscope.re-case-export/1');
  assert.equal(caseExport.product.version, product.VERSION);
  assert.equal(caseExport.reportMarkdown, caseReport);
  for (const text of [report, JSON.stringify(evidence), caseReport, caseExportText]) {
    const plain = text.replace(/\\\\/g, '\\');
    assert.equal(/[A-Z]:\\Users\\(?!Public\\)/i.test(plain), false, 'sample docs must not contain local user paths');
  }
  const verify = require('../src/re_triage_verify');
  const checked = verify.verifyEvidence(path.join(ROOT, 'docs', 'quarscope-re', 'sample-evidence.json'), { report: path.join(ROOT, 'docs', 'quarscope-re', 'sample-report.md') });
  assert.equal(checked.ok, true, JSON.stringify(checked.checks.filter((c) => c.ok === false)));
  assert.ok(read('docs/quarscope-re/README.md').includes('QuarScope RE'));
  assert.ok(read('docs/quarscope-re/README.md').includes('THIRD_PARTY_NOTICES.md'));
  const testScript = read('docs/quarscope-re/WINDOWS-TEST-SCRIPT.md');
  assert.ok(testScript.includes('QuarScope-RE-' + product.VERSION + '-Setup.exe'));
  assert.match(testScript, /[a-f0-9]{64}/);
  assert.equal(testScript.includes('__SHA256__'), false);
  const notices = read('THIRD_PARTY_NOTICES.md');
  assert.match(notices, /## QuarScope RE/);
  assert.match(notices, /bundles no third-party reverse-engineering tools/);
  assert.ok(read('scripts/make-re-sample-docs.js').includes('sample-case-export.json'));
});

test('RE CI workflow runs the installer smoke and browser smoke', { skip: fs.existsSync(path.join(ROOT, '.github/workflows/re-check.yml')) ? false : 'repo-only workflow check (not shipped in npm tarball)' }, () => {
  const wf = read('.github/workflows/re-check.yml');
  assert.match(wf, /windows-latest/);
  assert.match(wf, /packaging\/build-re\.ps1/);
  assert.match(wf, /scripts\/smoke-re-installer\.ps1/);
  assert.match(wf, /scripts\/smoke-re-ui\.mjs/);
  assert.match(wf, /actions\/upload-artifact/);
  const smoke = read('scripts/smoke-re-installer.ps1');
  assert.match(smoke, /VERYSILENT/);
  assert.match(smoke, /api\/re\/cases/);
  assert.match(smoke, /unins000\.exe/);
  const ui = read('scripts/smoke-re-ui.mjs');
  assert.match(ui, /playwright-core/);
  assert.match(ui, /#newCaseForm/);
  assert.match(ui, /#btnTriage/);
  assert.match(ui, /#btnReport/);
  assert.match(ui, /#btnVerify/);
});

test('packaging/re/windows/quarscope-re.cmd launches the standalone CLI', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-re-cmd-'));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-re-cmd-data-'));
  try {
    fs.mkdirSync(path.join(dir, 'bin'));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.copyFileSync(path.join(ROOT, 'packaging', 're', 'windows', 'quarscope-re.cmd'), path.join(dir, 'quarscope-re.cmd'));
    fs.copyFileSync(path.join(ROOT, 'bin', 'quarscope-re.js'), path.join(dir, 'bin', 'quarscope-re.js'));
    fs.copyFileSync(path.join(ROOT, 'src', 're_product.js'), path.join(dir, 'src', 're_product.js'));
    const r = spawnSync(cmd, ['/c', path.join(dir, 'quarscope-re.cmd'), '--version'], {
      cwd: dir,
      env: Object.assign({}, process.env, { QUARSCOPE_DATA_DIR: data }),
      encoding: 'utf8',
      timeout: 60000,
    });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.trim(), require('../src/re_product').VERSION);
    assert.doesNotMatch(r.stderr, /Cannot find module|unexpected at this time/);
    assert.strictEqual(fs.existsSync(path.join(data)), true);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    try { fs.rmSync(data, { recursive: true, force: true }); } catch (e) {}
  }
});

test('Linux packages include AppStream metadata', () => {
  const version = require('../package.json').version;
  const template = read('packaging/linux/com.quarscope.harness.appdata.xml');
  assert.match(template, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(template, /<component type="desktop-application">/);
  assert.match(template, /<id>com\.quarscope\.harness<\/id>/);
  assert.match(template, /<metadata_license>CC0-1\.0<\/metadata_license>/);
  assert.match(template, /<project_license>MIT<\/project_license>/);
  assert.match(template, /<launchable type="desktop-id">com\.quarscope\.harness\.desktop<\/launchable>/);
  assert.match(template, /<release version="@VERSION@" date="@DATE@"\/>/);
  const rendered = template.replace(/@VERSION@/g, version).replace(/@DATE@/g, '2026-12-18');
  assert.doesNotMatch(rendered, /@[A-Z]+@/);
  assert.match(rendered, new RegExp('<release version="' + version.replace(/\./g, '\\.') + '" date="2026-12-18"/>'));
  for (const rel of ['packaging/linux/build-appimage.sh', 'packaging/linux/build-deb.sh']) {
    const script = read(rel);
    assert.match(script, /usr\/share\/metainfo/);
    assert.match(script, /packaging\/linux\/com\.quarscope\.harness\.appdata\.xml/);
    assert.match(script, /com\.quarscope\.harness\.appdata\.xml"/);
    assert.match(script, /com\.quarscope\.harness\.desktop/);
  }
  for (const rel of ['.github/workflows/linux.yml', '.github/workflows/release.yml']) {
    if (!fs.existsSync(path.join(ROOT, rel))) continue;
    assert.match(read(rel), /apt-get install -y squashfs-tools file appstream/);
  }
});

test('landing page has JSON-LD structured data with contact email', () => {
  const html = read('docs/index.html');
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(m, 'missing JSON-LD block');
  const data = JSON.parse(m[1]);
  const graph = data['@graph'] || [data];
  const org = graph.find((x) => x['@type'] === 'Organization');
  assert.ok(org, 'missing Organization');
  assert.equal(org.name, 'QuarScope');
  assert.equal(org.url, 'https://quarscope.com/');
  assert.equal(org.contactPoint[0].email, 'contact@quarscope.com');
  const site = graph.find((x) => x['@type'] === 'WebSite');
  assert.ok(site && site.url === 'https://quarscope.com/');
  const app = graph.find((x) => x['@type'] === 'SoftwareApplication');
  assert.ok(app, 'missing SoftwareApplication');
  assert.equal(app.name, 'QuarScope Harness');
  assert.equal(app.offers.price, '0');
  assert.ok(app.codeRepository.includes('github.com/user6811992/quarscope-harness'));
});
