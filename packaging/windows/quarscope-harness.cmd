@echo off
setlocal
cd /d "%~dp0"

if not defined QUARSCOPE_DATA_DIR set "QUARSCOPE_DATA_DIR=%LOCALAPPDATA%\QuarScopeHarness\data"
if not exist "%QUARSCOPE_DATA_DIR%" mkdir "%QUARSCOPE_DATA_DIR%" >nul 2>&1

where node >nul 2>&1
if errorlevel 1 (
  echo [QuarScope] Node.js was not found on PATH.
  echo [QuarScope] Install Node.js 22.13+ (LTS) from https://nodejs.org,
  echo [QuarScope] then reopen this shortcut in a new terminal.
  pause
  exit /b 1
)

node -e "const v=process.versions.node.split('.').map(Number);process.exit(v[0]>22||(v[0]===22&&v[1]>=13)?0:1)" >nul 2>&1
if errorlevel 1 (
  echo [QuarScope] Node.js 22.13+ is required. Found:
  node --version
  echo [QuarScope] Upgrade from https://nodejs.org and rerun the installer.
  pause
  exit /b 1
)

if not exist ".deps-ok" (
  echo [QuarScope] First run: installing optional dependencies (needs internet once).
  echo [QuarScope] The built-in SQLite backend works even if this step fails.
  call npm install --omit=dev --no-audit --no-fund
  if errorlevel 1 (
    echo [QuarScope] WARNING: dependency install failed; continuing without optional packages.
  ) else (
    echo ok> ".deps-ok"
  )
)

node src\index.js %*
