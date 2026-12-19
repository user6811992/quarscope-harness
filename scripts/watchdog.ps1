# scripts/watchdog.ps1
# Keep the local stack alive: if the web UI or llama-server stops answering,
# restart through the normal launcher and record why.
param(
  [int]$IntervalSeconds = 30,
  [switch]$Once,
  [switch]$Install,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
$Log = Join-Path $Root 'data\watchdog.log'
$Launch = Join-Path $PSScriptRoot 'launch-quarscope.ps1'
$SmallLaunch = Join-Path $PSScriptRoot 'launch-small.ps1'
$hasSmall = $false
try {
  $localCfg = Get-Content (Join-Path $Root 'data\local.json') -Raw | ConvertFrom-Json
  $hasSmall = [bool]($localCfg.small -and $localCfg.small.model)
} catch {}
$TaskName = 'QuarScope Watchdog'
$Startup = [Environment]::GetFolderPath('Startup')
$Vbs = Join-Path $Startup 'QuarScope Watchdog.vbs'

# One watchdog per session; a named mutex survives command-line self-matches.
$mutex = $null
if (-not $Install -and -not $Uninstall -and -not $Once) {
  $mutex = New-Object System.Threading.Mutex($false, 'Local\QuarScopeWatchdog')
  if (-not $mutex.WaitOne(0)) { exit 0 }
}

if ($Install) {
  $inner = 'powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
  $vbsText = 'Set sh = CreateObject("WScript.Shell")' + "`r`n" + 'sh.Run "' + $inner.Replace('"', '""') + '", 0, False'
  Set-Content -Path $Vbs -Value $vbsText -Encoding ASCII
  Start-Process wscript.exe -ArgumentList ('"' + $Vbs + '"')
  Write-Host "installed at logon and started: $Vbs"
  exit 0
}
if ($Uninstall) {
  Remove-Item -Path $Vbs -Force -ErrorAction SilentlyContinue
  Write-Host "removed: $Vbs"
  exit 0
}

function Write-Log([string]$msg) {
  $line = "$(Get-Date -Format o) $msg"
  Write-Host $line
  try { Add-Content -Path $Log -Value $line -Encoding UTF8 } catch {}
}

function Test-Url([string]$url) {
  try {
    $r = Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 3
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

function Check-And-Repair {
  $web = Test-Url 'http://127.0.0.1:3000/'
  $llama = Test-Url 'http://127.0.0.1:8080/health'
  if ($web -and $llama) {
    if ($hasSmall -and -not (Test-Url 'http://127.0.0.1:8081/health')) {
      Write-Log 'small model down -> starting'
      try { & $SmallLaunch | Out-Null } catch { Write-Log "small launcher failed: $($_.Exception.Message)" }
      Write-Log "small after start: $(Test-Url 'http://127.0.0.1:8081/health')"
    }
    return $true
  }
  Write-Log "down: web=$web llama=$llama -> restarting"
  try {
    & $Launch -NoBrowser | Out-Null
  } catch {
    Write-Log "launcher failed: $($_.Exception.Message)"
  }
  Start-Sleep -Seconds 20
  $web2 = Test-Url 'http://127.0.0.1:3000/'
  $llama2 = Test-Url 'http://127.0.0.1:8080/health'
  Write-Log "after restart: web=$web2 llama=$llama2"
  return ($web2 -and $llama2)
}

Write-Log "watchdog started (interval ${IntervalSeconds}s)"
if ($Once) {
  $ok = Check-And-Repair
  if ($ok) { Write-Log 'stack healthy' }
  exit ([int](-not $ok))
}

while ($true) {
  $ok = Check-And-Repair
  if (-not $ok) { Start-Sleep -Seconds 60 } else { Start-Sleep -Seconds $IntervalSeconds }
}
