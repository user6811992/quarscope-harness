# scripts/backup.ps1
# Back up the repo (full-history bundle) plus artifacts that live outside it.
# Private defaults (release, repo, artifact list) come from data/backup.json,
# which is gitignored; the script itself is publishable.
param(
  [string]$Release = '',
  [string]$Repo = ''
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$repoDir = Join-Path $root 'quarscope-harness'
$backups = Join-Path $root 'backups'
New-Item -ItemType Directory -Force -Path $backups | Out-Null

$cfg = @{}
$cfgPath = Join-Path $repoDir 'data\backup.json'
if (Test-Path $cfgPath) { try { $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json } catch {} }
if (-not $Release) { $Release = if ($cfg.release) { $cfg.release } elseif ($env:QUARSCOPE_BACKUP_RELEASE) { $env:QUARSCOPE_BACKUP_RELEASE } else { '' } }
if (-not $Repo) { $Repo = if ($cfg.repo) { $cfg.repo } elseif ($env:QUARSCOPE_BACKUP_REPO) { $env:QUARSCOPE_BACKUP_REPO } else { '' } }

$stamp = Get-Date -Format 'yyyy-MM-dd-HHmmss'
$zip = Join-Path $backups "quarscope-artifacts-$stamp.zip"
$bundle = Join-Path $backups "quarscope-full-$stamp.bundle"

$itemNames = if ($cfg.artifacts) { @($cfg.artifacts) } else { @('investigations', 'evidence', 'skills', 'README.md') }
$items = @()
foreach ($p in $itemNames) {
  $full = Join-Path $root $p
  if (Test-Path $full) { $items += $full } else { Write-Warning "missing, skipped: $p" }
}
# Endpoint URLs and models are useful after a restore; keys are not backed up.
$epFile = Join-Path $repoDir 'data\endpoints.json'
if (Test-Path $epFile) {
  try {
    $ep = Get-Content $epFile -Raw | ConvertFrom-Json
    foreach ($e in @($ep.endpoints)) { if ($e.PSObject.Properties.Name -contains 'apiKey') { $e.apiKey = '' } }
    $ep | Add-Member -NotePropertyName _note -NotePropertyValue 'API keys are not backed up; re-enter after restore.' -Force
    $safe = Join-Path $repoDir 'data\endpoints.sanitized.json'
    $ep | ConvertTo-Json -Depth 6 | Set-Content $safe -Encoding UTF8
    $items += $safe
    Write-Host "endpoint metadata (no keys): $safe"
  } catch { Write-Warning "endpoints not archived: $($_.Exception.Message)" }
}
# Opt-in encrypted endpoint keys (AES-GCM); included only if exported.
$enc = Join-Path $repoDir 'data\endpoints.enc.json'
if (Test-Path $enc) { $items += $enc; Write-Host "encrypted endpoints: $enc" }
if ($items.Count -eq 0) { throw 'nothing to archive' }

Compress-Archive -Path $items -DestinationPath $zip -Force
Write-Host "artifacts: $zip ($([math]::Round((Get-Item $zip).Length / 1MB, 2)) MB)"

git -C $repoDir bundle create $bundle --all 2>&1 | Select-Object -Last 1
Write-Host "bundle: $bundle"

if (-not $Release -or -not $Repo) {
  Write-Host 'no release/repo configured (data/backup.json); local backup only'
  exit 0
}

gh release view $Release --repo $Repo 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
  gh release create $Release --repo $Repo --title "QuarScope backups" --notes "Repository bundles and investigation artifacts." | Out-Null
}
gh release upload $Release $zip $bundle --repo $Repo --clobber 2>&1 | Select-Object -Last 1
Write-Host "uploaded to $Release"
