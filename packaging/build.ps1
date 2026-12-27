# Build QuarScope Harness for Windows.
# Usage: .\packaging\build.ps1 [-Binary] [-Installer]
#   -Binary:    build standalone exe via @yao-pkg/pkg (requires network on first run)
#   -Installer: build Inno Setup installer (requires ISCC on PATH)
param([switch]$Binary, [switch]$Installer)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
Set-Location $Root

$Version = (Get-Content package.json | ConvertFrom-Json).version
Write-Host "Building QuarScope Harness v$Version" -ForegroundColor Cyan

New-Item -ItemType Directory -Force -Path dist | Out-Null

# package.json is the single source of truth; mirror the version into the .iss.
$issPath = "packaging\windows\installer.iss"
$iss = Get-Content $issPath -Raw
# Windows PE file version must be numeric: 1.1.0-beta.18 -> 1.1.0.18.
$fileVersion = '0.0.0.0'
if ($Version -match '^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$') {
  $pre = if ($Matches[4]) { $Matches[4] } else { '0' }
  $fileVersion = "$($Matches[1]).$($Matches[2]).$($Matches[3]).$pre"
}
$updated = $iss -replace 'AppVersion=[0-9A-Za-z.-]+', "AppVersion=$Version"
$updated = $updated -replace 'OutputBaseFilename=QuarScope-Harness-[0-9A-Za-z.-]+-Setup', "OutputBaseFilename=QuarScope-Harness-$Version-Setup"
$updated = $updated -replace 'VersionInfoVersion=[0-9.]+', "VersionInfoVersion=$fileVersion"
$updated = $updated -replace 'VersionInfoProductVersion=[0-9A-Za-z.-]+', "VersionInfoProductVersion=$fileVersion"
$updated = $updated -replace 'VersionInfoTextVersion=[0-9A-Za-z.-]+', "VersionInfoTextVersion=$Version"
if ($updated -notmatch "AppVersion=$Version" -or $updated -notmatch "OutputBaseFilename=QuarScope-Harness-$Version-Setup" -or $updated -notmatch "VersionInfoVersion=$([regex]::Escape($fileVersion))" -or $updated -notmatch "VersionInfoTextVersion=$Version") {
  Write-Error "Failed to update version strings in $issPath"
  exit 1
}
Set-Content $issPath $updated

node scripts/check-version-consistency.js
if ($LASTEXITCODE -ne 0) { Write-Error "Version consistency check failed"; exit 1 }

if ($Binary -or (-not $Installer)) {
  Write-Host "Building standalone binary..." -ForegroundColor Yellow
  # pkg 5 + node22 targets are known to produce broken binaries; use pinned pkg 6 + node24.
  $pkgCli = & bash packaging/pkg-tool.sh
  if ($LASTEXITCODE -ne 0) { Write-Error "pinned pkg tool install failed"; exit 1 }
  $pkgToolDir = Split-Path (Split-Path (Split-Path $pkgCli))
  try {
    node $pkgCli src/index.js --targets node24-win-x64 --output "dist\quarscope-harness-$Version.exe"
    if ($LASTEXITCODE -ne 0) { Write-Error "pkg build failed"; exit 1 }
  } finally {
    if (Test-Path $pkgToolDir) { Remove-Item -Recurse -Force $pkgToolDir }
  }
  Write-Host "Binary: dist\quarscope-harness-$Version.exe" -ForegroundColor Green
}

if ($Installer) {
  $Iscc = Get-Command iscc -ErrorAction SilentlyContinue
  if (-not $Iscc) { Write-Error "ISCC (Inno Setup) not found on PATH. Install from https://jrsoftware.org/isdl.php"; exit 1 }
  Write-Host "Building Inno Setup installer..." -ForegroundColor Yellow
  & iscc "packaging\windows\installer.iss"
  if ($LASTEXITCODE -ne 0) { Write-Error "Inno Setup build failed"; exit 1 }

  $exe = "dist\QuarScope-Harness-$Version-Setup.exe"
  if (-not (Test-Path $exe)) { Write-Error "Expected installer not found: $exe"; exit 1 }
  $hash = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLowerInvariant()
  "$hash  QuarScope-Harness-$Version-Setup.exe" | Set-Content "dist\QuarScope-Harness-$Version-Setup.exe.sha256"
  Write-Host "Installer: $exe" -ForegroundColor Green
  Write-Host "SHA256: $hash" -ForegroundColor Green
}

Write-Host "Done." -ForegroundColor Green
