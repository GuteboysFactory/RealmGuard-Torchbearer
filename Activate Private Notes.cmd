@echo off
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22 or later for Foundry 13, or Node.js 24 or later for Foundry 14.
  pause
  exit /b 1
)
node "%~dp0qa-server\activate-notes.mjs"
pause
