@echo off
rem LoveVerse: install dependencies (run once).
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\loveverse.ps1" setup
if errorlevel 1 (
  echo.
  echo Setup failed. See the message above.
  pause
  exit /b 1
)
