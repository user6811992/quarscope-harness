# scripts/smoke-re-installer.ps1
# Build-agnostic installer smoke test: optionally build, then silently install
# QuarScope RE into a temp directory, check files/CLI/web UI, and uninstall.
# Usage: .\scripts\smoke-re-installer.ps1 [-InstallerPath <exe>] [-Build]
param(
  [string]$InstallerPath,
  [switch]$Build
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Get-ProductVersion {
  $src = Get-Content (Join-Path $Root 'src\re_product.js') -Raw
  if ($src -notmatch "const VERSION\s*=\s*'([^']+)'") { throw 'Could not read QuarScope RE version from src\re_product.js' }
  return $Matches[1]
}

$version = Get-ProductVersion
if ($Build) {
  & (Join-Path $Root 'packaging\build-re.ps1')
  if ($LASTEXITCODE -ne 0) { throw "build-re.ps1 failed (exit $LASTEXITCODE)" }
}
if (-not $InstallerPath) {
  $InstallerPath = Join-Path $Root "dist\QuarScope-RE-$version-Setup.exe"
}
if (-not (Test-Path -LiteralPath $InstallerPath)) { throw "Installer not found: $InstallerPath" }
$installer = (Resolve-Path -LiteralPath $InstallerPath).Path

$shaFile = "$installer.sha256"
if (Test-Path -LiteralPath $shaFile) {
  $expected = ((Get-Content -LiteralPath $shaFile -Raw).Trim() -split '\s+')[0].ToLowerInvariant()
  $actual = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($expected -and $expected -ne $actual) { throw "Installer SHA-256 mismatch: expected $expected, actual $actual" }
  Write-Host "Installer checksum verified: $actual" -ForegroundColor Green
}

# Do not disturb a real existing install on a developer machine.
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{B7E4C2D1-9A3F-4E6B-8C52-7D9F1E2A5C10}_is1'
$existingDir = Join-Path $env:LOCALAPPDATA 'QuarScopeRE'
if ((Test-Path -LiteralPath $existingDir) -or (Test-Path $uninstallKey)) {
  throw 'An existing QuarScope RE install was detected. Run this smoke test on a clean machine or VM.'
}

$smokeRoot = Join-Path ([IO.Path]::GetTempPath()) ('quarscope-re-smoke-' + [guid]::NewGuid().ToString('N'))
$installDir = Join-Path $smokeRoot 'app'
$dataDir = Join-Path $smokeRoot 'data'
$sampleFile = Join-Path $smokeRoot 'smoke-sample.bin'
New-Item -ItemType Directory -Force -Path $smokeRoot, $dataDir | Out-Null
# Tiny synthetic PE-like header plus strings (not executable, not malware).
$bytes = New-Object byte[] 512
$bytes[0] = 0x4D; $bytes[1] = 0x5A
$text = [Text.Encoding]::ASCII.GetBytes('http://smoke.invalid/gate.php schtasks /create /tn Updater')
[Array]::Copy($text, 0, $bytes, 0x100, [Math]::Min($text.Length, 256))
[IO.File]::WriteAllBytes($sampleFile, $bytes)

$serverProc = $null
$oldEnv = @{
  QUARSCOPE_DATA_DIR = $env:QUARSCOPE_DATA_DIR
  QUARSCOPE_PORT = $env:QUARSCOPE_PORT
  PORT = $env:PORT
  HOST = $env:HOST
}
try {
  Write-Host '1/5 Silent install...' -ForegroundColor Cyan
  $installLog = Join-Path $smokeRoot 'install.log'
  $p = Start-Process -FilePath $installer -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/DIR=`"$installDir`"", "/LOG=`"$installLog`"") -PassThru -Wait
  if ($p.ExitCode -ne 0) { throw "Installer failed with exit code $($p.ExitCode). Log: $installLog" }
  foreach ($rel in 'src\index.js', 'src\re_cases.js', 'public\re.html', 'public\re.js', 'public\re.css', 'bin\quarscope-re.js', 'quarscope-re.cmd', 'scripts\launch-app.ps1', 'scripts\stop-app.ps1') {
    if (-not (Test-Path -LiteralPath (Join-Path $installDir $rel))) { throw "Installed file missing: $rel" }
  }

  Write-Host '2/5 Installed CLI version + offline triage/verify...' -ForegroundColor Cyan
  $env:QUARSCOPE_DATA_DIR = $dataDir
  $cmdOut = & cmd.exe /d /c "`"$(Join-Path $installDir 'quarscope-re.cmd')`" --version" 2>&1
  if ($LASTEXITCODE -ne 0) { throw "quarscope-re.cmd --version failed (exit $LASTEXITCODE): $cmdOut" }
  $gotVersion = ($cmdOut | Out-String).Trim()
  if ($gotVersion -ne $version) { throw "Installed CLI version mismatch: expected $version, got '$gotVersion'" }
  $triageOut = & node (Join-Path $installDir 'bin\quarscope-re.js') triage $sampleFile --json 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Installed triage failed: $triageOut" }
  $triage = ($triageOut | Out-String) | ConvertFrom-Json
  if (-not $triage.ok -or -not $triage.evidence) { throw "Installed triage did not return evidence: $triageOut" }
  $verifyOut = & node (Join-Path $installDir 'bin\quarscope-re.js') verify $triage.evidence --report $triage.report --input $sampleFile --json 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Installed verify failed: $verifyOut" }
  $verified = ($verifyOut | Out-String) | ConvertFrom-Json
  if (-not $verified.ok) { throw "Installed verify returned ok=false: $verifyOut" }

  Write-Host '3/5 Installed web server /re.html...' -ForegroundColor Cyan
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
  $listener.Start(); $port = ([System.Net.IPEndPoint]$listener.LocalEndpoint).Port; $listener.Stop()
  $env:QUARSCOPE_PORT = "$port"; $env:PORT = "$port"; $env:HOST = '127.0.0.1'
  $serverOut = Join-Path $smokeRoot 'server.out.log'
  $serverErr = Join-Path $smokeRoot 'server.err.log'
  $serverProc = Start-Process -FilePath 'node' -ArgumentList @('src\index.js', '--web') -WorkingDirectory $installDir -WindowStyle Hidden -PassThru -RedirectStandardOutput $serverOut -RedirectStandardError $serverErr
  $baseUrl = "http://127.0.0.1:$port"
  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 500
    if ($serverProc.HasExited) { throw "Installed web server exited ($($serverProc.ExitCode)): $(Get-Content $serverErr -Raw -ErrorAction SilentlyContinue)" }
    try {
      $r = Invoke-WebRequest -Uri "$baseUrl/re.html" -UseBasicParsing -TimeoutSec 2
      if ($r.StatusCode -eq 200) { $ready = $true; break }
    } catch {}
  }
  if (-not $ready) { throw "Installed /re.html did not become ready on $baseUrl" }
  $html = (Invoke-WebRequest -Uri "$baseUrl/re.html" -UseBasicParsing -TimeoutSec 5).Content
  if ($html -notmatch 'QuarScope RE') { throw 'Installed /re.html does not contain the product name' }
  $cases = Invoke-WebRequest -Uri "$baseUrl/api/re/cases" -UseBasicParsing -TimeoutSec 5
  $casesJson = $cases.Content | ConvertFrom-Json
  if (-not $casesJson.ok) { throw 'Installed /api/re/cases did not return ok' }
  Stop-Process -Id $serverProc.Id -Force -ErrorAction SilentlyContinue
  $serverProc = $null

  Write-Host '4/5 Silent uninstall...' -ForegroundColor Cyan
  $unins = Join-Path $installDir 'unins000.exe'
  if (-not (Test-Path -LiteralPath $unins)) { throw 'Uninstaller unins000.exe not found' }
  $u = Start-Process -FilePath $unins -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART') -PassThru -Wait
  if ($u.ExitCode -ne 0) { throw "Uninstaller failed with exit code $($u.ExitCode)" }
  $removed = $false
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    if (-not (Test-Path -LiteralPath $installDir) -or -not (Test-Path -LiteralPath (Join-Path $installDir 'src\index.js'))) { $removed = $true; break }
  }
  if (-not $removed) { throw "Uninstall did not remove installed files from $installDir" }
  if (Test-Path $uninstallKey) { throw 'Uninstall did not remove the uninstall registry entry' }

  Write-Host '5/5 Smoke test passed.' -ForegroundColor Green
  Write-Host "  version=$version installer=$([IO.Path]::GetFileName($installer))"
} finally {
  if ($serverProc -and -not $serverProc.HasExited) { Stop-Process -Id $serverProc.Id -Force -ErrorAction SilentlyContinue }
  foreach ($key in $oldEnv.Keys) {
    if ($null -eq $oldEnv[$key]) { Remove-Item "Env:$key" -ErrorAction SilentlyContinue } else { Set-Item "Env:$key" $oldEnv[$key] }
  }
  Remove-Item -LiteralPath $smokeRoot -Recurse -Force -ErrorAction SilentlyContinue
}
