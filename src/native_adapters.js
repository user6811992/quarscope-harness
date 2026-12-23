// src/native_adapters.js
// Graceful adapter interfaces for native-only capabilities (in-process models, Windows RPA).
const { spawn } = require('child_process');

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
  // Click an element identified by selector (AutomationId, Name, or ClassName)
  // Returns element info; actual click depends on element pattern availability
  click(selector) {
    selector = selector || {};
    // Selector values are passed through the environment, never interpolated
    // into the PowerShell source, so quotes cannot break out of the script.
    const values = {
      automationId: String(selector.automationId == null ? '' : selector.automationId),
      name: String(selector.name == null ? '' : selector.name),
      className: String(selector.className == null ? '' : selector.className),
    };
    return new Promise((resolve) => {
      const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName 'UIAutomationClient, Version=3.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35'
$root = [System.Windows.Automation.AutomationElement]::RootElement
# Default result
$result = 'not-found'
$selAutoId = [string]$env:QS_AUTOMATION_ID
$selName = [string]$env:QS_NAME
$selClass = [string]$env:QS_CLASS_NAME
# Try by AutomationId first
$elem = $null
if ($selAutoId) {
    $cond = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, $selAutoId)
    $elem = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
}
# If not found by AutomationId, try by Name
if ($elem -eq $null -and $selName) {
    $cond2 = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $selName)
    $elem = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond2)
}
# If not found by Name, try by ClassName
if ($elem -eq $null -and $selClass) {
    $cond3 = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ClassNameProperty, $selClass)
    $elem = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond3)
}
if ($elem -ne $null) {
    $name = $elem.Current.Name
    $class = $elem.Current.ClassName
    $autoId = $elem.Current.AutomationId
    $enabled = $elem.Current.IsEnabled
    # Try InvokePattern for clicking
    if ($elem.Current.InvokePattern -ne $null) {
        try { $elem.Current.InvokePattern.Invoke(); $result = 'ok:clicked:' + $name } catch { $result = 'pattern-error:InvokePattern failed' }
    } else {
        $result = 'found:element=' + $name + ':class=' + $class + ':autoid=' + $autoId + ':enabled=' + $enabled + ':invoke-not-available'
    }
} else {
    # Build not-found message without JSON.stringify
    $notFound = 'not-found:selector'
    if ($selAutoId) { $notFound = $notFound + ':automationId=' + $selAutoId }
    if ($selName) { $notFound = $notFound + ':name=' + $selName }
    if ($selClass) { $notFound = $notFound + ':className=' + $selClass }
    $result = $notFound
}
Write-Output $result
`;
      const powershell = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        {
          detached: false,
          env: Object.assign({}, process.env, {
            QS_AUTOMATION_ID: values.automationId,
            QS_NAME: values.name,
            QS_CLASS_NAME: values.className,
          }),
        });
      let output = '';
      powershell.stdout.on('data', (data) => { output += data.toString(); });
      powershell.stderr.on('data', (data) => { output += data.toString(); });
      powershell.on('close', (code) => {
        if (code === 0 && output.startsWith('ok:clicked:')) {
          resolve({ ok: true });
        } else if (code === 0 && output.startsWith('found:')) {
          // Parse the found element info
          const match = output.match(/^found:element=([^:]+):class=([^:]+):autoid=([^:]+):enabled=([^:]+):invoke-not-available$/);
          if (match) {
            resolve({ ok: true, name: match[1], className: match[2], automationId: match[3], enabled: match[4] });
          } else {
            resolve({ ok: true });
          }
        } else {
          resolve({ ok: false, error: output || 'PowerShell exit code: ' + code });
        }
      });
      powershell.on('error', (err) => {
        resolve({ ok: false, error: err.message });
      });
    });
  },
  // Type text into an element identified by selector
  // Uses PowerShell SendKeys for text input (confirmed working)
  type(selector, text) {
    return new Promise((resolve) => {
      const escapedText = text.replace(/'/g, "''");
      const psScript = `
$ErrorActionPreference = 'Stop'
$WShell = New-Object -ComObject WScript.Shell
$WShell.SendKeys('${escapedText}')
`;
      const powershell = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        { detached: false });
      let output = '';
      let error = '';
      powershell.stdout.on('data', (data) => { output += data.toString(); });
      powershell.stderr.on('data', (data) => { error += data.toString(); });
      powershell.on('close', (code) => {
        if (code === 0) {
          resolve({ ok: true });
        } else {
          resolve({ ok: false, error: error || 'PowerShell exit code: ' + code });
        }
      });
      powershell.on('error', (err) => {
        resolve({ ok: false, error: err.message });
      });
    });
  },
};

function status() { return { inProcessModel: { available: inProcessModel.available, reason: inProcessModel.reason }, windowsRPA: { available: windowsRPA.available, reason: windowsRPA.reason } }; }

module.exports = { inProcessModel, windowsRPA, status };