@echo off
setlocal EnableExtensions DisableDelayedExpansion
call "%~dp0scripts\desktop.cmd" backup
exit /b %ERRORLEVEL%
