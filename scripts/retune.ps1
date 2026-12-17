# scripts/retune.ps1
# Sweep llama.cpp configurations, pick the fastest, write it to data/local.json.
# Stops the watchdog and main stack, runs each candidate, then restores the stack.
# Single GPU:  powershell -File scripts\retune.ps1
# Two GPUs:    ... -Devices "0,1" -TensorSplits "1,1;2,1;1,2" -SplitModes "layer;row"
# New model:   ... -Model "C:\models\other.gguf"
param(
  [string]$Model = '',
  [string]$NCpuMoe = '28,32,34,36,38,40',
  [string]$TensorSplits = '',
  [string]$SplitModes = '',
  [string]$Devices = '',
  [int]$MainGpu = -1,
  [string]$Fit = '',
  [int]$Runs = 2,
  [int]$Context = 0,
  [string]$Extra = '',
  [int]$Port = 8080,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$cfgPath = Join-Path $Root 'data\local.json'
$bench = Join-Path $PSScriptRoot 'bench-llama.ps1'
$launch = Join-Path $PSScriptRoot 'launch-quarscope.ps1'
$vbs = Join-Path ([Environment]::GetFolderPath('Startup')) 'QuarScope Watchdog.vbs'
$cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
$modelPath = if ($Model) { $Model } else { $cfg.model }
if (-not $modelPath) { throw 'model path missing; pass -Model or set data/local.json' }

$nList = $NCpuMoe.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' }
$splitList = if ($TensorSplits) { $TensorSplits.Split(';') | ForEach-Object { $_.Trim() } } else { @('') }
$modeList = if ($SplitModes) { $SplitModes.Split(';') | ForEach-Object { $_.Trim() } } else { @('') }
$candidates = @()
foreach ($n in $nList) {
  foreach ($ts in $splitList) {
    foreach ($sm in $modeList) {
      $candidates += [pscustomobject]@{ nCpuMoe = [int]$n; tensorSplit = $ts; splitMode = $sm }
    }
  }
}

Write-Host ("model:    " + $modelPath)
Write-Host ("devices:  " + ($(if ($Devices) { $Devices } else { 'all' })))
Write-Host ("candidates: " + $candidates.Count)
$candidates | ForEach-Object { Write-Host ("  nCpuMoe={0} ts={1} sm={2}" -f $_.nCpuMoe, $_.tensorSplit, $_.splitMode) }
if ($DryRun) { Write-Host 'dry run: no model started, local.json untouched'; exit 0 }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$benchDir = Join-Path $Root 'data\bench'
New-Item -ItemType Directory -Force $benchDir | Out-Null
$backup = Join-Path $benchDir "local-$stamp.backup.json"
Copy-Item $cfgPath $backup

$watchdog = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'watchdog\.ps1' })
$watchdog | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'launch-quarscope\.ps1' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'src\\index\.js' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }
Get-Process llama-server -ErrorAction SilentlyContinue | Stop-Process -Force
for ($i = 0; $i -lt 30; $i++) {
  $listening = Get-NetTCPConnection -LocalPort 3000,8080 -State Listen -ErrorAction SilentlyContinue
  if (-not $listening) { break }
  Start-Sleep 1
}
Start-Sleep 2

$results = @()
$success = $false
try {
  $i = 0
  foreach ($c in $candidates) {
    $i += 1
    $safe = ($c.tensorSplit -replace ',', '_')
    $out = Join-Path $benchDir ("$stamp-$i-n$($c.nCpuMoe)-ts$safe-sm$($c.splitMode).json")
    $benchArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $bench, '-Model', $modelPath, '-Port', "$Port", '-Runs', "$Runs", '-Out', $out, '-NCpuMoe', "$($c.nCpuMoe)")
    if ($c.tensorSplit) { $benchArgs += @('-TensorSplit', $c.tensorSplit) }
    if ($c.splitMode) { $benchArgs += @('-SplitMode', $c.splitMode) }
    if ($Devices) { $benchArgs += @('-Devices', $Devices) }
    if ($MainGpu -ge 0) { $benchArgs += @('-MainGpu', "$MainGpu") }
    if ($Fit) { $benchArgs += @('-Fit', $Fit) }
    if ($Context -gt 0) { $benchArgs += @('-Context', "$Context") }
    if ($Extra) { $benchArgs += @('-Extra', $Extra) }
    Write-Host ("`n=== candidate {0}/{1}: nCpuMoe={2} ts={3} sm={4}" -f $i, $candidates.Count, $c.nCpuMoe, $c.tensorSplit, $c.splitMode)
    & powershell @benchArgs
    if (Test-Path $out) {
      try { $results += (Get-Content $out -Raw | ConvertFrom-Json) } catch {}
    }
  }

  $winner = $results | Where-Object { $_.ok } | Sort-Object median -Descending | Select-Object -First 1
  if (-not $winner) { throw 'no candidate succeeded' }

  $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
  $cfg.nCpuMoe = [int]$winner.nCpuMoe
  if ($winner.tensorSplit) { $cfg | Add-Member -NotePropertyName tensorSplit -NotePropertyValue $winner.tensorSplit -Force }
  else { $cfg.PSObject.Properties.Remove('tensorSplit') }
  if ($winner.splitMode) { $cfg | Add-Member -NotePropertyName splitMode -NotePropertyValue $winner.splitMode -Force }
  else { $cfg.PSObject.Properties.Remove('splitMode') }
  if ($Devices) { $cfg | Add-Member -NotePropertyName devices -NotePropertyValue $Devices -Force }
  if ($MainGpu -ge 0) { $cfg | Add-Member -NotePropertyName mainGpu -NotePropertyValue $MainGpu -Force }
  if ($Fit) { $cfg | Add-Member -NotePropertyName fit -NotePropertyValue $Fit -Force }
  if ($Context -gt 0) { $cfg.context = $Context }
  if ($Model) { $cfg.model = $Model }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($cfgPath, ($cfg | ConvertTo-Json -Depth 6), $utf8NoBom)

  $summary = [pscustomobject]@{
    timestamp = $stamp
    model = $modelPath
    devices = $Devices
    winner = $winner
    results = $results
  }
  $summaryPath = Join-Path $benchDir "retune-$stamp.json"
  $summary | ConvertTo-Json -Depth 6 | Set-Content $summaryPath -Encoding UTF8
  $success = $true
  Write-Host ("`nWINNER: nCpuMoe={0} tensorSplit={1} splitMode={2} median={3:N2} tok/s" -f $winner.nCpuMoe, $winner.tensorSplit, $winner.splitMode, $winner.median)
  Write-Host ("written: " + $cfgPath)
  Write-Host ("results: " + $summaryPath)
} catch {
  Write-Host ("retune failed: " + $_.Exception.Message) -ForegroundColor Red
  Copy-Item $backup $cfgPath -Force
  Write-Host 'local.json restored'
  throw
} finally {
  # Wait for the benchmark server to release the port before restoring.
  for ($i = 0; $i -lt 30; $i++) {
    $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    $llamas = Get-Process llama-server -ErrorAction SilentlyContinue
    if (-not $listener -and -not $llamas) { break }
    if ($llamas) { $llamas | Stop-Process -Force }
    Start-Sleep 1
  }
  Remove-Item (Join-Path $Root 'data\launch.lock'), (Join-Path $Root 'data\small.lock') -Force -ErrorAction SilentlyContinue
  & powershell -NoProfile -ExecutionPolicy Bypass -File $launch -NoBrowser
  $up = $false
  for ($i = 0; $i -lt 30; $i++) {
    try { $r = Invoke-WebRequest 'http://127.0.0.1:3000/api/version' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $up = $true; break } } catch {}
    Start-Sleep 2
  }
  if (Test-Path $vbs) {
    Start-Process wscript.exe -ArgumentList "`"$vbs`"" `
      -RedirectStandardOutput (Join-Path $Root 'data\retune-watchdog.log') `
      -RedirectStandardError (Join-Path $Root 'data\retune-watchdog.err.log')
  }
  Write-Host ("stack restored: " + $up)
  if (-not $success) { exit 1 }
}
