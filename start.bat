@echo off
cd /d "%~dp0"
title Markdown Editor

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js 22+ is required. Please install Node.js.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [INFO] Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo [INFO] Downloading Electron binary...
  node "node_modules\electron\install.js"
  if errorlevel 1 (
    echo [ERROR] Electron binary download failed.
    pause
    exit /b 1
  )
)

echo [START] Launching Markdown Editor...
call npm run dev
if errorlevel 1 (
  echo [ERROR] Failed to start Markdown Editor.
  pause
  exit /b 1
)
