#!/bin/bash
# Package for local acceptance only. This does not sign with Developer ID or publish.
set -euo pipefail
cd "$(dirname "$0")/.."
out="${FREEBEAN_OUT:-$HOME/Library/Caches/cc.tokenmind.freebean/build}"
codesign --verify --strict "$out/FreeBean.app"
tmp=$(mktemp -d)
trap 'find "$tmp" -depth -delete' EXIT
mkdir "$tmp/image"
ditto "$out/FreeBean.app" "$tmp/image/FreeBean.app"
ln -s /Applications "$tmp/image/Applications"
name="FreeBean-$(node -p "require('./package.json').version")-arm64-local.dmg"
hdiutil create -quiet -volname "FreeBean" -srcfolder "$tmp/image" -format UDZO "$tmp/$name"
hdiutil verify "$tmp/$name" >/dev/null
mkdir -p dist
mv "$tmp/$name" "dist/$name"
(cd dist && shasum -a 256 "$name" > "$name.sha256")
echo "Local-only image: dist/$name"
