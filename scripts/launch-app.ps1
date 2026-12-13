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
$log = Join-Path $dataDir 'launcher.log'

trap {
    $message = $_.Exception.Message
    Add-Content -Path $log -Value "[$(Get-Date -Format o)] $message" -ErrorAction SilentlyContinue
    try {
        Add-Type -AssemblyName System.Windows.Forms
        [System.Windows.Forms.MessageBox]::Show("$message`n`nLog: $log", 'QuarScope Harness', 'OK', 'Error') | Out-Null
    } catch {}
    exit 1
}

function Test-QuarScope {
    try {
        $r = Invoke-WebRequest -Uri "$Url/api/version" -UseBasicParsing -TimeoutSec 2
        return ($r.StatusCode -eq 200)
    } catch { return $false }
}

if (-not (Test-QuarScope)) {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        throw 'Node.js 22.13 or newer is required. Install it from https://nodejs.org and try again.'
    }
    $nodeVersion = & node -p "process.versions.node" 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $nodeVersion -or [version]$nodeVersion -lt [version]'22.13.0') {
        throw "Node.js 22.13 or newer is required (found $nodeVersion)."
    }

    $server = Start-Process -FilePath 'node' -ArgumentList @('src\index.js', '--web') `
        -WorkingDirectory $Root -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $dataDir 'server.out.log') `
        -RedirectStandardError (Join-Path $dataDir 'server.err.log') -PassThru
    $server.Id | Set-Content -Path (Join-Path $dataDir 'server.pid') -Encoding ascii

    for ($i = 0; $i -lt 30 -and -not (Test-QuarScope); $i++) {
        Start-Sleep -Seconds 1
    }
    if (-not (Test-QuarScope)) {
        throw "The QuarScope server did not start. See $log, harness.log, and server.err.log in $dataDir."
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
