@echo off
cd /d "%~dp0"
if not exist node_modules\marked (
  call npm ci --omit=dev --no-audit --no-fund
  if errorlevel 1 goto done
)
node server\main.js
:done
pause
