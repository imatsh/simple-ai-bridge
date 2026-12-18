@echo off
rem Portable launcher for a downloaded copy. It clears the Windows mark-of-the-web, then starts the bridge.
cd /d "%~dp0"
powershell -NoProfile -Command "Get-ChildItem -LiteralPath '%~dp0' -Recurse -File | Unblock-File" >nul 2>nul
echo If Windows says it protected your PC: choose More info, then Run anyway.
echo On a Mac, use Start-SimpleAIBridge.command. macOS Sequoia: System Settings, Privacy and Security, Open Anyway.
set "NODE=node"
if exist "%~dp0node.exe" set "NODE=%~dp0node.exe"
"%NODE%" "%~dp0server.mjs"
