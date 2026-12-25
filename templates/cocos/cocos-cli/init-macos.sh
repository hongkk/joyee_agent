#!/usr/bin/env bash
# cocos-cli init script for macOS
#
# macOS has a native display server and native ARM64/x64 binaries for every
# cocos-cli dependency (FBX-glTF-conv, cmft, the native device simulator), so
# none of the Linux Xvfb / binary-patching workarounds apply here.
#
# What this does:
#   1. Installs Homebrew (if missing) + git/unzip/curl.
#   2. Installs Node.js via nvm, clones + builds cocos-cli, links the `cocos` CLI.
#   3. Runs a hello-cocos smoke build (no Xvfb needed).
#
# Usage:
#   COCOS_CLI_DIR=~/dev/cocos-cli PROJECT_DIR=~/dev/hello-cocos ./init-macos.sh
#   Behind a firewall (CN networks): COCOS_CLI_GIT_URL=<mirror-url> ./init-macos.sh
#   (github clone failures are auto-retried via a public mirror)

set -euo pipefail

COCOS_CLI_DIR="${COCOS_CLI_DIR:-$HOME/cocos-cli}"
PROJECT_DIR="${PROJECT_DIR:-$HOME/hello-cocos}"
NODE_MIN_VERSION="22.17.0"

log()  { echo -e "\033[1;32m[init]\033[0m $*"; }
warn() { echo -e "\033[1;33m[warn]\033[0m $*"; }
err()  { echo -e "\033[1;31m[error]\033[0m $*" >&2; }

# ---------- 0. Homebrew + base tools ----------
if ! command -v brew >/dev/null 2>&1; then
  log "Installing Homebrew"
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
fi
log "Installing base packages"
brew install git unzip curl || true

# ---------- 1. Node.js via nvm ----------
if [ ! -s "$HOME/.nvm/nvm.sh" ]; then
  log "Installing nvm"
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
fi
# shellcheck disable=SC1091
source "$HOME/.nvm/nvm.sh"
log "Installing Node.js ${NODE_MIN_VERSION}"
nvm install "$NODE_MIN_VERSION"
nvm use "$NODE_MIN_VERSION"
nvm alias default "$NODE_MIN_VERSION"
hash -r

# ---------- 1b. verify the active `node` is really the nvm one ----------
# If Homebrew (or any other) node sits earlier in PATH, `npm install` will
# silently build native modules (e.g. the `gl` package cocos-cli depends on
# for shader validation) against the WRONG Node ABI. That module only ships
# prebuilt binaries for a handful of Node versions; a mismatch forces a
# node-gyp source rebuild that commonly fails (missing Xcode CLT, or Python
# 3.12+ missing `distutils`). This is NOT Linux-specific -- it bites macOS
# and Windows the same way whenever the wrong Node is active.
NODE_PATH_ACTUAL="$(command -v node)"
NODE_VERSION_ACTUAL="$(node -v)"
log "Active node: $NODE_PATH_ACTUAL ($NODE_VERSION_ACTUAL)"
case "$NODE_PATH_ACTUAL" in
  *".nvm"*) : ;; # good, nvm-managed node is active
  *)
    warn "Active node is NOT the nvm-managed one (found: $NODE_PATH_ACTUAL)."
    warn "This is almost always a Homebrew-installed node shadowing nvm in PATH."
    warn "Fix: run 'brew unlink node' (safe, does not uninstall) then re-run this script,"
    warn "or manually 'source ~/.nvm/nvm.sh && nvm use $NODE_MIN_VERSION && hash -r' before npm install."
    exit 1
    ;;
esac

# ---------- 2. clone + build cocos-cli ----------
# ---------- 1c. npm config sanity ----------
# devDependencies (@types/node, fs-extra, ...) are REQUIRED by cocos-cli's build.
# If npm is set to omit=dev / production=true, install "succeeds" with an
# incomplete tree and the build dies with TS2688 / Cannot find module 'fs-extra'.
if [ "$(npm config get omit)" = "dev" ]; then
  err "npm is configured with omit=dev; cocos-cli's build needs devDependencies."
  err "Fix: npm config delete omit  (also check for a .npmrc with production=true)"
  exit 1
fi
warn "npm registry: $(npm config get registry)  (slow/blocked? npm config set registry https://registry.npmmirror.com)"

GIT_URL="${COCOS_CLI_GIT_URL:-https://github.com/cocos/cocos-cli.git}"
GIT_URL_MIRROR="https://gh-proxy.com/https://github.com/cocos/cocos-cli.git"

if [ -d "$COCOS_CLI_DIR/.git" ]; then
  log "cocos-cli already cloned at $COCOS_CLI_DIR, pulling latest"
  git -C "$COCOS_CLI_DIR" pull
else
  log "Cloning cocos-cli into $COCOS_CLI_DIR"
  rm -rf "$COCOS_CLI_DIR"   # clean up any partial clone from a previous failed run
  if ! git clone "$GIT_URL" "$COCOS_CLI_DIR"; then
    if [ "$GIT_URL" != "https://github.com/cocos/cocos-cli.git" ]; then
      err "git clone failed from $GIT_URL."
      exit 1
    fi
    warn "clone from github.com failed (SSL_ERROR_SYSCALL is typical on CN networks)."
    warn "Retrying via mirror: $GIT_URL_MIRROR"
    rm -rf "$COCOS_CLI_DIR"
    git clone "$GIT_URL_MIRROR" "$COCOS_CLI_DIR" || {
      err "git clone failed from all sources. Fix: point COCOS_CLI_GIT_URL at a reachable mirror, e.g."
      err "  COCOS_CLI_GIT_URL=https://gh-proxy.com/https://github.com/cocos/cocos-cli.git ./init-macos.sh"
      err "  (or gitclone.com / a gitee import / any company-internal mirror), then re-run."
      exit 1
    }
  fi
fi

cd "$COCOS_CLI_DIR"
npm install -g node-gyp
npm run init
npm install || {
  err "npm install failed. Look at the FIRST error in the output, not the last one --"
  err "'TS2688: Cannot find type definition file for node' and 'Cannot find module fs-extra'"
  err "are symptoms of an incomplete node_modules tree, not the root cause."
  err "Standard recovery:"
  err "  rm -rf node_modules package-lock.json && npm install"
  err "Also verify: npm config get omit (must not be 'dev'), npm -v (>= 10 for workspaces)."
  exit 1
}
log "Downloading asset toolchain (~2-3GB from ftp.cocos.org, resumable if interrupted)"
npm run download-tools
npm run build
npm link

if ! command -v cocos >/dev/null 2>&1; then
  err "cocos command not found after npm link. Check npm global bin dir is on PATH."
  exit 1
fi
cocos --version

# ---------- 3. smoke test (no Xvfb needed, macOS has a real display) ----------
log "Creating smoke-test project at $PROJECT_DIR"
rm -rf "$PROJECT_DIR"
cocos create --project "$PROJECT_DIR" --type 2d

log "Building smoke-test project"
BUILD_LOG="/tmp/cocos-build-smoke.log"
set +e
cocos --no-interactive build --project "$PROJECT_DIR" --platform web-mobile 2>&1 | tee "$BUILD_LOG"
set -e

if grep -q "Build completed successfully" "$BUILD_LOG"; then
  log "Build succeeded. See $BUILD_LOG for the Build Dest path."
else
  warn "Build did not report success. Most common cause: a fresh 'cocos create' project has"
  warn "no scene asset yet, so 'startScene' validation fails. Create a scene before re-running."
  warn "Check $BUILD_LOG for the real error."
fi

log "Init done. cocos-cli root: $COCOS_CLI_DIR"
log "Tip: this machine can run 'cocos simulator' (native device simulator window) and"
log "'cocos preview' natively -- good candidate for a Mac build-pool node if you set one up."
