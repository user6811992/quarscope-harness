# QuarScope Harness desktop launcher.
# Starts the web UI hidden if needed, then opens it in an Edge/Chrome app window.
param(
    [int]$Port = 3000,
    [string]$HostName = '127.0.0.1'
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Url = "http://${HostName}:${Port}"

$dataDir = if ($env:QUARSCOPE_DATA_DIR) { $env:QUARSCOPE_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'QuarScopeHarness\data' }
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
$env:QUARSCOPE_DATA_DIR = $dataDir

function Test-QuarScope {
    try {
        $r = Invoke-WebRequest -Uri "$Url/api/version" -UseBasicParsing -TimeoutSec 2
        return ($r.StatusCode -eq 200)
    } catch { return $false }
}

if (-not (Test-QuarScope)) {
    Start-Process -FilePath 'node' -ArgumentList @('src\index.js', '--web') `
        -WorkingDirectory $Root -WindowStyle Hidden
    for ($i = 0; $i -lt 30 -and -not (Test-QuarScope); $i++) {
        Start-Sleep -Seconds 1
    }
}

$browser = $null
$paths = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
)
foreach ($p in $paths) {
    if ($p -and (Test-Path $p)) { $browser = $p; break }
}

if ($browser) {
    Start-Process -FilePath $browser -ArgumentList "--app=$Url", "--window-size=1280,800", "--window-position=100,100"
} else {
    Start-Process $Url
}
