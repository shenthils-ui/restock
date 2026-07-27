@echo off
setlocal
title Restock
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Restock needs Node.js, which is not installed on this computer.
  echo.
  echo   Please download and install the LTS version from:
  echo       https://nodejs.org/
  echo.
  echo   Then double-click start.bat again.
  echo.
  pause
  exit /b 1
)

REM Node 22 or newer. Older versions have no prebuilt better-sqlite3 binary,
REM so npm falls back to compiling it and fails with a wall of node-gyp output
REM that never mentions the version. Say it plainly, before any of that.
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 22 (
  echo.
  echo   Restock needs Node.js 22 or newer.
  node -v
  echo.
  echo   Install the current LTS from https://nodejs.org/ and run this again.
  echo   If you use nvm for Windows, open Command Prompt as Administrator and:
  echo       nvm install 22
  echo       nvm use 22
  echo.
  pause
  exit /b 1
)

if not exist ".first-run-done" (
  echo.
  echo   First run: installing and building Restock. This happens only once
  echo   and can take a few minutes...
  echo.
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo   npm install failed. The real reason is in the output above, near the
    echo   FIRST "npm error" line - the warnings before it are usually noise.
    echo.
    echo   Common causes:
    echo     - Node.js too old: see the version check above
    echo     - No internet, or a proxy blocking registry.npmjs.org
    echo     - Antivirus locking files in node_modules (EPERM): delete the
    echo       node_modules folder and try again
    echo.
    pause
    exit /b 1
  )
  call npm run build
  if errorlevel 1 (
    echo   Build failed. See the messages above.
    pause
    exit /b 1
  )
  echo done > .first-run-done
)

echo.
echo   Starting Restock...
start "" http://localhost:8787
node server\index.js
pause
