@echo off
rem LoveVerse: start the world server and the web app, then open it.
rem Pass --no-browser to skip opening the browser.
set LV_ARGS=
if /I "%~1"=="--no-browser" set LV_ARGS=-NoBrowser
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\loveverse.ps1" start %LV_ARGS%
if errorlevel 1 (
  echo.
  echo LoveVerse did not start. Logs are in .loveverse\logs
  pause
  exit /b 1
)
