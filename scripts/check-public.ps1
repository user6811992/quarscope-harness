# scripts/check-public.ps1
# Fail when tracked files contain private project, customer or personal markers.
# Run before publishing anything. Private terms live in data/private-markers.txt
# (gitignored; one term per line, # comments allowed) so the public tree stays
# free of them.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

# The scanner and the publication checklist may describe the check without
# containing the terms themselves.
$allow = @('scripts/check-public.ps1', 'PUBLISHING.md')
$markerFile = Join-Path (Get-Location) 'data\private-markers.txt'
$terms = @()
if (Test-Path $markerFile) {
  $terms = @(Get-Content $markerFile | ForEach-Object { $_.Trim() } | Where-Object { $_ -and -not $_.StartsWith('#') })
}
if ($terms.Count -eq 0) {
  Write-Host 'no private markers configured: create data\private-markers.txt (gitignored)' -ForegroundColor Yellow
  exit 0
}

$pattern = '(?i)\b(' + (($terms | ForEach-Object { [regex]::Escape($_) }) -join '|') + ')\b'
$hits = @()

foreach ($f in (git ls-files)) {
  if ($allow -contains $f) { continue }
  if ($f -like 'public/vendor/*') { continue }
  if ($f -match '\.(mp4|webm|mov|jpg|jpeg|png|gif|ico|webp|woff2?|ttf|otf|eot|exe|zip|gz|pdf)$') { continue }
  if (-not (Test-Path $f)) { continue }
  $m = Select-String -Path $f -Pattern $pattern -ErrorAction SilentlyContinue
  foreach ($x in $m) { $hits += ("{0}:{1}: {2}" -f $f, $x.LineNumber, $x.Line.Trim()) }
}

if ($hits.Count -gt 0) {
  Write-Host "private markers found ($($hits.Count)):" -ForegroundColor Red
  $hits | Select-Object -First 80 | ForEach-Object { Write-Host $_ }
  Write-Host ''
  Write-Host 'Remove these before publishing, then rerun. Check git history too.' -ForegroundColor Yellow
  exit 1
}
Write-Host 'working tree is clean of the configured markers' -ForegroundColor Green
