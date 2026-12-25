# cocos-cli init script for Windows (PowerShell 5.1+ / PowerShell 7+)
#
# Windows ships official win32 binaries for FBX-glTF-conv, cmft, and the native
# device simulator, so none of the Linux/macOS workarounds are needed here.
#
# Prerequisite (node-gyp needs these to compile native modules):
#   - Visual Studio Build Tools, "Desktop development with C++" workload
#   - Python 3.x
#
# What this does:
#   1. Checks git / Node.js are present.
#   2. Clones + builds cocos-cli, links the `cocos` CLI.
#   3. Runs a hello-cocos smoke build (no Xvfb needed).
#
# Usage (PowerShell):
#   .\init-windows.ps1                                          # defaults: $HOME\cocos-cli + $HOME\hello-cocos
#   .\init-windows.ps1 -CocosCliDir D:\dev\cocos-cli -ProjectDir D:\dev\hello-cocos
#   Behind a firewall (CN networks), git clone from github.com often fails with
#   SSL_ERROR_SYSCALL. The script auto-retries via a mirror; to use your own:
#   $env:COCOS_CLI_GIT_URL = "https://gh-proxy.com/https://github.com/cocos/cocos-cli.git"

param(
    [string]$CocosCliDir,
    [string]$ProjectDir
)

$ErrorActionPreference = "Stop"

# precedence: param > env var > default (all machine-independent, uses $HOME)
$CocosCliDir = if ($CocosCliDir) { $CocosCliDir }
               elseif ($env:COCOS_CLI_DIR) { $env:COCOS_CLI_DIR }
               else { Join-Path $HOME "cocos-cli" }
$ProjectDir  = if ($ProjectDir) { $ProjectDir }
               elseif ($env:PROJECT_DIR) { $env:PROJECT_DIR }
               else { Join-Path $HOME "hello-cocos" }
$NodeMinVersion = "22.17.0"

function Write-InitLog  { param($msg) Write-Host "[init] $msg" -ForegroundColor Green }
function Write-InitWarn { param($msg) Write-Host "[warn] $msg" -ForegroundColor Yellow }
function Write-InitErr  { param($msg) Write-Host "[error] $msg" -ForegroundColor Red }

# ---------- 0. check git ----------
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-InitErr "git not found. Install Git for Windows first: https://git-scm.com/download/win"
    exit 1
}

# ---------- 1. Node.js check ----------
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Write-InitErr "Node.js not found. Install Node.js $NodeMinVersion+ from https://nodejs.org, or via nvm-windows: https://github.com/coreybutler/nvm-windows"
    exit 1
}
$nodeVersion = (node -v).TrimStart("v")
Write-InitLog "Detected Node.js $nodeVersion (need >= $NodeMinVersion)"

# ---------- 1b. npm version + config sanity ----------
# cocos-cli uses npm workspaces; npm < 10 handles workspace deps unreliably.
$npmVersion = (npm -v)
if ([version]$npmVersion -lt [version]"10.0.0") {
    Write-InitWarn "npm $npmVersion is old. Upgrade it: npm install -g npm@10"
}
# devDependencies (@types/node, fs-extra, ...) are REQUIRED by cocos-cli's build.
# If npm is configured with omit=dev / production=true, install "succeeds" but the
# tree is incomplete and the build dies with TS2688 / Cannot find module 'fs-extra'.
$npmOmit = (npm config get omit)
if ($npmOmit -eq "dev") {
    Write-InitErr "npm is configured with omit=dev. cocos-cli's build needs devDependencies."
    Write-InitErr "Fix: npm config delete omit   (also check for a .npmrc with production=true)"
    exit 1
}
Write-InitWarn "Using npm registry: $(npm config get registry)"
Write-InitWarn "On slow/blocked networks set a faster mirror first: npm config set registry https://registry.npmmirror.com"

# ---------- 2. node-gyp prerequisite reminder ----------
Write-InitWarn "node-gyp needs Visual Studio Build Tools (Desktop C++ workload) + Python 3.x."
Write-InitWarn "If 'npm install' fails with MSBuild/compiler errors below, install them first:"
Write-InitWarn "  winget install Microsoft.VisualStudio.2022.BuildTools"
Write-InitWarn "  winget install Python.Python.3.12"
Write-InitWarn "then re-run this script."

# ---------- 3. clone + build cocos-cli ----------
$DefaultGitUrl = "https://github.com/cocos/cocos-cli.git"
# Override with any reachable mirror via COCOS_CLI_GIT_URL (e.g. behind CN firewalls)
$GitUrl       = if ($env:COCOS_CLI_GIT_URL) { $env:COCOS_CLI_GIT_URL } else { $DefaultGitUrl }
$GitUrlMirror = "https://gh-proxy.com/$DefaultGitUrl"

if (Test-Path "$CocosCliDir\.git") {
    Write-InitLog "cocos-cli already cloned at $CocosCliDir, pulling latest"
    git -C $CocosCliDir pull
    if ($LASTEXITCODE -ne 0) { Write-InitErr "git pull failed at $CocosCliDir (network?)."; exit 1 }
} else {
    # clean up any partial/broken clone left by a previous failed run
    if (Test-Path $CocosCliDir) { Remove-Item -Recurse -Force $CocosCliDir }
    Write-InitLog "Cloning cocos-cli into $CocosCliDir"
    git clone $GitUrl $CocosCliDir
    if ($LASTEXITCODE -ne 0 -and $GitUrl -eq $DefaultGitUrl) {
        Write-InitWarn "clone from github.com failed (SSL_ERROR_SYSCALL is typical on CN networks)."
        Write-InitWarn "Retrying via mirror: $GitUrlMirror"
        if (Test-Path $CocosCliDir) { Remove-Item -Recurse -Force $CocosCliDir }
        git clone $GitUrlMirror $CocosCliDir
    }
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path "$CocosCliDir\.git")) {
        Write-InitErr "git clone failed from all sources. Fix: point COCOS_CLI_GIT_URL at a mirror you can reach, e.g."
        Write-InitErr '  $env:COCOS_CLI_GIT_URL = "https://gh-proxy.com/https://github.com/cocos/cocos-cli.git"'
        Write-InitErr "  (or gitclone.com / a gitee import / any company-internal mirror), then re-run."
        exit 1
    }
}

Set-Location $CocosCliDir

# NOTE: $ErrorActionPreference = "Stop" does NOT catch native commands (npm/git)
# returning non-zero. Every native step below is checked explicitly, otherwise a
# failed install silently falls through and you get a misleading error much later.
function Invoke-Step {
    param([string]$Desc, [string]$Cmd)
    Write-InitLog $Desc
    & cmd.exe /c $Cmd
    if ($LASTEXITCODE -ne 0) {
        Write-InitErr "$Desc failed (exit code $LASTEXITCODE)."
        return $false
    }
    return $true
}

if (-not (Invoke-Step "Installing node-gyp globally" "npm install -g node-gyp")) {
    Write-InitErr "If this is a corporate proxy/registry issue, try: npm config set registry https://registry.npmmirror.com"
    exit 1
}

if (-not (Invoke-Step "Running npm run init" "npm run init")) { exit 1 }

if (-not (Invoke-Step "Running npm install (this also compiles the engine, be patient)" "npm install")) {
    Write-InitErr ""
    Write-InitErr "npm install is the step that most often breaks. Check the FIRST error in the log,"
    Write-InitErr "not the last one -- later errors (TS2688 Cannot find type definition file for 'node',"
    Write-InitErr "Cannot find module 'fs-extra') are just symptoms of an incomplete node_modules tree."
    Write-InitErr "Standard recovery:"
    Write-InitErr "  npm install -g rimraf"
    Write-InitErr "  rimraf node_modules"
    Write-InitErr "  Remove-Item -Force package-lock.json"
    Write-InitErr "  npm install"
    Write-InitErr "Full npm log: run 'npm config get logs-max' dir, or re-run with --loglevel verbose"
    exit 1
}

Write-InitLog "Downloading asset toolchain (~2-3GB from ftp.cocos.org, resumable if interrupted)"
if (-not (Invoke-Step "Downloading asset toolchain" "npm run download-tools")) { exit 1 }

if (-not (Invoke-Step "Building cocos-cli" "npm run build")) { exit 1 }

if (-not (Invoke-Step "Linking cocos CLI globally" "npm link")) {
    Write-InitErr "npm link failed. Check npm global bin dir is writable and on PATH."
    exit 1
}

$cocosCmd = Get-Command cocos -ErrorAction SilentlyContinue
if (-not $cocosCmd) {
    Write-InitErr "cocos command not found after npm link."
    Write-InitErr "Run 'npm prefix -g' and add that path (usually %APPDATA%\npm) to your PATH."
    exit 1
}
cocos --version

# ---------- 4. smoke test (no Xvfb needed, Windows has a real display/driver) ----------
Write-InitLog "Creating smoke-test project at $ProjectDir"
if (Test-Path $ProjectDir) { Remove-Item -Recurse -Force $ProjectDir }
cocos create --project $ProjectDir --type 2d

Write-InitLog "Building smoke-test project"
$logFile = "$env:TEMP\cocos-build-smoke.log"
cocos --no-interactive build --project $ProjectDir --platform web-mobile 2>&1 | Tee-Object -FilePath $logFile

if (Select-String -Path $logFile -Pattern "Build completed successfully" -Quiet) {
    Write-InitLog "Build succeeded. See $logFile for the Build Dest path."
} else {
    Write-InitWarn "Build did not report success. Most common cause: a fresh 'cocos create' project"
    Write-InitWarn "has no scene asset yet, so 'startScene' validation fails. Create a scene first."
    Write-InitWarn "Check $logFile for the real error."
}

Write-InitLog "Init done. cocos-cli root: $CocosCliDir"
Write-InitLog "Tip: this machine can run 'cocos simulator' (native device simulator window) natively --"
Write-InitLog "good candidate for a Windows build-pool node if you set one up."
