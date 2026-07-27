@echo off
setlocal
title Restock - update
cd /d "%~dp0"

echo.
echo   Updating Restock...
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   Restock needs Node.js, which is not installed on this computer.
  echo   Download the LTS version from https://nodejs.org/ and run this again.
  echo.
  pause
  exit /b 1
)

where git >nul 2>nul
if errorlevel 1 (
  echo   Git is not installed, so the new code cannot be downloaded here.
  echo   Install it from https://git-scm.com/download/win and run this again,
  echo   or replace this folder with a fresh download and keep your data folder.
  echo.
  pause
  exit /b 1
)

echo   Fetching the latest code...
call git pull
if errorlevel 1 (
  echo.
  echo   git pull failed. If it mentions local changes, note them down and ask
  echo   before discarding anything - your grocery data is NOT affected, it
  echo   lives in the data folder which git never touches.
  echo.
  pause
  exit /b 1
)

echo.
echo   Installing dependencies...
call npm install --no-audit --no-fund
if errorlevel 1 (
  echo   npm install failed. Check your internet connection and try again.
  pause
  exit /b 1
)

echo.
echo   Rebuilding...
call npm run build
if errorlevel 1 (
  echo   Build failed. See the messages above.
  pause
  exit /b 1
)

REM start.bat skips installing and building once this marker exists, so the
REM rebuild above is what keeps it honest. Refresh it rather than leaving a
REM stale one behind.
echo done > .first-run-done

echo.
echo   Restock is up to date. Double-click start.bat to run it.
echo.
pause
