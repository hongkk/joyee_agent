#!/usr/bin/env bash
# cocos-cli init script for Linux (CentOS / RHEL / Ubuntu / Debian)
#
# What this does:
#   1. Installs base packages + Xvfb (cocos-cli's shader validator needs an X display,
#      even headless, because it uses headless-gl under the hood).
#   2. Installs Node.js via nvm, clones + builds cocos-cli, links the `cocos` CLI.
#   3. Patches the cmft binary with the official precompiled Linux build (zero-cost fix).
#   4. Runs a hello-cocos smoke build wrapped in xvfb-run.
#
# IMPORTANT — FBX-glTF-conv is intentionally NOT patched here (explicit decision):
#   The npm package @cocos/fbx-gltf-conv only ships darwin/win32 binaries, so on Linux
#   it silently falls back to the macOS binary and fails with "Exec format error"
#   whenever asset-db scans the engine's built-in primitives.fbx. This is log noise
#   only, unless your project actually imports its own .fbx models — in which case
#   see the "cocos-cli-linux-headless-build" skill for the self-compile fix
#   (Ubuntu 22.04 + FBX SDK + vcpkg, ~20-40 min, then overwrite the darwin binary
#   and pin it with patch-package).
#
# Usage:
#   COCOS_CLI_DIR=/data/cocos-cli PROJECT_DIR=/data/hello-cocos ./init-linux.sh
#   Behind a firewall (CN networks): COCOS_CLI_GIT_URL=<mirror-url> ./init-linux.sh
#   (github clone failures are auto-retried via a public mirror)

set -euo pipefail

COCOS_CLI_DIR="${COCOS_CLI_DIR:-$HOME/cocos-cli}"
PROJECT_DIR="${PROJECT_DIR:-$HOME/hello-cocos}"
NODE_MIN_VERSION="22.17.0"

log()  { echo -e "\033[1;32m[init]\033[0m $*"; }
warn() { echo -e "\033[1;33m[warn]\033[0m $*"; }
err()  { echo -e "\033[1;31m[error]\033[0m $*" >&2; }

# ---------- 0. detect package manager ----------
if command -v yum >/dev/null 2>&1; then
  PKG_MGR="yum"
elif command -v apt-get >/dev/null 2>&1; then
  PKG_MGR="apt"
else
  err "Unsupported distro: neither yum nor apt-get found."
  exit 1
fi

# ---------- 1. base packages + Xvfb (headless GL requirement) ----------
log "Installing base packages + Xvfb (required: cocos-cli's shader validator needs an X display)"
if [ "$PKG_MGR" = "yum" ]; then
  sudo yum install -y git unzip curl xorg-x11-server-Xvfb mesa-libGL mesa-libEGL mesa-dri-drivers
else
  sudo apt-get update
  sudo apt-get install -y git unzip curl xvfb libgl1-mesa-glx libegl1-mesa
fi

# ---------- 2. Node.js via nvm ----------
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

# ---------- 2b. verify the active `node` is really the nvm one ----------
# A system-wide node (yum/apt package, or a stray /usr/local/bin/node) can
# shadow nvm in PATH. If that happens, `npm install` builds native modules
# (e.g. cocos-cli's `gl` dependency, used for shader validation) against the
# WRONG Node ABI. That module only ships prebuilt binaries for specific Node
# versions; a mismatch forces a node-gyp source rebuild that commonly fails.
NODE_PATH_ACTUAL="$(command -v node)"
NODE_VERSION_ACTUAL="$(node -v)"
log "Active node: $NODE_PATH_ACTUAL ($NODE_VERSION_ACTUAL)"
case "$NODE_PATH_ACTUAL" in
  *".nvm"*) : ;; # good, nvm-managed node is active
  *)
    err "Active node is NOT the nvm-managed one (found: $NODE_PATH_ACTUAL)."
    err "Remove/mask the system node package or reorder PATH so ~/.nvm comes first, then retry."
    exit 1
    ;;
esac

# ---------- 3. clone + build cocos-cli ----------
# ---------- 2c. npm config sanity ----------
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
      err "  COCOS_CLI_GIT_URL=https://gh-proxy.com/https://github.com/cocos/cocos-cli.git ./init-linux.sh"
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

# ---------- 4. cmft Linux binary fix (zero-cost, do it) ----------
CMFT_DIR="$COCOS_CLI_DIR/static/tools/cmft"
if [ ! -f "$CMFT_DIR/cmft" ] && [ ! -f "$CMFT_DIR/cmftRelease64" ]; then
  log "Patching cmft with official precompiled Linux binary"
  TMP_CMFT="$(mktemp -d)"
  curl -sL -o "$TMP_CMFT/cmft_lin64.zip" \
    https://github.com/dariomanesku/cmft-bin/raw/master/cmft_lin64.zip
  unzip -o "$TMP_CMFT/cmft_lin64.zip" cmft -d "$TMP_CMFT"
  mkdir -p "$CMFT_DIR"
  cp "$TMP_CMFT/cmft" "$CMFT_DIR/cmft"
  chmod +x "$CMFT_DIR/cmft"
  rm -rf "$TMP_CMFT"
  log "cmft installed at $CMFT_DIR/cmft"
else
  log "cmft binary already present, skipping"
fi

# ---------- 5. FBX-glTF-conv: intentionally skipped on Linux ----------
warn "FBX-glTF-conv Linux fix is SKIPPED by design for this environment."
warn "You will keep seeing 'Exec format error' on the engine's built-in primitives.fbx during builds."
warn "This is log noise only, unless your project imports its own .fbx models."
warn "See the cocos-cli-linux-headless-build skill for the self-compile fix if that changes."

# ---------- 6. smoke test ----------
log "Creating smoke-test project at $PROJECT_DIR"
rm -rf "$PROJECT_DIR"
cocos create --project "$PROJECT_DIR" --type 2d

log "Building smoke-test project (wrapped in xvfb-run)"
BUILD_LOG="/tmp/cocos-build-smoke.log"
set +e
xvfb-run -a cocos --no-interactive build --project "$PROJECT_DIR" --platform web-mobile 2>&1 | tee "$BUILD_LOG"
set -e

if grep -q "Build completed successfully" "$BUILD_LOG"; then
  log "Build succeeded. See $BUILD_LOG for the Build Dest path."
else
  warn "Build did not report success. Most common cause: a fresh 'cocos create' project has"
  warn "no scene asset yet, so 'startScene' validation fails. Create a scene (e.g. via the"
  warn "MCP scene-create tool) before re-running build. Check $BUILD_LOG for the real error."
fi

log "Init done. cocos-cli root: $COCOS_CLI_DIR"
log "Reminder: 'cocos simulator' (native device simulator window) does NOT work on Linux."
log "Use 'xvfb-run -a cocos preview --project <path> --no-open' for browser-based preview instead."
