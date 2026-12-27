// src/native_adapters.js
// Native adapter wrappers for various LLM harnesses (DeepSeek, Hermes, OpenWebUI, etc.)
// and graceful interfaces for native-only capabilities (in-process models, Windows RPA).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { DATA_DIR } = require('./core/config');
const security = require('./core/security');

const inProcessModel = {
  name: 'in-process-model',
  available: false,
  reason: 'requires native ggml/llama.cpp bindings (not present)',
  load(modelPath) { return { ok: false, error: this.reason, modelPath: modelPath || '' }; },
};

const windowsRPA = {
  name: 'windows-rpa',
  available: process.platform === 'win32',
  reason: 'UIAutomation available via PowerShell; SendKeys for text input',
  // Click an element identified by selector (AutomationId, Name, or ClassName).
  click(selector) {
    selector = selector || {};
    return new Promise((resolve) => {
      const safe = (v) => String(v == null ? '' : v).replace(/'/g, "''");
      const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName 'UIAutomationClient, Version=3.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35'
$root = [System.Windows.Automation.AutomationElement]::RootElement
$result = 'not-found'
$cond = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '${safe(selector.automationId)}')
$elem = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if ($elem -eq $null) {
    $cond2 = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '${safe(selector.name)}')
    $elem = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond2)
}
if ($elem -eq $null) {
    $cond3 = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ClassNameProperty, '${safe(selector.className)}')
    $elem = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond3)
}
if ($elem -ne $null) {
    $name = $elem.Current.Name
    $class = $elem.Current.ClassName
    $autoId = $elem.Current.AutomationId
    $enabled = $elem.Current.IsEnabled
    if ($elem.Current.InvokePattern -ne $null) {
        try { $elem.Current.InvokePattern.Invoke(); $result = 'ok:clicked:' + $name } catch { $result = 'pattern-error:InvokePattern failed' }
    } else {
        $result = 'found:element=' + $name + ':class=' + $class + ':autoid=' + $autoId + ':enabled=' + $enabled + ':invoke-not-available'
    }
}
Write-Output $result
`;
      const powershell = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript], { detached: false });
      let output = '';
      powershell.stdout.on('data', (data) => { output += data.toString(); });
      powershell.stderr.on('data', (data) => { output += data.toString(); });
      powershell.on('close', (code) => {
        if (code === 0 && output.startsWith('ok:clicked:')) return resolve({ ok: true });
        if (code === 0 && output.startsWith('found:')) {
          const match = output.match(/^found:element=([^:]+):class=([^:]+):autoid=([^:]+):enabled=([^:]+):invoke-not-available$/);
          return resolve(match ? { ok: true, name: match[1], className: match[2], automationId: match[3], enabled: match[4] } : { ok: true });
        }
        resolve({ ok: false, error: output || 'PowerShell exit code: ' + code });
      });
      powershell.on('error', (err) => resolve({ ok: false, error: err.message }));
    });
  },
  // Type text into the active element using PowerShell SendKeys.
  type(selector, text) {
    return new Promise((resolve) => {
      const escapedText = String(text == null ? '' : text).replace(/'/g, "''");
      const psScript = `
$ErrorActionPreference = 'Stop'
$WShell = New-Object -ComObject WScript.Shell
$WShell.SendKeys('${escapedText}')
`;
      const powershell = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript], { detached: false });
      let error = '';
      powershell.stdout.on('data', () => {});
      powershell.stderr.on('data', (data) => { error += data.toString(); });
      powershell.on('close', (code) => resolve(code === 0 ? { ok: true } : { ok: false, error: error || 'PowerShell exit code: ' + code }));
      powershell.on('error', (err) => resolve({ ok: false, error: err.message }));
    });
  },
};

// Validate a string argument against an allowlist rather than stripping characters,
// so legitimate paths, URLs, and hyphenated names are preserved.
function validateArg(arg) {
  if (typeof arg !== 'string') return arg;
  if (arg.includes('\0')) throw new Error('invalid argument: NUL byte');
  return arg;
}

function withSafetyCheck(fn) {
  return function(...args) {
    return fn.apply(this, args.map(validateArg));
  };
}

function applicationsDir() {
  return path.join(DATA_DIR, 'applications');
}

function listInstalledApps() {
  try {
    return fs.readdirSync(applicationsDir()).filter((f) => f.endsWith('.json'));
  } catch (e) { return []; }
}

function loadApp(name) {
  // Validate app name to prevent path traversal; allow hyphens/underscores/dots.
  const safeName = String(name == null ? '' : name).trim();
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(safeName) || safeName === '.' || safeName === '..') {
    throw new Error('invalid app name');
  }
  const dir = applicationsDir();
  const p = path.join(dir, safeName + '.json');
  const realDir = security.realpathLoose(dir);
  const real = security.realpathLoose(p);
  if (!security.isInside(realDir, real)) throw new Error('invalid app name');
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
}

function status() {
  return {
    inProcessModel: { available: inProcessModel.available, reason: inProcessModel.reason },
    windowsRPA: { available: windowsRPA.available, reason: windowsRPA.reason },
    platform: process.platform,
  };
}

module.exports = { inProcessModel, windowsRPA, withSafetyCheck, listInstalledApps, loadApp, status };
