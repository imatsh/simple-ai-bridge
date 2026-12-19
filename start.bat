@echo off
rem Portable launcher for a downloaded copy. It clears the Windows mark-of-the-web, then starts the bridge.
rem It uses node.exe beside this file when one is there, waits until the page is ready, then opens it.
cd /d "%~dp0"
if not exist "%~dp0server.mjs" (
  echo Please unzip the download first, then open start.bat from the unzipped folder.
  pause
  exit /b 1
)
set "SAB_DIR=%~dp0"
powershell -NoProfile -Command "Get-ChildItem -LiteralPath $env:SAB_DIR -Recurse -File | Unblock-File" >nul 2>nul
chcp 65001 >nul 2>nul
title Simple AI Bridge
echo If Windows says it protected your PC: choose More info, then Run anyway.
echo On a Mac, use Start-SimpleAIBridge.command. macOS Sequoia: System Settings, Privacy and Security, Open Anyway.
echo.
echo   Leave this black window open while you use Simple AI Bridge.
echo   Your browser opens by itself when the page is ready.
echo   To stop: click "Stop & Close Completely" in the browser, or close this window.
echo.
set "NODE=node"
if exist "%~dp0node.exe" set "NODE=%~dp0node.exe"
rem The port comes from PORT, else port in config.json, else 3850. This file does not pick one.
set SAB_CALM=1
start "" /b "%NODE%" "%~dp0wait-for-bridge.mjs" --open
"%NODE%" "%~dp0server.mjs"
if errorlevel 1 (
  echo.
  echo   Simple AI Bridge stopped. The message above says why.
  pause
)
