@echo off
setlocal EnableExtensions DisableDelayedExpansion
call "%~dp0scripts\desktop.cmd" stop
exit /b %ERRORLEVEL%
