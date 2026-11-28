@echo off
cd /d "%~dp0"
title Markdown Editor - Verify and Build

if not exist "node_modules" (
  echo [INFO] Installing dependencies...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

echo [1/3] Running TypeScript typecheck...
call npm run typecheck
if errorlevel 1 (
  echo [FAIL] typecheck failed.
  pause
  exit /b 1
)

echo [2/3] Running Vitest suite...
call npm test
if errorlevel 1 (
  echo [FAIL] tests failed.
  pause
  exit /b 1
)

echo [3/3] Running Electron production build...
call npm run build
if errorlevel 1 (
  echo [FAIL] build failed.
  pause
  exit /b 1
)

echo.
echo [OK] All checks passed: typecheck, tests, and build.
if /i "%~1" NEQ "--no-pause" pause
