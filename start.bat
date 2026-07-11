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

if not exist ".first-run-done" (
  echo.
  echo   First run: installing and building Restock. This happens only once
  echo   and can take a few minutes...
  echo.
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo   npm install failed. Check your internet connection and try again.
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
