#!/usr/bin/env bash
# Install a pinned, integrity-verified @yao-pkg/pkg into a temp dir and echo
# the path to its CLI entry point. Prints PKG_TOOL_DIR for cleanup by callers.
set -euo pipefail
PKG_VERSION="6.27.0"
PKG_INTEGRITY="sha512-AETz0oNOSYoYwK7DBBQbh/tAc4RYvDjFkc+1o8gnY22vwJOmeO2rx9lq8x9OJzNMxsv1ZAW5KpHksTSxAWd2Cw=="
if [[ "$PKG_VERSION" =~ [^0-9.] ]]; then echo "pkg version must be an exact release: $PKG_VERSION" >&2; exit 1; fi
PKG_TOOL_DIR="$(mktemp -d)"
curl --proto '=https' --tlsv1.2 -fsSL \
  "https://registry.npmjs.org/@yao-pkg/pkg/-/pkg-${PKG_VERSION}.tgz" -o "$PKG_TOOL_DIR/pkg.tgz"
ACTUAL="$(openssl dgst -sha512 -binary "$PKG_TOOL_DIR/pkg.tgz" | openssl base64 -A)"
if [ "sha512-$ACTUAL" != "$PKG_INTEGRITY" ]; then
  echo "pkg tarball integrity mismatch" >&2
  rm -rf "$PKG_TOOL_DIR"
  exit 1
fi
mkdir -p "$PKG_TOOL_DIR/pkg"
tar -xzf "$PKG_TOOL_DIR/pkg.tgz" -C "$PKG_TOOL_DIR/pkg"
(cd "$PKG_TOOL_DIR/pkg" && npm install --omit=dev --ignore-scripts --no-audit --no-fund --silent)
echo "$PKG_TOOL_DIR/pkg/package/bin/pkg.js"
