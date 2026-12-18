# scripts/bench-llama.ps1
# Start llama-server with a fixed config plus overrides, measure generation tok/s,
# then stop it. Stop the main stack and watchdog first (one model in RAM).
# Multi-GPU: pass -Devices "0,1" -TensorSplit "1,1" -SplitMode layer.
param(
  [string]$Model = '',
  [int]$NCpuMoe = -1,
  [int]$UBatch = 0,
  [int]$Threads = 0,
  [int]$Context = 0,
  [string]$Devices = '',
  [string]$TensorSplit = '',
  [string]$SplitMode = '',
  [int]$MainGpu = -1,
  [string]$Fit = '',
  [string]$Extra = '',
  [int]$Runs = 3,
  [int]$MaxTokens = 96,
  [int]$Port = 8080,
  [int]$DraftMax = 0,
  [string]$KvType = '',
  [string]$Out = ''
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$cfg = Get-Content (Join-Path $Root 'data\local.json') -Raw | ConvertFrom-Json
$modelPath = if ($Model) { $Model } else { $cfg.model }
if (-not $modelPath) { throw 'model path missing' }
$nCpuMoe = if ($NCpuMoe -eq -2) { $null } elseif ($NCpuMoe -ge 0) { $NCpuMoe } elseif ($null -ne $cfg.nCpuMoe) { [int]$cfg.nCpuMoe } else { 28 }
$ctx = if ($Context -gt 0) { $Context } elseif ($cfg.context) { [int]$cfg.context } else { 32768 }
$ub = if ($UBatch -gt 0) { $UBatch } else { 2048 }
$threads = if ($Threads -gt 0) { $Threads } elseif ($cfg.threads) { [int]$cfg.threads } else { 0 }
$draft = if ($DraftMax -gt 0) { $DraftMax } elseif ($cfg.draftMax) { [int]$cfg.draftMax } else { 1 }
$kv = if ($KvType) { $KvType } elseif ($cfg.kvType) { [string]$cfg.kvType } else { '' }

$argList = @('-m', "`"$modelPath`"", '-ngl', '99', '-c', "$ctx", '-np', '1', '-ub', "$ub", '-fa', 'on', '--jinja', '--host', '127.0.0.1', '--port', "$Port")
if ($kv) { $argList += @('-ctk', $kv, '-ctv', $kv) }
if ($threads -gt 0) { $argList += @('-t', "$threads") }
if ($null -ne $nCpuMoe) { $argList += @('--n-cpu-moe', "$nCpuMoe") }
if ($Devices) { $argList += @('--device', $Devices) }
if ($TensorSplit) { $argList += @('--tensor-split', $TensorSplit) }
if ($SplitMode) { $argList += @('--split-mode', $SplitMode) }
if ($MainGpu -ge 0) { $argList += @('--main-gpu', "$MainGpu") }
if ($Fit) { $argList += @('--fit', $Fit) }
$argList += @('-ot', 'per_layer_token_embd=CPU', '--load-mode', 'mmap', '--lazy-mode', 'on', '--no-reasoning-preserve', '--spec-type', 'draft-mtp', '--spec-draft-n-max', "$draft")
if ($Extra) { $argList += $Extra.Split(' ', [System.StringSplitOptions]::RemoveEmptyEntries) }

$log = Join-Path $Root "data\bench-llama-$Port.log"
$err = Join-Path $Root "data\bench-llama-$Port.err.log"
foreach ($f in @($log, $err)) { if (Test-Path $f) { Remove-Item $f -Force } }
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw "port $Port already in use" }
$proc = Start-Process -FilePath $cfg.llamaBin -ArgumentList $argList -PassThru -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $err
$result = [ordered]@{
  ok = $false; timestamp = (Get-Date).ToString('o'); model = $modelPath; port = $Port
  nCpuMoe = $nCpuMoe; ub = $ub; threads = $Threads; context = $ctx
  devices = $Devices; tensorSplit = $TensorSplit; splitMode = $SplitMode; mainGpu = $MainGpu; fit = $Fit; extra = $Extra
  runs = $Runs; speeds = @(); median = $null; error = $null
}
try {
  $ok = $false
  for ($i = 0; $i -lt 180; $i++) {
    Start-Sleep 1
    if ($proc.HasExited) { throw ("server exited with code " + $proc.ExitCode) }
    try { $r = Invoke-WebRequest "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {}
  }
  if (-not $ok) { throw 'server did not become healthy' }
  $warm = @{ model = 'qwen4'; messages = @(@{ role = 'user'; content = 'Say ok.' }); max_tokens = 8; stream = $false } | ConvertTo-Json -Depth 5
  Invoke-RestMethod "http://127.0.0.1:$Port/v1/chat/completions" -Method Post -ContentType 'application/json' -Body $warm -TimeoutSec 300 | Out-Null
  $body = @{ model = 'qwen4'; messages = @(@{ role = 'user'; content = 'Explain in one paragraph how a TCP three-way handshake works.' }); max_tokens = $MaxTokens; stream = $false } | ConvertTo-Json -Depth 5
  $speeds = @()
  foreach ($i in 1..$Runs) {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $r = Invoke-RestMethod "http://127.0.0.1:$Port/v1/chat/completions" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 900
    $sw.Stop()
    $speeds += $r.usage.completion_tokens / $sw.Elapsed.TotalSeconds
    Write-Host ("  run {0}: {1:N2} tok/s ({2:N1}s)" -f $i, $speeds[-1], $sw.Elapsed.TotalSeconds)
  }
  $sorted = $speeds | Sort-Object
  $median = $sorted[[int][math]::Floor($sorted.Count / 2)]
  $result.speeds = $speeds
  $result.median = [math]::Round($median, 2)
  $result.ok = $true
  Write-Host ("RESULT nCpuMoe={0} devices={1} ts={2} sm={3} median={4:N2} tok/s" -f $nCpuMoe, $Devices, $TensorSplit, $SplitMode, $median)
} catch {
  $result.error = $_.Exception.Message
  Write-Host ("FAILED: " + $_.Exception.Message)
  throw
} finally {
  try { Stop-Process -Id $proc.Id -Force } catch {}
  Start-Sleep 2
  if ($Out) {
    New-Item -ItemType Directory -Force (Split-Path -Parent $Out) | Out-Null
    $result | ConvertTo-Json -Depth 6 | Set-Content $Out -Encoding UTF8
  }
}
