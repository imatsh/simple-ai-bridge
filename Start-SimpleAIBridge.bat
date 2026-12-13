@echo off
rem Simple AI Bridge launcher for Windows: double-click this file.
rem What it does: checks Node.js 20+ is installed (and shows the one-line winget install command if not),
rem starts the bridge, waits until it answers on /api/status, then opens your browser. Nothing is installed for you.
rem It is a plain text file you can read: no hidden .vbs or .exe wrappers, so Windows Defender has nothing to worry about.
rem Clicking "Stop & Close Completely" in the browser turns the bridge off and this window closes by itself.
rem v0.9.0: on Node 20 only, it adds --experimental-websocket so Twitch chat, OBS and the Discord bot work there too.
rem On Node 22 and newer nothing extra is added (they have WebSocket built in).
setlocal
cd /d "%~dp0"
chcp 65001 >nul 2>nul
title Simple AI Bridge — Safe ^& Local
rem M7 (Round 5): run from inside a zip (or with files missing)? Say so kindly instead of showing a raw Node error.
if not exist "%~dp0server.mjs" goto nofiles
if not exist "%~dp0wait-for-bridge.mjs" goto nofiles
if not exist "%~dp0src\rcon.mjs" goto nofiles
where node >nul 2>nul
if errorlevel 1 (
  if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
  if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
)
where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)" >nul 2>nul
if errorlevel 1 goto oldnode
rem The port comes from PORT (if you set it), else "port" in config.json, else 3850. The launcher never forces one.
set SAB_CALM=1
set "SAB_NODE_FLAGS="
for /f "usebackq delims=" %%m in (`node -p "parseInt(process.versions.node)"`) do set "SAB_NODE_MAJOR=%%m"
if "%SAB_NODE_MAJOR%"=="20" (
  node --experimental-websocket -e "0" >nul 2>nul
  if not errorlevel 1 set "SAB_NODE_FLAGS=--experimental-websocket"
)
cls
echo.
echo   Simple AI Bridge is starting safely on this computer. Nothing is being installed.
echo   Your browser opens by itself in a moment.
echo   If it does not, open http://localhost:3850/ (or the port you set).
echo   To turn it off: click "Stop & Close Completely" in your browser, or close this window.
echo.
start "" /b node wait-for-bridge.mjs --open
if defined SAB_NODE_FLAGS (
  node --experimental-websocket server.mjs
) else (
  node server.mjs
)
if errorlevel 1 (
  echo.
  echo   Simple AI Bridge stopped. The message above says why.
  pause
)
goto :eof
:oldnode
echo.
for /f "delims=" %%v in ('node -v') do echo   This computer has Node.js %%v, but Simple AI Bridge needs version 20 or newer.
goto hint
:nonode
echo.
echo   Simple AI Bridge needs Node.js 20 or newer, and it was not found on this computer.
:hint
echo   It is free and takes a minute. Open PowerShell or Command Prompt and paste:
echo.
echo       winget install OpenJS.NodeJS.LTS
echo.
echo   (No winget? Download the LTS installer from https://nodejs.org/ instead.)
echo   Then close this window and double-click this launcher again.
echo.
pause
goto :eof
:nofiles
echo.
echo   Please unzip the folder first.
echo   Simple AI Bridge could not find server.mjs next to this launcher. That usually means it was opened
echo   straight from inside the .zip file. Right-click the zip, choose "Extract All...", open the new folder,
echo   and double-click Start-SimpleAIBridge.bat in there. (If files are missing, download it again.)
echo.
pause
goto :eof
