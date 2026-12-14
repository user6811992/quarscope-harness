# Stops the QuarScope server started by the desktop launcher, so uninstall can
# remove the database and logs it holds open.
$dataDir = Join-Path $env:LOCALAPPDATA 'QuarScopeHarness\data'
$pidFile = Join-Path $dataDir 'server.pid'

function Stop-QuarScopeProcess([int]$ProcessId) {
    if ($ProcessId -le 0) { return }
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcessId" -ErrorAction SilentlyContinue
    if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -like '*src\index.js*') {
        Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
    }
}

if (Test-Path $pidFile) {
    $serverPid = 0
    [int]::TryParse((Get-Content $pidFile -Raw).Trim(), [ref]$serverPid) | Out-Null
    Stop-QuarScopeProcess $serverPid
}

# Fallback for an older launcher that did not write a PID file.
if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
    Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
        Stop-QuarScopeProcess ([int]$_.OwningProcess)
    }
}

Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
