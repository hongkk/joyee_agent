@echo off
setlocal EnableExtensions DisableDelayedExpansion
call "%~dp0scripts\desktop.cmd" restore
exit /b %ERRORLEVEL%
