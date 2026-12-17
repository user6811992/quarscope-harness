// scripts/smoke-re-ui.mjs
// Browser smoke for the QuarScope RE case workspace (/re.html).
// Requires playwright-core and a locally installed Edge/Chrome/Chromium.
// Flow: create case -> upload sample -> triage -> report -> verify -> export.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function findBrowser() {
  const env = process.env;
  const candidates = [];
  if (env.BROWSER_PATH) candidates.push(env.BROWSER_PATH);
  if (process.platform === 'win32') {
    candidates.push(
      path.join(env['ProgramFiles(x86)'] || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(env['ProgramFiles'] || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(env['ProgramFiles'] || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(env['LOCALAPPDATA'] || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
  }
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const port = srv.address().port; srv.close(() => resolve(port)); });
  });
}

function sampleBytes() {
  const buf = Buffer.alloc(0x200);
  buf.write('MZ', 0, 'latin1');
  buf.writeUInt32LE(0x40, 0x3c);
  buf.write('PE\u0000\u0000', 0x40, 'latin1');
  buf.write('http://smoke.invalid/gate.php\nschtasks /create /tn Updater\npowershell -enc SQBFAFgA', 0x100, 'latin1');
  return buf;
}

async function main() {
  let chromium;
  try { ({ chromium } = await import('playwright-core')); }
  catch (e) { console.error('playwright-core is required: npm install --no-save playwright-core'); process.exit(2); }
  const executablePath = findBrowser();
  if (!executablePath) { console.error('No local Edge/Chrome/Chromium found (set BROWSER_PATH).'); process.exit(2); }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quarscope-re-ui-'));
  const dataDir = path.join(tmp, 'data');
  const samplePath = path.join(tmp, 'lure.exe');
  fs.mkdirSync(dataDir, { recursive: true });
  // Connect the local quarscope-re-mcp product server so the Harness MCP modal
  // renders Online/Local badges, usage, and budget controls in the smoke test.
  fs.writeFileSync(path.join(dataDir, 'mcp.json'), JSON.stringify({
    servers: [{
      name: 're-mcp', description: 'QuarScope RE local MCP server', enabled: true, transport: 'stdio',
      command: process.execPath, args: [path.join(ROOT, 'bin', 'quarscope-re-mcp.js'), '--profile', 'analyst'],
    }],
  }, null, 2));
  fs.writeFileSync(samplePath, sampleBytes());
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'index.js'), '--web'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { QUARSCOPE_DATA_DIR: dataDir, QUARSCOPE_PORT: String(port), PORT: String(port), HOST: '127.0.0.1', QUARSCOPE_AUTO_START_OLLAMA: 'false' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let booted = false;
  let out = '';
  child.stdout.on('data', (d) => { out += d.toString(); if (/Web UI at/.test(out)) booted = true; });
  child.stderr.on('data', (d) => { out += d.toString(); });
  const deadline = Date.now() + 15000;
  while (!booted && Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('server exited during boot: ' + out.slice(0, 500));
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!booted) throw new Error('server did not boot: ' + out.slice(0, 500));

  let browser;
  try {
    browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
    const base = 'http://127.0.0.1:' + port;
    await page.goto(base + '/re.html', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#newCaseForm');
    await page.fill('#caseName', 'Browser smoke case');
    await page.fill('#caseDescription', 'Playwright smoke flow');
    await page.click('#newCaseForm button[type="submit"]');
    await page.waitForSelector('#caseBody:not([hidden])');
    await page.waitForFunction(() => {
      const h = document.getElementById('caseTitle');
      return h && h.textContent.includes('Browser smoke case');
    });

    await page.setInputFiles('#filePicker', samplePath);
    await page.waitForFunction(() => {
      const rows = document.querySelectorAll('table.artifacts tbody tr');
      return rows.length === 1 && rows[0].textContent.includes('lure.exe');
    });
    await page.waitForSelector('#btnTriage:not([disabled])');
    await page.click('#btnTriage');
    await page.waitForSelector('.pill-good');
    await page.waitForSelector('#btnReport:not([disabled])');
    await page.click('#btnReport');
    await page.waitForSelector('#reportPanel .md-h1');
    const reportText = await page.textContent('#reportPanel');
    if (!reportText.includes('Case report') || !reportText.includes('Citations')) throw new Error('rendered report is missing expected sections');
    await page.waitForSelector('#btnVerify:not([disabled])');
    await page.click('#btnVerify');
    await page.waitForSelector('.verify-ok');
    await page.waitForSelector('#playbookBody ol.playbook-steps li');
    const stepCount = await page.locator('#playbookBody ol.playbook-steps li').count();
    if (stepCount < 3) throw new Error('expected playbook steps, got ' + stepCount);

    // Artifact viewer opens from the table and shows triage details.
    await page.click('[data-view-artifact]');
    await page.waitForSelector('#artifactViewer:not([hidden])');
    const viewerText = await page.textContent('#artifactViewer');
    if (!viewerText.includes('Findings') || !viewerText.includes('SHA-256')) throw new Error('artifact viewer missing details');
    if (!viewerText.includes('External analyzer (optional, user-installed)')) throw new Error('artifact viewer missing optional analyzer section');
    await page.click('#viewerClose');
    await page.waitForFunction(() => document.getElementById('artifactViewer').hidden);

    // Wave 3C case board and playbook library controls.
    const boardText = await page.textContent('#boardSection');
    if (!boardText.includes('Case board')) throw new Error('case board missing');
    await page.waitForSelector('#playbookSelect');
    const pbOptions = await page.locator('#playbookSelect option').count();
    if (pbOptions < 5) throw new Error('expected playbook library options, got ' + pbOptions);

    // Notes + timeline.
    await page.fill('#noteText', 'Smoke analyst note');
    await page.click('#noteForm button[type="submit"]');
    await page.waitForFunction(() => {
      const body = document.getElementById('caseBody');
      return body && body.textContent.includes('Smoke analyst note');
    });

    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btnExportMd')]);
    const downloadPath = await download.path();
    const exported = fs.readFileSync(downloadPath, 'utf8');
    if (!download.suggestedFilename().endsWith('.md') || !exported.includes('# Case report')) throw new Error('markdown export download failed');
    const [jsonDownload] = await Promise.all([page.waitForEvent('download'), page.click('#btnExportJson')]);
    const bundle = JSON.parse(fs.readFileSync(await jsonDownload.path(), 'utf8'));
    if (bundle.schema !== 'quarscope.re-case-export/1') throw new Error('json export bundle schema mismatch');
    if (JSON.stringify(bundle).includes(dataDir)) throw new Error('json export leaked the data directory path');
    const [pdfDownload] = await Promise.all([page.waitForEvent('download'), page.click('#btnExportPdf')]);
    if (!pdfDownload.suggestedFilename().endsWith('.pdf')) throw new Error('pdf export filename mismatch');
    const pdfBuf = fs.readFileSync(await pdfDownload.path());
    if (pdfBuf.slice(0, 8).toString('latin1') !== '%PDF-1.4') throw new Error('pdf export is not a PDF');
    await page.selectOption('#exportFormat', 'stix');
    const [stixDownload] = await Promise.all([page.waitForEvent('download'), page.click('#btnExportMore')]);
    if (!stixDownload.suggestedFilename().endsWith('-stix.json')) throw new Error('stix export filename mismatch: ' + stixDownload.suggestedFilename());
    const stixText = fs.readFileSync(await stixDownload.path(), 'utf8');
    const stix = JSON.parse(stixText);
    if (stix.type !== 'bundle' || !Array.isArray(stix.objects) || !stix.objects.some((o) => o.type === 'indicator')) throw new Error('stix export bundle invalid');
    if (stixText.includes(dataDir)) throw new Error('stix export leaked the data directory path');

    // Adding another sample after a report shows the regenerate-on-change notice.
    const secondSample = path.join(tmp, 'second.bin');
    fs.writeFileSync(secondSample, Buffer.from('second smoke sample'));
    await page.setInputFiles('#filePicker', secondSample);
    await page.waitForSelector('.notice');
    const noticeText = await page.textContent('.notice');
    if (!noticeText.includes('Case changed since the last report')) throw new Error('stale report notice missing');
    if (pageErrors.length) throw new Error('page errors: ' + pageErrors.join('; '));

    // Harness UI still renders and links to /re.html; Settings -> Backend tab mounts.
    // Configure a backend so the first-run onboarding wizard does not replace the shell.
    await fetch(base + '/api/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ BACKEND_TYPE: 'openai', BACKEND_URL: 'http://127.0.0.1:9/v1', QUARSCOPE_MODEL: 'smoke' }),
    });
    const harness = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    const harnessErrors = [];
    harness.on('pageerror', (e) => harnessErrors.push(String((e && e.message) || e)));
    await harness.addInitScript(() => { try { localStorage.setItem('onboarded', '1'); } catch (e) {} });
    await harness.goto(base + '/', { waitUntil: 'domcontentloaded' });
    await harness.waitForSelector('.navrail', { timeout: 15000 });
    const navText = await harness.textContent('.navrail');
    if (!navText.includes('RE Cases')) throw new Error('Harness navrail is missing the RE Cases link');
    await harness.click('button[aria-label="Settings"]');
    await harness.waitForSelector('.tab-bar');
    await harness.getByRole('button', { name: 'Backend', exact: true }).click();
    await harness.waitForFunction(() => document.body.textContent.includes('Backend setup & lifecycle'));
    // Wave 4.1: MCP modal shows the connected local product server, badge, usage and budget controls.
    await harness.keyboard.press('Escape');
    await harness.waitForSelector('button[title="MCP servers"]');
    await harness.click('button[title="MCP servers"]');
    await harness.waitForFunction(() => {
      const t = document.body.textContent || '';
      return t.includes('MCP Servers') && t.includes('re-mcp') && t.includes('Save budget') && t.includes('Local');
    });
    if (harnessErrors.length) throw new Error('Harness UI page errors: ' + harnessErrors.join('; '));
    await harness.close();
    if (process.env.RE_UI_SMOKE_SHOT) {
      fs.mkdirSync(path.dirname(process.env.RE_UI_SMOKE_SHOT), { recursive: true });
      await page.screenshot({ path: process.env.RE_UI_SMOKE_SHOT, fullPage: true });
    }
    console.log('browser smoke passed: create -> upload -> triage -> report -> verify -> export (' + executablePath + ')');
  } finally {
    if (browser) await browser.close().catch(() => {});
    try { child.kill(); } catch (e) {}
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
}

main().catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });
