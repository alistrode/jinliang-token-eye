@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

if not exist "%~dp0runtime\node.exe" (
  echo 未找到内置 Node 运行时 runtime\node.exe。
  echo 请从发布包运行，或在本目录执行 npm start 启动源码版本。
  pause
  exit /b 1
)

if "%PORT%"=="" set "PORT=4173"
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:%PORT%/'"
"%~dp0runtime\node.exe" server.mjs

echo.
pause
