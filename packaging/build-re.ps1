# Build QuarScope RE for Windows (product installer; separate identity/version from Harness).
# Usage: .\packaging\build-re.ps1   (requires ISCC / Inno Setup on PATH)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
Set-Location $Root

$product = Get-Content 'src\re_product.js' -Raw
if ($product -notmatch "const VERSION\s*=\s*'([^']+)'") { Write-Error 'Could not read QuarScope RE version from src\re_product.js'; exit 1 }
$Version = $Matches[1]
Write-Host "Building QuarScope RE v$Version" -ForegroundColor Cyan

New-Item -ItemType Directory -Force -Path dist | Out-Null

# src/re_product.js is the source of truth; mirror the product version into the .iss.
$issPath = "packaging\re\windows\installer.iss"
$iss = Get-Content $issPath -Raw
$fileVersion = '0.0.0.0'
if ($Version -match '^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$') {
  $pre = if ($Matches[4]) { $Matches[4] } else { '0' }
  $fileVersion = "$($Matches[1]).$($Matches[2]).$($Matches[3]).$pre"
}
$updated = $iss -replace 'AppVersion=[0-9A-Za-z.-]+', "AppVersion=$Version"
$updated = $updated -replace 'OutputBaseFilename=QuarScope-RE-[0-9A-Za-z.-]+-Setup', "OutputBaseFilename=QuarScope-RE-$Version-Setup"
$updated = $updated -replace 'VersionInfoVersion=[0-9.]+', "VersionInfoVersion=$fileVersion"
$updated = $updated -replace 'VersionInfoProductVersion=[0-9A-Za-z.-]+', "VersionInfoProductVersion=$fileVersion"
$updated = $updated -replace 'VersionInfoTextVersion=[0-9A-Za-z.-]+', "VersionInfoTextVersion=$Version"
if ($updated -notmatch "AppVersion=$Version" -or $updated -notmatch "OutputBaseFilename=QuarScope-RE-$Version-Setup" -or $updated -notmatch "VersionInfoVersion=$([regex]::Escape($fileVersion))") {
  Write-Error "Failed to update version strings in $issPath"
  exit 1
}
Set-Content $issPath $updated

node scripts/check-version-consistency.js
if ($LASTEXITCODE -ne 0) { Write-Error 'Version consistency check failed'; exit 1 }

$Iscc = Get-Command iscc -ErrorAction SilentlyContinue
if (-not $Iscc) {
  foreach ($candidate in @(
    (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
    (Join-Path $env:ProgramFiles 'Inno Setup 6\ISCC.exe')
  )) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) { $Iscc = Get-Item -LiteralPath $candidate; break }
  }
}
if (-not $Iscc) { Write-Error 'ISCC (Inno Setup) not found on PATH or in the default Inno Setup 6 install folder. Install from https://jrsoftware.org/isdl.php'; exit 1 }
$isccPath = if ($Iscc.Source) { $Iscc.Source } else { $Iscc.FullName }
Write-Host 'Building Inno Setup installer...' -ForegroundColor Yellow
& $isccPath $issPath
if ($LASTEXITCODE -ne 0) { Write-Error 'Inno Setup build failed'; exit 1 }

$exe = "dist\QuarScope-RE-$Version-Setup.exe"
if (-not (Test-Path $exe)) { Write-Error "Expected installer not found: $exe"; exit 1 }
$hash = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  QuarScope-RE-$Version-Setup.exe" | Set-Content "dist\QuarScope-RE-$Version-Setup.exe.sha256"
Write-Host "Installer: $exe" -ForegroundColor Green
Write-Host "SHA256: $hash" -ForegroundColor Green
Write-Host 'Done.' -ForegroundColor Green
