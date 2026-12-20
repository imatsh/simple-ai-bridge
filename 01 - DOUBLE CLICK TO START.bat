@echo off
rem One Windows starter for a portable zip or a source checkout.
rem Double-click this file. It checks that the folder was unzipped, clears the Windows download mark,
rem uses node.exe beside this file when one is there, otherwise Node.js 20+, then starts the bridge.
cd /d "%~dp0"
if not exist "%~dp0server.mjs" (
  echo Please unzip the folder first.
  echo Simple AI Bridge could not find server.mjs next to this launcher.
  echo That usually means it was opened straight from inside the .zip file.
  echo Right-click the zip, choose Extract All, open the new folder,
  echo and double-click 01 - DOUBLE CLICK TO START.bat in there.
  pause
  exit /b 1
)
if not exist "%~dp0wait-for-bridge.mjs" (
  echo Please unzip the folder first.
  echo Simple AI Bridge could not find wait-for-bridge.mjs next to this launcher.
  pause
  exit /b 1
)
set "SAB_DIR=%~dp0"
powershell -NoProfile -Command "Get-ChildItem -LiteralPath $env:SAB_DIR -Recurse -File | Unblock-File" >nul 2>nul
chcp 65001 >nul 2>nul
title Simple AI Bridge
echo If Windows says it protected your PC: choose More info, then Run anyway.
echo.
echo   Leave this black window open while you use Simple AI Bridge.
echo   Your browser opens by itself when the page is ready.
echo   To stop: click "Stop ^& Close Completely" in the browser, or close this window.
echo.
set "NODE="
if exist "%~dp0node.exe" set "NODE=%~dp0node.exe"
if not defined NODE (
  where node >nul 2>nul
  if errorlevel 1 (
    if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
    if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
  )
  where node >nul 2>nul
  if errorlevel 1 goto nonode
  node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)" >nul 2>nul
  if errorlevel 1 goto oldnode
  set "NODE=node"
)
set SAB_CALM=1
set "SAB_NODE_FLAGS="
if /I not "%NODE%"=="%~dp0node.exe" (
  for /f "usebackq delims=" %%m in (`"%NODE%" -p "parseInt(process.versions.node)"`) do set "SAB_NODE_MAJOR=%%m"
  if "%SAB_NODE_MAJOR%"=="20" (
    "%NODE%" --experimental-websocket -e "0" >nul 2>nul
    if not errorlevel 1 set "SAB_NODE_FLAGS=--experimental-websocket"
  )
)
start "" /b "%NODE%" "%~dp0wait-for-bridge.mjs" --open
if defined SAB_NODE_FLAGS (
  "%NODE%" --experimental-websocket "%~dp0server.mjs"
) else (
  "%NODE%" "%~dp0server.mjs"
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
