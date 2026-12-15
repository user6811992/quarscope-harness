#!/usr/bin/env bash
# Build a macOS DMG for QuarScope Harness (requires create-dmg).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VERSION=$(node -p "require('$ROOT/package.json').version")
OUT="$ROOT/dist"
STAGE="$OUT/quarscope-harness-$VERSION"
mkdir -p "$OUT"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -R "$ROOT/src" "$STAGE/"
cp -R "$ROOT/public" "$STAGE/"
cp "$ROOT/package.json" "$ROOT/README.md" "$STAGE/"
cat > "$STAGE/quarscope-harness.command" <<'EOF'
#!/bin/bash
cd "$(dirname "$0")"
node src/index.js --web
EOF
chmod +x "$STAGE/quarscope-harness.command"
create-dmg --volname "QuarScope Harness $VERSION" --window-pos 200 120 --window-size 600 400 "$OUT/quarscope-harness-$VERSION.dmg" "$STAGE"
echo "Built $OUT/quarscope-harness-$VERSION.dmg"
