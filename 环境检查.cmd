@echo off
setlocal EnableExtensions DisableDelayedExpansion
call "%~dp0scripts\desktop.cmd" doctor
exit /b %ERRORLEVEL%
