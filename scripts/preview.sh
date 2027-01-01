#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'find "$tmp" -depth -delete' EXIT
node scripts/bundle.mjs "$tmp/index.html"
swiftc tests/Preview.swift -o "$tmp/preview"
"$tmp/preview" "$tmp/index.html" tests/first-run.js flow
for lang in zh-CN en; do
  "$tmp/preview" "$tmp/index.html" "docs/preview-$lang.png" "$lang"
  "$tmp/preview" "$tmp/index.html" "docs/device-$lang.png" "$lang" device
done
