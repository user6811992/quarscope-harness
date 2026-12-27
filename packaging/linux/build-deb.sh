#!/usr/bin/env bash
# Build a Debian package for Debian/LMDE/Ubuntu. Node is bundled by pkg; the
# model and llama-server remain external.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
VERSION="$(node -p "require('./package.json').version")"
OUT="$ROOT/dist/linux"
BIN="$OUT/quarscope-harness"
PKG="$OUT/.build/quarscope-harness_${VERSION}_amd64"
DEB="$OUT/quarscope-harness_${VERSION}_amd64.deb"
mkdir -p "$OUT/.build"

PKG_CLI="$(bash "$ROOT/packaging/pkg-tool.sh")"
trap 'rm -rf "$(dirname "$(dirname "$(dirname "$PKG_CLI")")")"' EXIT
echo "Building Linux binary..."
node "$PKG_CLI" src/index.js --targets node24-linux-x64 --output "$BIN"
chmod +x "$BIN"

rm -rf "$PKG"
mkdir -p "$PKG/DEBIAN" "$PKG/usr/bin" "$PKG/usr/lib/quarscope-harness" \
  "$PKG/usr/share/applications" "$PKG/usr/share/icons/hicolor/512x512/apps" \
  "$PKG/usr/share/doc/quarscope-harness" "$PKG/usr/share/metainfo" "$PKG/usr/share/quarscope-harness"
cp "$BIN" "$PKG/usr/lib/quarscope-harness/quarscope-harness"
cp -R "$ROOT/public" "$PKG/usr/share/quarscope-harness/public"
cp "$ROOT/public/icon-512.png" "$PKG/usr/share/icons/hicolor/512x512/apps/quarscope-harness.png"
cp "$ROOT/README.md" "$ROOT/LICENSE" "$ROOT/SECURITY.md" "$ROOT/THIRD_PARTY_NOTICES.md" "$ROOT/CODE_OF_CONDUCT.md" \
  "$PKG/usr/share/doc/quarscope-harness/"

cat > "$PKG/usr/bin/quarscope-harness" <<'EOF'
#!/bin/sh
DATA="${XDG_DATA_HOME:-${HOME:-/tmp}/.local/share}/quarscope-harness"
mkdir -p "$DATA"
export QUARSCOPE_DATA_DIR="$DATA"
export QUARSCOPE_PUBLIC_DIR="/usr/share/quarscope-harness/public"
exec /usr/lib/quarscope-harness/quarscope-harness "$@"
EOF

cat > "$PKG/usr/bin/quarscope-harness-launch" <<'EOF'
#!/bin/sh
(sleep 2; command -v xdg-open >/dev/null 2>&1 && xdg-open "http://127.0.0.1:${PORT:-3000}" >/dev/null 2>&1) &
exec /usr/bin/quarscope-harness --web
EOF
chmod 755 "$PKG/usr/bin/quarscope-harness" "$PKG/usr/bin/quarscope-harness-launch" \
  "$PKG/usr/lib/quarscope-harness/quarscope-harness"

cat > "$PKG/usr/share/applications/com.quarscope.harness.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=QuarScope Harness
Comment=Local-first AI agent harness for reverse engineering and coding
Exec=quarscope-harness-launch
Icon=quarscope-harness
Terminal=false
Categories=Development;Security;
EOF

sed -e "s/@VERSION@/$VERSION/g" -e "s/@DATE@/$(date -u +%Y-%m-%d)/g" \
  "$ROOT/packaging/linux/com.quarscope.harness.appdata.xml" \
  > "$PKG/usr/share/metainfo/com.quarscope.harness.appdata.xml"

cat > "$PKG/DEBIAN/control" <<EOF
Package: quarscope-harness
Version: $VERSION
Section: devel
Priority: optional
Architecture: amd64
Maintainer: QuarScope <user6811992@users.noreply.github.com>
Homepage: https://github.com/user6811992/quarscope-harness
Depends: libc6 (>= 2.28), libstdc++6, libgcc-s1
Description: Local-first AI agent harness for reverse engineering and coding
 QuarScope runs an OpenAI-compatible model locally, gives it file and tool
 access behind explicit approvals, and keeps artifacts on disk. It does not
 ship a model; supply a GGUF with llama-server or another endpoint.
EOF

dpkg-deb --build --root-owner-group "$PKG" "$DEB"
rm -rf "$OUT/.build"
sha256sum "$DEB" > "$DEB.sha256"
echo "Built $DEB"
