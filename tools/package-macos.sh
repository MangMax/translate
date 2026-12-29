#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VERSION="$(python3 -c 'import json; print(json.load(open("nsh.json", encoding="utf-8"))["version"])')"
APP_NAME="$(python3 -c 'import json; print(json.load(open("nsh.json", encoding="utf-8"))["name"])')"
ARCH="$(uname -m)"
if [ "$ARCH" = "arm64" ]; then
  NSH_ARCH="aarch64"
else
  NSH_ARCH="$ARCH"
fi

OUT=".nsh/release-${VERSION}-macos"
mkdir -p "$OUT"

echo "Packaging ${APP_NAME} ${VERSION} for macOS (${NSH_ARCH})..."
nsh package --target macos --out "$OUT"

APP_BUNDLE="${OUT}/${APP_NAME}.app"
if [ ! -d "$APP_BUNDLE" ]; then
  echo "Expected app bundle at $APP_BUNDLE" >&2
  exit 1
fi

ARCHIVE="${OUT}/translate-${VERSION}-macos-${NSH_ARCH}.tar.gz"
tar -C "$OUT" -czf "$ARCHIVE" "${APP_NAME}.app"
shasum -a 256 "$ARCHIVE" > "${ARCHIVE}.sha256"

echo "Built macOS bundle: $APP_BUNDLE"
echo "Built macOS archive: $ARCHIVE"
cat "${ARCHIVE}.sha256"
