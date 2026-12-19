param([switch]$NoBrowser)
# QuarScope launcher: start llama-server (if needed) + web UI, then open the browser.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$env:QUARSCOPE_PROJECT_ROOT = Split-Path -Parent $Root
$env:QUARSCOPE_PROJECT_ROOT_ALLOWLIST = Split-Path -Parent $Root
$url = 'http://127.0.0.1:3000/'
$llamaUrl = 'http://127.0.0.1:8080/health'

function IsUp($u) {
  try {
    $r = Invoke-WebRequest $u -UseBasicParsing -TimeoutSec 2
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

# Optional secondary endpoint (data\local.json "small"): start it detached so a
# slow load never delays the main stack.
$smallLaunch = Join-Path $PSScriptRoot 'launch-small.ps1'
try {
  $smallCfg = (Get-Content (Join-Path $Root 'data\local.json') -Raw | ConvertFrom-Json).small
  if ((Test-Path $smallLaunch) -and $smallCfg.model -and -not (IsUp 'http://127.0.0.1:8081/health')) {
    Start-Process powershell -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$smallLaunch`"" -WindowStyle Hidden `
      -RedirectStandardOutput (Join-Path $Root 'data\small-launch.log') `
      -RedirectStandardError (Join-Path $Root 'data\small-launch.err.log')
  }
} catch {}

# Already fully running with current code? Just open it. A server started before
# the newest src/*.js edit would keep serving stale code, so compare mtimes.
$runningPid = (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess
$started = if ($runningPid) { (Get-Process -Id $runningPid -ErrorAction SilentlyContinue).StartTime } else { $null }
$newest = Get-ChildItem (Join-Path $Root 'src') -Recurse -File -Filter *.js -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$fresh = $started -and $newest -and ($started -gt $newest.LastWriteTime)
if ((IsUp $url) -and (IsUp $llamaUrl) -and $fresh) {
  if (-not $NoBrowser) { Start-Process $url }
  exit 0
}

# One server only: a stale harness process can hold the port while data\web.pid
# points at a dead one, so the next launch silently serves old code.
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'src\\index\.js' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }
Start-Sleep 2

# One launch at a time: a manual restart and the watchdog can race and start two
# llama-server processes on the same port.
$lock = Join-Path $Root 'data\launch.lock'
if (Test-Path $lock) {
  $age = (Get-Date) - (Get-Item $lock).LastWriteTime
  if ($age.TotalSeconds -lt 120) { Write-Host 'launch already in progress'; exit 0 }
}
New-Item -ItemType Directory -Force (Join-Path $Root 'data') | Out-Null
Set-Content -Path $lock -Value (Get-Date -Format o)

# Web is up but the model backend is down: restart the whole stack.
if ((IsUp $url) -and -not (IsUp $llamaUrl)) {
  $pidFile = Join-Path $Root 'data\web.pid'
  if (Test-Path $pidFile) {
    $oldPid = (Get-Content $pidFile -Raw).Trim()
    try { taskkill /PID $oldPid /T /F | Out-Null } catch {}
    Start-Sleep 3
  }
}

New-Item -ItemType Directory -Force (Join-Path $Root 'data') | Out-Null
# Optional outbound proxy for cloud backends: data/local.json {"proxy": "http://..."}
# Node 26 honors HTTPS_PROXY natively when NODE_USE_ENV_PROXY=1. NO_PROXY keeps
# llama-server and the web UI on 127.0.0.1 direct.
$localFile = Join-Path $Root 'data\local.json'
if (Test-Path $localFile) {
  try {
    $proxyUrl = (Get-Content $localFile -Raw | ConvertFrom-Json).proxy
    if ($proxyUrl) {
      $env:HTTPS_PROXY = $proxyUrl
      $env:HTTP_PROXY = $proxyUrl
      $env:NO_PROXY = '127.0.0.1,localhost'
      $env:NODE_USE_ENV_PROXY = '1'
    }
  } catch {}
}
$outLog = Join-Path $Root 'data\web.log'
$errLog = Join-Path $Root 'data\web.err.log'
# Rotate so a crash keeps its trace after the next start.
foreach ($f in @($outLog, $errLog)) { if (Test-Path $f) { Move-Item $f ($f + '.prev') -Force -ErrorAction SilentlyContinue } }
$proc = Start-Process -FilePath 'node' -ArgumentList 'src\index.js', '--stack', '--web' -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru
Set-Content (Join-Path $Root 'data\web.pid') $proc.Id

$ok = $false
for ($i = 0; $i -lt 600; $i++) {
  Start-Sleep 1
  try {
    $r = Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 2
    if ($r.StatusCode -eq 200) { $ok = $true; break }
  } catch {}
  if ($proc.HasExited) { break }
}

if (-not $ok -and $proc.HasExited) {
  Remove-Item $lock -Force -ErrorAction SilentlyContinue
  Write-Host 'QuarScope did not start. Run: node src\index.js --stack --web'
  exit 1
}
if (-not $ok) {
  Write-Host "QuarScope is still starting (pid $($proc.Id)); the UI opens when it is ready."
}
Remove-Item $lock -Force -ErrorAction SilentlyContinue
if (-not $NoBrowser) { Start-Process $url }
