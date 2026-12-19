@echo off
setlocal
cd /d "%~dp0"

if not defined QUARSCOPE_DATA_DIR set "QUARSCOPE_DATA_DIR=%LOCALAPPDATA%\QuarScopeRE\data"
if not exist "%QUARSCOPE_DATA_DIR%" mkdir "%QUARSCOPE_DATA_DIR%" >nul 2>&1

where node >nul 2>&1
if errorlevel 1 (
  echo [QuarScope RE] Node.js was not found on PATH.
  echo [QuarScope RE] Install Node.js 22.13+ LTS from https://nodejs.org.
  pause
  exit /b 1
)

node -e "const v=process.versions.node.split('.').map(Number);process.exit(v[0]>22||(v[0]===22&&v[1]>=13)?0:1)" >nul 2>&1
if errorlevel 1 (
  echo [QuarScope RE] Node.js 22.13+ is required. Found:
  node --version
  echo [QuarScope RE] Upgrade from https://nodejs.org and rerun.
  pause
  exit /b 1
)

node bin\quarscope-re.js %*
