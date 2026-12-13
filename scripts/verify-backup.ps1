# scripts/verify-backup.ps1
# Prove a backup actually restores: clone the bundle, run the suite, hash-check the
# artifacts zip. Defaults to the newest bundle and zip in ..\..\backups.
param(
  [string]$Bundle = '',
  [string]$Zip = '',
  [switch]$Keep
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$backups = Join-Path $root 'backups'
if (-not $Bundle) { $Bundle = (Get-ChildItem $backups -Filter '*.bundle' | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName }
if (-not $Zip) { $Zip = (Get-ChildItem $backups -Filter '*.zip' | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName }
if (-not $Bundle -or -not (Test-Path $Bundle)) { throw 'no bundle found' }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$tmp = Join-Path $env:TEMP "quarscope-verify-$stamp"
$extract = ''
Write-Host "bundle: $Bundle"
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
git clone $Bundle $tmp 2>&1 | Out-Null
$ErrorActionPreference = $prevEap
if ($LASTEXITCODE -ne 0) { throw 'git clone from bundle failed' }

Push-Location $tmp
try {
  Write-Host "restored head: $(git log --oneline -1)"
  $testOut = npm test 2>&1
  $testCode = $LASTEXITCODE
  $testOut | Select-String 'tests |pass |fail ' | Select-Object -First 3
  if ($testCode -ne 0) { throw 'tests failed in the restored clone' }
  $verOut = npm run check:version 2>&1
  $verCode = $LASTEXITCODE
  $verOut | Select-Object -Last 4
  if ($verCode -ne 0) { throw 'version check failed in the restored clone' }
} finally { Pop-Location }

if ($Zip -and (Test-Path $Zip)) {
  $extract = Join-Path $env:TEMP "quarscope-artifacts-$stamp"
  Expand-Archive -Path $Zip -DestinationPath $extract -Force
  # Optional proof file: a document that must survive the round trip.
  $cfg = @{}
  $cfgPath = Join-Path $root 'quarscope-harness\data\backup.json'
  if (Test-Path $cfgPath) { try { $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json } catch {} }
  if ($cfg.proof) {
    $srcProto = Join-Path $root $cfg.proof
    $dstProto = Join-Path $extract $cfg.proof
    if ((Test-Path $srcProto) -and (Test-Path $dstProto)) {
      $same = (Get-FileHash $srcProto).Hash -eq (Get-FileHash $dstProto).Hash
      Write-Host "proof matches live: $same ($($cfg.proof))"
    }
  }
  # The bundle is git-only, so local.json only exists in the artifacts zip.
  $expectLocal = @($cfg.artifacts) | Where-Object { $_ -match 'data[\\/]local\.json$' }
  if ($expectLocal) {
    $localArtifact = @(
      (Join-Path $extract 'local.json'),
      (Join-Path $extract 'quarscope-harness\data\local.json')
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $localArtifact) { throw 'local.json missing from artifacts zip' }
    $lc = Get-Content $localArtifact -Raw | ConvertFrom-Json
    $mainOk = [bool]$lc.model
    $smallOk = [bool]($lc.small -and $lc.small.model)
    Write-Host "local.json restores: main=$mainOk small=$smallOk ctx=$($lc.context) threads=$($lc.threads) kv=$($lc.kvType)"
    if (-not $mainOk -or -not $smallOk) { throw 'restored local.json is incomplete' }
  }
  Write-Host "artifacts: $extract"
}

if (-not $Keep) {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  if ($extract) { Remove-Item $extract -Recurse -Force -ErrorAction SilentlyContinue }
  Write-Host 'temp dirs removed'
} else {
  Write-Host "repo clone: $tmp"
  if ($extract) { Write-Host "artifacts: $extract" }
}
