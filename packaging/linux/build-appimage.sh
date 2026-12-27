#!/usr/bin/env bash
# Build a self-contained Linux AppImage. Node is bundled by pkg; the model and
# llama-server remain external.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
VERSION="$(node -p "require('./package.json').version")"
OUT="$ROOT/dist/linux"
BIN="$OUT/quarscope-harness"
APP="$OUT/QuarScopeHarness.AppDir"
APPIMAGE="$OUT/QuarScope-Harness-$VERSION-x86_64.AppImage"
mkdir -p "$OUT"

command -v mksquashfs >/dev/null 2>&1 || { echo "install squashfs-tools"; exit 1; }
command -v file >/dev/null 2>&1 || { echo "install file"; exit 1; }

# Pin pkg to an exact version verified by its npm registry integrity hash so
# release binaries are reproducible and no mutable range is executed.
PKG_CLI="$(bash "$ROOT/packaging/pkg-tool.sh")"
trap 'rm -rf "$(dirname "$(dirname "$(dirname "$PKG_CLI")")")"' EXIT

echo "Building Linux binary..."
node "$PKG_CLI" src/index.js --targets node24-linux-x64 --output "$BIN"
chmod +x "$BIN"

mkdir -p "$OUT/.build"
APP="$OUT/.build/QuarScopeHarness.AppDir"
rm -rf "$APP"
mkdir -p "$APP/usr/bin" "$APP/usr/share/applications" \
  "$APP/usr/share/icons/hicolor/512x512/apps" "$APP/usr/share/doc/quarscope-harness" \
  "$APP/usr/share/metainfo" "$APP/usr/share/quarscope-harness"
cp "$BIN" "$APP/usr/bin/quarscope-harness"
cp -R "$ROOT/public" "$APP/usr/share/quarscope-harness/public"
cp "$ROOT/public/icon-512.png" "$APP/quarscope-harness.png"
cp "$ROOT/public/icon-512.png" "$APP/usr/share/icons/hicolor/512x512/apps/quarscope-harness.png"
ln -sf quarscope-harness.png "$APP/.DirIcon"

cat > "$APP/com.quarscope.harness.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=QuarScope Harness
Comment=Local-first AI agent harness for reverse engineering and coding
Exec=quarscope-harness --web
Icon=quarscope-harness
Terminal=false
Categories=Development;Security;
EOF
cp "$APP/com.quarscope.harness.desktop" "$APP/usr/share/applications/com.quarscope.harness.desktop"
sed -e "s/@VERSION@/$VERSION/g" -e "s/@DATE@/$(date -u +%Y-%m-%d)/g" \
  "$ROOT/packaging/linux/com.quarscope.harness.appdata.xml" \
  > "$APP/usr/share/metainfo/com.quarscope.harness.appdata.xml"
cp "$ROOT/README.md" "$ROOT/LICENSE" "$ROOT/SECURITY.md" "$ROOT/THIRD_PARTY_NOTICES.md" "$ROOT/CODE_OF_CONDUCT.md" \
  "$APP/usr/share/doc/quarscope-harness/"

cat > "$APP/AppRun" <<'EOF'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
DATA="${XDG_DATA_HOME:-${HOME:-/tmp}/.local/share}/quarscope-harness"
mkdir -p "$DATA"
export QUARSCOPE_DATA_DIR="$DATA"
export QUARSCOPE_PUBLIC_DIR="$HERE/usr/share/quarscope-harness/public"
(sleep 2; command -v xdg-open >/dev/null 2>&1 && xdg-open "http://127.0.0.1:${PORT:-3000}" >/dev/null 2>&1) &
exec "$HERE/usr/bin/quarscope-harness" --web
EOF
chmod +x "$APP/AppRun"

TOOL_VERSION="1.9.1"
TOOL_SHA256="ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0"
verify_tool() {
  printf '%s  %s\n' "$TOOL_SHA256" "$1" | sha256sum -c - >/dev/null
}
if [ -n "${APPIMAGETOOL:-}" ]; then
  if [ -n "${APPIMAGETOOL_SHA256:-}" ]; then
    printf '%s  %s\n' "$APPIMAGETOOL_SHA256" "$APPIMAGETOOL" | sha256sum -c - >/dev/null
  fi
  ARCH=x86_64 "$APPIMAGETOOL" "$APP" "$APPIMAGE"
else
  TOOL_DIR="$(mktemp -d)"
  trap 'rm -rf "$TOOL_DIR"' EXIT
  TOOL="$TOOL_DIR/appimagetool-x86_64.AppImage"
  curl --proto '=https' --tlsv1.2 -fsSL -o "$TOOL" \
    "https://github.com/AppImage/appimagetool/releases/download/$TOOL_VERSION/appimagetool-x86_64.AppImage"
  verify_tool "$TOOL"
  chmod +x "$TOOL"
  ARCH=x86_64 "$TOOL" --appimage-extract-and-run "$APP" "$APPIMAGE"
fi

rm -rf "$OUT/.build"
sha256sum "$APPIMAGE" > "$APPIMAGE.sha256"
echo "Built $APPIMAGE"
