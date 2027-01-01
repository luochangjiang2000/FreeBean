#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -m)" == arm64 ]] || { echo "Apple Silicon required"; exit 1; }
out="${FREEBEAN_OUT:-$HOME/Library/Caches/cc.tokenmind.freebean/build}"
mkdir -p "$out"
tmp=$(mktemp -d "$out/stage.XXXXXXXX")
trap 'find "$tmp" -depth -delete' EXIT
app="$tmp/FreeBean.app"
c="$app/Contents"
r="$c/Resources"
mkdir -p "$c/MacOS" "$r" "$tmp/FreeBean.iconset"
node scripts/bundle.mjs "$r/index.html"
cp -X mac/bridge.js LICENSE LICENSE.recording-bean-web THIRD_PARTY_NOTICES.md "$r/"
cp -X mac/Info.plist "$c/"
plutil -lint "$c/Info.plist"
swiftc -swift-version 5 -target arm64-apple-macos14.0 -O mac/*.swift -o "$c/MacOS/FreeBean"
swift scripts/Icon.swift "$tmp/FreeBean.iconset"
iconutil -c icns "$tmp/FreeBean.iconset" -o "$r/FreeBean.icns"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
dest="$out/FreeBean.app"
if [[ -L "$dest" ]]; then echo "Refusing to replace a symbolic link" >&2; exit 1; fi
if [[ -e "$dest" ]]; then
  [[ "$(plutil -extract CFBundleIdentifier raw "$dest/Contents/Info.plist")" == cc.tokenmind.freebean ]]
  mv "$dest" "$tmp/previous.app"
fi
mv "$app" "$dest"
codesign --verify --strict "$dest"
echo "Built $dest"
