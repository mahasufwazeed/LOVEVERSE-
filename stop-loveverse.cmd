@echo off
rem LoveVerse: stop the servers started by start-loveverse.cmd.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\loveverse.ps1" stop
