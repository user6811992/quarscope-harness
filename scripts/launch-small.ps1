# scripts/launch-small.ps1
# Start the optional secondary llama-server described by data/local.json "small".
# Idempotent: exits 0 when it is already healthy or when no small model is configured.
param([int]$Port = 0)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$cfgPath = Join-Path $Root 'data\local.json'
if (-not (Test-Path $cfgPath)) { exit 0 }
$cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
$s = $cfg.small
if (-not $s -or -not $s.model) { exit 0 }
if (-not $cfg.llamaBin) { Write-Host 'llamaBin missing'; exit 1 }

$port = if ($Port -gt 0) { $Port } elseif ($s.port) { [int]$s.port } else { 8081 }
function Test-Small {
  try { (Invoke-WebRequest "http://127.0.0.1:$port/health" -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 }
  catch { $false }
}
if (Test-Small) { exit 0 }

$lock = Join-Path $Root 'data\small.lock'
if (Test-Path $lock) {
  $age = (Get-Date) - (Get-Item $lock).LastWriteTime
  $owner = 0
  try { $owner = [int]((Get-Content $lock -Raw).Trim()) } catch {}
  $alive = $owner -and (Get-Process -Id $owner -ErrorAction SilentlyContinue)
  # A live owner is still loading: give it a moment. A dead owner left a stale
  # lock (killed mid-launch), so take it over instead of failing forever.
  if ($alive -and $age.TotalSeconds -lt 120) {
    for ($i = 0; $i -lt 20; $i++) { Start-Sleep 1; if (Test-Small) { exit 0 } }
    exit 0
  }
  Remove-Item $lock -Force -ErrorAction SilentlyContinue
}
New-Item -ItemType Directory -Force (Join-Path $Root 'data') | Out-Null
Set-Content -Path $lock -Value $PID

try {
  $ngl = if ($s.nGpuLayers) { [int]$s.nGpuLayers } else { 99 }
  $ctx = if ($s.context) { [int]$s.context } else { 8192 }
  $ub = if ($s.ubatch) { [int]$s.ubatch } else { 2048 }
  $reasoning = if ($s.reasoning) { [string]$s.reasoning } else { 'off' }
  $args = @('-m', $s.model, '-ngl', "$ngl", '-c', "$ctx", '-np', '1', '-ub', "$ub", '-fa', 'on',
    '--jinja', '--reasoning', $reasoning, '--host', '127.0.0.1', '--port', "$port")
  if ($s.device) { $args += @('--device', [string]$s.device) }
  if ($s.kvType) { $args += @('-ctk', [string]$s.kvType, '-ctv', [string]$s.kvType) }
  $proc = Start-Process -FilePath ($(if ($s.bin) { [string]$s.bin } else { $cfg.llamaBin })) -ArgumentList $args -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $Root "data\small-$port.log") `
    -RedirectStandardError (Join-Path $Root "data\small-$port.err.log")
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep 1
    if ($proc.HasExited) { Write-Host "small server exited $($proc.ExitCode)"; exit 1 }
    if (Test-Small) { Write-Host "small server up: port $port pid $($proc.Id)"; exit 0 }
  }
  Write-Host 'small server did not become healthy'
  exit 1
} finally {
  try { if ((Get-Content $lock -Raw).Trim() -eq "$PID") { Remove-Item $lock -Force } } catch {}
}
