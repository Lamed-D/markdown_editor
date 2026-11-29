@echo off
setlocal
cd /d "%~dp0"
title Markdown Editor - Build Windows exe

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js 22+ is required. https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/4] Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [FAIL] npm install failed.
    pause
    exit /b 1
  )
) else (
  echo [1/4] Dependencies already installed.
)

echo [2/4] TypeScript typecheck...
call npm run typecheck
if errorlevel 1 (
  echo [FAIL] typecheck failed.
  pause
  exit /b 1
)

echo [3/4] Running tests...
call npm test
if errorlevel 1 (
  echo [FAIL] tests failed.
  pause
  exit /b 1
)

echo [4/4] Building installer, portable exe and zip (first run downloads build tools)...
call npm run dist
if errorlevel 1 (
  echo [FAIL] exe build failed. See docs\BUILD.md - "Troubleshooting".
  pause
  exit /b 1
)

echo.
echo [OK] Done. Output files:
dir /b "dist\*.exe" "dist\*.zip"
start "" "%~dp0dist"
if /i "%~1" NEQ "--no-pause" pause
endlocal
