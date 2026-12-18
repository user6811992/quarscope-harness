# scripts/sweep-ncpumoe.ps1
# Stop the stack/watchdog, sweep --n-cpu-moe on one Vulkan device, report medians,
# write the best value to data/local.json, then restore the stack and watchdog.
param(
  [string]$Values = '28,30,32,34,36,38,40',
  [int]$Runs = 3,
  [string]$Devices = 'Vulkan1',
  [int]$Context = 0,
  [int]$Port = 8080,
  [string]$Model = ''
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$cfgPath = Join-Path $Root 'data\local.json'
$cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
$modelPath = if ($Model) { $Model } else { $cfg.model }
$ctx = if ($Context -gt 0) { $Context } elseif ($cfg.context) { [int]$cfg.context } else { 16384 }
if (-not $modelPath) { throw 'model path missing' }
$nList = $Values.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' }
$vbs = Join-Path ([Environment]::GetFolderPath('Startup')) 'QuarScope Watchdog.vbs'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$outDir = Join-Path $Root 'data\bench'
New-Item -ItemType Directory -Force $outDir | Out-Null
$backup = Join-Path $outDir "local-$stamp.backup.json"
Copy-Item $cfgPath $backup

$me = $PID
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.ProcessId -ne $me -and $_.CommandLine -match '-File\s+.*watchdog\.ps1' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }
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
  foreach ($n in $nList) {
    $value = [int]$n
    $log = Join-Path $Root "data\sweep-$value.log"
    $err = Join-Path $Root "data\sweep-$value.err.log"
    $argList = @('-m', "`"$modelPath`"", '-ngl', '99', '-c', "$ctx", '-np', '1', '-ub', '2048', '-fa', 'on', '--jinja', '--host', '127.0.0.1', '--port', "$Port", '--device', $Devices, '--n-cpu-moe', "$value", '-ot', 'per_layer_token_embd=CPU', '--load-mode', 'mmap', '--lazy-mode', 'on', '--no-reasoning-preserve', '--spec-type', 'draft-mtp', '--spec-draft-n-max', '1')
    Write-Host ("`n=== nCpuMoe {0} ===" -f $value)
    $proc = Start-Process -FilePath $cfg.llamaBin -ArgumentList $argList -PassThru -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $err
    $speeds = @()
    $errorText = $null
    try {
      $ok = $false
      for ($i = 0; $i -lt 120; $i++) {
        Start-Sleep 1
        if ($proc.HasExited) { throw ("server exited " + $proc.ExitCode) }
        try { $r = Invoke-WebRequest "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {}
      }
      if (-not $ok) { throw 'server did not become healthy' }
      $warm = @{ model = 'qwen4'; messages = @(@{ role = 'user'; content = 'Say ok.' }); max_tokens = 8; stream = $false } | ConvertTo-Json -Depth 5
      Invoke-RestMethod "http://127.0.0.1:$Port/v1/chat/completions" -Method Post -ContentType 'application/json' -Body $warm -TimeoutSec 300 | Out-Null
      $body = @{ model = 'qwen4'; messages = @(@{ role = 'user'; content = 'Explain in one paragraph how a TCP three-way handshake works.' }); max_tokens = 96; stream = $false } | ConvertTo-Json -Depth 5
      foreach ($i in 1..$Runs) {
        $sw = [Diagnostics.Stopwatch]::StartNew()
        $r = Invoke-RestMethod "http://127.0.0.1:$Port/v1/chat/completions" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 900
        $sw.Stop()
        $speeds += $r.usage.completion_tokens / $sw.Elapsed.TotalSeconds
        Write-Host ("  run {0}: {1:N2} tok/s" -f $i, $speeds[-1])
      }
    } catch {
      $errorText = $_.Exception.Message
      Write-Host ("  failed: " + $errorText)
    } finally {
      try { Stop-Process -Id $proc.Id -Force } catch {}
      Start-Sleep 2
    }
    $sorted = @($speeds | Sort-Object)
    $median = if ($sorted.Count) { [math]::Round($sorted[[int][math]::Floor($sorted.Count / 2)], 2) } else { $null }
    $results += [pscustomobject]@{ nCpuMoe = $value; ok = [bool]$median; median = $median; speeds = $speeds; error = $errorText }
  }

  $winner = $results | Where-Object { $_.ok } | Sort-Object median -Descending | Select-Object -First 1
  if (-not $winner) { throw 'no configuration succeeded' }
  $newCfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
  $newCfg.nCpuMoe = [int]$winner.nCpuMoe
  [System.IO.File]::WriteAllText($cfgPath, ($newCfg | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
  $summary = [pscustomobject]@{ timestamp = $stamp; device = $Devices; winner = $winner; results = $results }
  $summaryPath = Join-Path $outDir "sweep-ncpumoe-$stamp.json"
  $summary | ConvertTo-Json -Depth 6 | Set-Content $summaryPath -Encoding UTF8
  $success = $true
  Write-Host ("`nWINNER nCpuMoe={0} median={1:N2} tok/s" -f $winner.nCpuMoe, $winner.median)
  Write-Host ("results: " + $summaryPath)
} catch {
  Write-Host ("sweep failed: " + $_.Exception.Message) -ForegroundColor Red
  Copy-Item $backup $cfgPath -Force
  Write-Host 'local.json restored'
  throw
} finally {
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'launch-quarscope.ps1') -NoBrowser
  for ($i = 0; $i -lt 30; $i++) {
    try { $r = Invoke-WebRequest 'http://127.0.0.1:3000/api/version' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { break } } catch {}
    Start-Sleep 2
  }
  if (Test-Path $vbs) { Start-Process wscript.exe -ArgumentList "`"$vbs`"" }
  if (-not $success) { exit 1 }
}
