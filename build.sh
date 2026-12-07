#!/usr/bin/env bash
# Builds the static site into ./site for Cloudflare Workers Builds (Ubuntu) or local POSIX shells.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

export DOTNET_NOLOGO=1
export DOTNET_CLI_TELEMETRY_OPTOUT=1

# 1. Ensure .NET 10 SDK is available (Cloudflare's build image does not pre-install .NET).
if [ -d "$HOME/.dotnet" ]; then
  export DOTNET_ROOT="$HOME/.dotnet"
  export PATH="$HOME/.dotnet:$PATH"
fi

if ! command -v dotnet >/dev/null 2>&1 || ! dotnet --list-sdks 2>/dev/null | grep -q '^10\.'; then
  echo "==> Installing .NET 10 SDK..."
  curl -fsSL https://dot.net/v1/dotnet-install.sh | bash -s -- --channel 10.0 --install-dir "$HOME/.dotnet"
  export DOTNET_ROOT="$HOME/.dotnet"
  export PATH="$HOME/.dotnet:$PATH"
fi

# 2. Ensure sibling bww-render checkout exists.
BWW_RENDER_REPO="${BWW_RENDER_REPO:-https://github.com/andyrblank/bww-render.git}"
if [ -n "${BWW_RENDER_DIR:-}" ]; then
  RENDER_DIR="$BWW_RENDER_DIR"
elif [ -d "$SCRIPT_DIR/../bww-render" ]; then
  RENDER_DIR="$(cd "$SCRIPT_DIR/../bww-render" && pwd)"
elif [ -w "$SCRIPT_DIR/.." ]; then
  RENDER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)/bww-render"
else
  RENDER_DIR="${TMPDIR:-/tmp}/bww-render"
fi

if [ ! -d "$RENDER_DIR/.git" ] && [ ! -f "$RENDER_DIR/src/BwwRender/BwwRender.csproj" ]; then
  echo "==> Cloning $BWW_RENDER_REPO into $RENDER_DIR..."
  git clone --depth 1 "$BWW_RENDER_REPO" "$RENDER_DIR"
fi

RENDER_DIR="$(cd "$RENDER_DIR" && pwd)"
export BwwRenderRoot="${RENDER_DIR}/"

# 3. Determine target platform so native Verovio is only compiled when missing.
OS_NAME="$(uname -s)"
ARCH_NAME="$(uname -m)"
case "$ARCH_NAME" in
  arm64|aarch64) RID_ARCH="arm64" ;;
  *)             RID_ARCH="x64" ;;
esac
case "$OS_NAME" in
  Darwin*)              RID="osx-$RID_ARCH";   LIB_FILE="libverovio.dylib" ;;
  MINGW*|MSYS*|CYGWIN*) RID="win-$RID_ARCH";   LIB_FILE="verovio.dll" ;;
  *)                    RID="linux-$RID_ARCH"; LIB_FILE="libverovio.so" ;;
esac

# 4. Use pre-built Verovio for linux-x64 if present, else build from source.
if [ ! -f "$RENDER_DIR/native/out/$RID/$LIB_FILE" ] || [ ! -d "$RENDER_DIR/native/out/data" ]; then
  PREBUILT_TGZ="$SCRIPT_DIR/vendor/verovio-${RID}.tar.gz"
  if [ -f "$PREBUILT_TGZ" ]; then
    echo "==> Extracting pre-built Verovio ($PREBUILT_TGZ)..."
    mkdir -p "$RENDER_DIR/native/out"
    tar -xzf "$PREBUILT_TGZ" -C "$RENDER_DIR/native/out"
  else
    if ! command -v cmake >/dev/null 2>&1; then
      CMAKE_VERSION="3.31.6"
      case "$ARCH_NAME" in
        aarch64|arm64) CMAKE_ARCH="aarch64" ;;
        *)             CMAKE_ARCH="x86_64" ;;
      esac
      CMAKE_DIR="$HOME/.local/cmake-$CMAKE_VERSION"
      if [ ! -x "$CMAKE_DIR/bin/cmake" ]; then
        echo "==> Installing CMake $CMAKE_VERSION (linux-$CMAKE_ARCH)..."
        mkdir -p "$CMAKE_DIR"
        curl -fsSL "https://github.com/Kitware/CMake/releases/download/v${CMAKE_VERSION}/cmake-${CMAKE_VERSION}-linux-${CMAKE_ARCH}.tar.gz" \
          | tar -xz --strip-components=1 -C "$CMAKE_DIR"
      fi
      export PATH="$CMAKE_DIR/bin:$PATH"
    fi

    # Cap parallel C++ jobs so Cloudflare's build container doesn't OOM-freeze during Verovio's build.
    export CMAKE_BUILD_PARALLEL_LEVEL="${CMAKE_BUILD_PARALLEL_LEVEL:-2}"
    echo "==> Building native Verovio (CMAKE_BUILD_PARALLEL_LEVEL=$CMAKE_BUILD_PARALLEL_LEVEL)..."
    bash "$RENDER_DIR/native/build-verovio.sh"
  fi
fi

# 5. Fetch Verovio's WebAssembly module for the Open a .bww page if needed.
if [ ! -d "$RENDER_DIR/native/out/verovio-js" ]; then
  echo "==> Fetching Verovio WebAssembly package..."
  bash "$RENDER_DIR/native/fetch-verovio-js.sh"
fi

export BWW_VEROVIO_NATIVE="$RENDER_DIR/native/out"

# 6. Publish the Blazor WebAssembly app and generate ./site.
echo "==> Publishing PublicSite.App..."
dotnet publish "$SCRIPT_DIR/src/PublicSite.App/PublicSite.App.csproj" -c Release

TUNE_ARGS=(--tunes tunes)
if [ "${INCLUDE_SAMPLES:-1}" = "1" ] && [ -d "$SCRIPT_DIR/samples" ]; then
  TUNE_ARGS+=(--tunes samples)
fi

EXTRA_ARGS=()
if [ -n "${BASE_HREF:-}" ]; then
  EXTRA_ARGS+=(--base-href "$BASE_HREF")
fi
if [ -n "${SITE_CONTACT:-}" ]; then
  EXTRA_ARGS+=(--contact "$SITE_CONTACT")
fi

echo "==> Building static site into ./site..."
dotnet run --project src/SiteBuilder -c Release -- \
  "${TUNE_ARGS[@]}" \
  --out site \
  --app "$SCRIPT_DIR/src/PublicSite.App/bin/Release/net10.0/publish/wwwroot" \
  --verovio-js "$RENDER_DIR/native/out/verovio-js" \
  "${EXTRA_ARGS[@]}"
