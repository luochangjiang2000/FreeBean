#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="${FREEBEAN_OUT:-$HOME/Library/Caches/cc.tokenmind.freebean/build}"
src="$out/FreeBean.app"
dest="$HOME/Applications/FreeBean.app"
[[ ! -L "$src" && -d "$src" && "$(plutil -extract CFBundleIdentifier raw "$src/Contents/Info.plist")" == cc.tokenmind.freebean ]]
codesign --verify --strict "$src"
mkdir -p "$HOME/Applications"
tmp=$(mktemp -d "$HOME/Applications/.freebean-install.XXXXXXXX")
trap 'if [[ -d "$tmp/old.app" && ! -e "$dest" ]]; then mv "$tmp/old.app" "$dest"; fi; find "$tmp" -depth -delete' EXIT
ditto "$src" "$tmp/FreeBean.app"
codesign --verify --strict "$tmp/FreeBean.app"
if [[ -e "$dest" || -L "$dest" ]]; then
    [[ ! -L "$dest" && "$(plutil -extract CFBundleIdentifier raw "$dest/Contents/Info.plist")" == cc.tokenmind.freebean ]] ||
       { echo 'Another app has this name. Nothing was replaced.' >&2; exit 1; }
    if pgrep -x FreeBean >/dev/null; then echo 'Please quit FreeBean first.' >&2; exit 1; fi
    mv "$dest" "$tmp/old.app"
fi
mv "$tmp/FreeBean.app" "$dest"
echo "Installed $dest"
