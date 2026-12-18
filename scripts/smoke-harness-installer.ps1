# scripts/smoke-harness-installer.ps1
# Isolated smoke test for the QuarScope Harness Windows installer:
# silent install -> first-run CLI (optional deps install unless -SkipOptionalDeps)
# -> installed server/RE case API/MCP checks -> silent uninstall.
# Uses a temp install/data dir and neutralizes the installed uninstaller's
# stop-app.ps1 so an existing server on port 3000 is not touched.
# Usage: .\scripts\smoke-harness-installer.ps1 [-SkipOptionalDeps] [-InstallerPath <exe>]
param(
  [switch]$SkipOptionalDeps,
  [string]$InstallerPath
)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$version = (Get-Content package.json | ConvertFrom-Json).version
if (-not $InstallerPath) { $InstallerPath = Join-Path $Root "dist\QuarScope-Harness-$version-Setup.exe" }
if (-not (Test-Path -LiteralPath $InstallerPath)) { throw "Installer not found: $InstallerPath" }
$installer = (Resolve-Path -LiteralPath $InstallerPath).Path
$shaFile = "$installer.sha256"
if (Test-Path -LiteralPath $shaFile) {
  $expected = ((Get-Content -LiteralPath $shaFile -Raw).Trim() -split '\s+')[0].ToLowerInvariant()
  $actual = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($expected -and $expected -ne $actual) { throw "Installer SHA-256 mismatch: expected $expected actual $actual" }
  Write-Host "Installer checksum verified: $actual" -ForegroundColor Green
}

function Get-QuarScopeKeys {
  Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue | Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -match 'QuarScope Harness' }
}
$existingDir = Join-Path $env:LOCALAPPDATA 'QuarScopeHarness'
if ((Test-Path -LiteralPath $existingDir) -or (Get-QuarScopeKeys)) {
  throw 'Existing QuarScope Harness install detected; run this smoke test on a clean machine or VM.'
}
$port3000PidBefore = -1
$c3000 = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($c3000) { $port3000PidBefore = [int]$c3000.OwningProcess }

$smokeRoot = Join-Path ([IO.Path]::GetTempPath()) ('quarscope-harness-smoke-' + [guid]::NewGuid().ToString('N'))
$installDir = Join-Path $smokeRoot 'app'
$dataDir = Join-Path $smokeRoot 'data'
New-Item -ItemType Directory -Force -Path $smokeRoot, $dataDir | Out-Null
$bytes = New-Object byte[] 512
$bytes[0] = 0x4D; $bytes[1] = 0x5A
$text = [Text.Encoding]::ASCII.GetBytes('http://smoke.invalid/gate.php schtasks /create /tn Updater powershell -enc SQBFAFgA')
[Array]::Copy($text, 0, $bytes, 0x100, [Math]::Min($text.Length, 256))

$serverProc = $null
$oldEnv = @{ QUARSCOPE_DATA_DIR = $env:QUARSCOPE_DATA_DIR; QUARSCOPE_PORT = $env:QUARSCOPE_PORT; PORT = $env:PORT; HOST = $env:HOST; QUARSCOPE_AUTO_START_OLLAMA = $env:QUARSCOPE_AUTO_START_OLLAMA }
try {
  Write-Host '1/7 Silent install...' -ForegroundColor Cyan
  $installLog = Join-Path $smokeRoot 'install.log'
  $p = Start-Process -FilePath $installer -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/NOICONS', "/DIR=`"$installDir`"", "/LOG=`"$installLog`"") -PassThru -Wait
  if ($p.ExitCode -ne 0) { throw "Installer failed with exit code $($p.ExitCode). Log: $installLog" }
  foreach ($rel in 'src\index.js', 'src\re_cases.js', 'src\re_mcp_server.js', 'public\index.html', 'public\re.html', 'public\re.js', 'bin\quarscope-re.js', 'bin\quarscope-re-mcp.js', 'quarscope-harness.cmd', 'scripts\launch-app.ps1', 'scripts\stop-app.ps1', 'scripts\check-node.js') {
    if (-not (Test-Path -LiteralPath (Join-Path $installDir $rel))) { throw "Installed file missing: $rel" }
  }

  Write-Host '2/7 Installed CLI version + first-run optional deps...' -ForegroundColor Cyan
  $env:QUARSCOPE_DATA_DIR = $dataDir
  if ($SkipOptionalDeps) {
    Set-Content -LiteralPath (Join-Path $installDir '.deps-ok') -Value 'ok' -Encoding ASCII
  }
  $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $cmdOut = & cmd.exe /d /c "`"$(Join-Path $installDir 'quarscope-harness.cmd')`" --version" 2>&1
  $cmdCode = $LASTEXITCODE; $ErrorActionPreference = $prevEap
  if ($cmdCode -ne 0) { throw "quarscope-harness.cmd --version failed (exit $cmdCode): $cmdOut" }
  $gotVersion = ((($cmdOut | Out-String) -split "`r?`n" | Where-Object { $_.Trim() -match '^\d+\.\d+\.\d+' } | Select-Object -Last 1)).Trim()
  if ($gotVersion -ne $version) { throw "Installed CLI version mismatch: expected $version, got '$gotVersion' (raw: $cmdOut)" }
  if (-not $SkipOptionalDeps) {
    if (-not (Test-Path -LiteralPath (Join-Path $installDir '.deps-ok'))) { throw 'First-run optional dependency install did not write .deps-ok' }
    if (-not (Test-Path -LiteralPath (Join-Path $installDir 'node_modules'))) { throw 'First-run optional dependency install did not create node_modules' }
  }

  Write-Host '3/7 Installed CLI helpers...' -ForegroundColor Cyan
  $reVer = & node (Join-Path $installDir 'bin\quarscope-re.js') --version 2>&1
  if ($LASTEXITCODE -ne 0 -or (($reVer | Out-String).Trim() -ne '0.1.0-beta.1')) { throw "Installed quarscope-re.js --version failed: $reVer" }
  $mcpVer = & node (Join-Path $installDir 'bin\quarscope-re-mcp.js') --version 2>&1
  if ($LASTEXITCODE -ne 0 -or (($mcpVer | Out-String).Trim() -ne '0.1.0-beta.1')) { throw "Installed quarscope-re-mcp.js --version failed: $mcpVer" }

  Write-Host '4/7 Installed server + RE case API + MCP checks...' -ForegroundColor Cyan
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
  $listener.Start(); $port = ([System.Net.IPEndPoint]$listener.LocalEndpoint).Port; $listener.Stop()
  $env:QUARSCOPE_PORT = "$port"; $env:PORT = "$port"; $env:HOST = '127.0.0.1'; $env:QUARSCOPE_AUTO_START_OLLAMA = 'false'
  $serverOut = Join-Path $smokeRoot 'server.out.log'; $serverErr = Join-Path $smokeRoot 'server.err.log'
  $serverProc = Start-Process -FilePath 'node' -ArgumentList @('src\index.js', '--web') -WorkingDirectory $installDir -WindowStyle Hidden -PassThru -RedirectStandardOutput $serverOut -RedirectStandardError $serverErr
  $baseUrl = "http://127.0.0.1:$port"
  $ready = $false
  for ($i = 0; $i -lt 80; $i++) {
    Start-Sleep -Milliseconds 500
    if ($serverProc.HasExited) { throw "Installed server exited ($($serverProc.ExitCode)): $(Get-Content $serverErr -Raw -ErrorAction SilentlyContinue)" }
    try { $r = Invoke-WebRequest -Uri "$baseUrl/re.html" -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $ready = $true; break } } catch {}
  }
  if (-not $ready) { throw "Installed server did not become ready on $baseUrl" }
  $homeHtml = (Invoke-WebRequest -Uri "$baseUrl/" -UseBasicParsing -TimeoutSec 5).Content
  if ($homeHtml -notmatch 'QuarScope') { throw 'Installed / does not contain QuarScope' }
  $reHtml = (Invoke-WebRequest -Uri "$baseUrl/re.html" -UseBasicParsing -TimeoutSec 5).Content
  if ($reHtml -notmatch 'QuarScope RE') { throw 'Installed /re.html does not contain QuarScope RE' }
  $created = Invoke-RestMethod -Uri "$baseUrl/api/re/cases" -Method Post -ContentType 'application/json' -Body (@{ name = 'Installed smoke case' } | ConvertTo-Json)
  if (-not $created.ok) { throw 'POST /api/re/cases failed' }
  $caseId = $created.case.id
  $up = Invoke-RestMethod -Uri "$baseUrl/api/re/cases/$caseId/upload?name=sample.bin" -Method Post -ContentType 'application/octet-stream' -Body $bytes
  if (-not $up.ok) { throw 'upload failed' }
  $tr = Invoke-RestMethod -Uri "$baseUrl/api/re/cases/$caseId/triage" -Method Post -ContentType 'application/json' -Body '{}'
  if (-not $tr.ok) { throw 'triage failed' }
  $rep = Invoke-RestMethod -Uri "$baseUrl/api/re/cases/$caseId/report" -Method Post -ContentType 'application/json' -Body '{}'
  if (-not $rep.ok) { throw 'report failed' }
  $ver = Invoke-RestMethod -Uri "$baseUrl/api/re/cases/$caseId/verify" -Method Get
  if (-not $ver.ok) { throw 'verify failed' }
  $stix = Invoke-WebRequest -Uri "$baseUrl/api/re/cases/$caseId/export?format=stix" -UseBasicParsing -TimeoutSec 10
  $stixText = if ($stix.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($stix.Content) } else { [string]$stix.Content }
  if (($stixText | ConvertFrom-Json).type -ne 'bundle') { throw 'STIX export invalid' }
  $mcpInit = Invoke-RestMethod -Uri "$baseUrl/mcp" -Method Post -ContentType 'application/json' -Body (@{ jsonrpc = '2.0'; id = 1; method = 'initialize'; params = @{} } | ConvertTo-Json -Depth 5)
  if ($mcpInit.result.serverInfo.name -ne 'quarscope-harness') { throw 'MCP initialize failed' }
  $usage = Invoke-RestMethod -Uri "$baseUrl/api/mcp/usage" -Method Get
  if (-not $usage.ok) { throw '/api/mcp/usage failed' }
  $presets = Invoke-RestMethod -Uri "$baseUrl/api/mcp/presets" -Method Get
  if (-not $presets.ok -or -not ($presets.presets | Where-Object { $_.id -eq 'docling' })) { throw '/api/mcp/presets failed' }
  $budget = Invoke-RestMethod -Uri "$baseUrl/api/mcp/budget" -Method Post -ContentType 'application/json' -Body (@{ name = 'demo'; maxRequestsPerDay = 10 } | ConvertTo-Json)
  if (-not $budget.ok) { throw '/api/mcp/budget failed' }
  $analyzers = Invoke-RestMethod -Uri "$baseUrl/api/re/analyzers" -Method Get
  if (-not $analyzers.ok) { throw '/api/re/analyzers failed' }
  Stop-Process -Id $serverProc.Id -Force -ErrorAction SilentlyContinue
  $serverProc = $null

  Write-Host '5/7 Safe silent uninstall...' -ForegroundColor Cyan
  Set-Content -LiteralPath (Join-Path $installDir 'scripts\stop-app.ps1') -Value '# no-op for isolated smoke test' -Encoding ASCII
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
  if (Get-QuarScopeKeys) { throw 'Uninstall did not remove the uninstall registry entry' }

  Write-Host '6/7 Existing port 3000 server untouched...' -ForegroundColor Cyan
  $c3000 = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  $port3000PidAfter = if ($c3000) { [int]$c3000.OwningProcess } else { -1 }
  if ($port3000PidBefore -gt 0 -and $port3000PidAfter -ne $port3000PidBefore) { throw "Existing port 3000 listener changed: $port3000PidBefore -> $port3000PidAfter" }
  Write-Host '7/7 Harness installer smoke passed.' -ForegroundColor Green
  Write-Host "  version=$version installer=$([IO.Path]::GetFileName($installer)) optionalDeps=$(-not $SkipOptionalDeps)"
} finally {
  if ($serverProc -and -not $serverProc.HasExited) { Stop-Process -Id $serverProc.Id -Force -ErrorAction SilentlyContinue }
  foreach ($key in $oldEnv.Keys) {
    if ($null -eq $oldEnv[$key]) { Remove-Item "Env:$key" -ErrorAction SilentlyContinue } else { Set-Item "Env:$key" $oldEnv[$key] }
  }
  Remove-Item -LiteralPath $smokeRoot -Recurse -Force -ErrorAction SilentlyContinue
}
