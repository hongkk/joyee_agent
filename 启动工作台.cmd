@echo off
setlocal EnableExtensions DisableDelayedExpansion
call "%~dp0scripts\desktop.cmd" start
exit /b %ERRORLEVEL%
