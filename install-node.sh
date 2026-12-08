#!/bin/bash
set -euo pipefail
VER="${NODE_VERSION:-v22.21.1}"
ARCH="$(uname -m)"
case "$ARCH" in
  aarch64|arm64) DIST=linux-arm64 ;;
  armv7l) DIST=linux-armv7l ;;
  x86_64) DIST=linux-x64 ;;
  *) echo "unsupported arch $ARCH" >&2; exit 1 ;;
esac
PREFIX="$HOME/.local/node"
TMP="$HOME/.local/tmp-node"
mkdir -p "$TMP" "$HOME/.local"
tarball="node-${VER}-${DIST}.tar.xz"
url="https://nodejs.org/dist/${VER}/${tarball}"
echo "Downloading $url"
curl -fL "$url" -o "$TMP/$tarball"
rm -rf "$PREFIX"
mkdir -p "$PREFIX"
tar -xJf "$TMP/$tarball" -C "$PREFIX" --strip-components=1
rm -rf "$TMP"
echo "Node $($PREFIX/bin/node -v) at $PREFIX"
