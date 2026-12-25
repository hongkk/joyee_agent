@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0.."
chcp 65001 >nul
title PlayCraft Local Studio
where node.exe >nul 2>nul
if errorlevel 1 goto :node
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=17)?0:1)"
if errorlevel 1 goto :node
node scripts\deps.cjs
if not errorlevel 1 goto :run
echo 正在根据 package-lock.json 安装工作台依赖，优先使用本机缓存...
if exist "node_modules\" goto :repair
call npm.cmd ci --ignore-scripts --prefer-offline --no-audit --no-fund
if errorlevel 1 goto :installerror
goto :verify
:repair
call npm.cmd install --ignore-scripts --prefer-offline --no-audit --no-fund
if errorlevel 1 goto :installerror
:verify
node scripts\deps.cjs
if errorlevel 1 goto :installerror
:run
if "%~1"=="start" goto :start
if "%~1"=="doctor" goto :doctor
if "%~1"=="backup" goto :backup
if "%~1"=="restore" goto :restore
if "%~1"=="stop" goto :stop
exit /b 2
:start
node server\index.cjs --open
if errorlevel 1 goto :failed
exit /b 0
:doctor
node scripts\doctor.cjs
goto :end
:backup
node scripts\desktop.cjs backup
goto :end
:restore
node scripts\desktop.cjs restore
if errorlevel 1 goto :failed
exit /b 0
:stop
node scripts\desktop.cjs stop
goto :end
:node
echo 请先安装 Node.js 22.17 或更高版本，详见 README.md。
goto :failed
:installerror
echo 自动安装未完成。可以解压含依赖的 Windows 包，或查看 README.md。
:failed
if not "%PLAYCRAFT_NO_PAUSE%"=="1" pause
exit /b 1
:end
set "RESULT=%ERRORLEVEL%"
if not "%PLAYCRAFT_NO_PAUSE%"=="1" pause
exit /b %RESULT%
