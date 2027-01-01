#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'find "$tmp" -depth -delete' EXIT
node tests/bean.mjs
node tests/manager.mjs
node scripts/bundle.mjs "$tmp/index.html"
node tests/bundle.mjs "$tmp/index.html"
swiftc -swift-version 5 -O -target arm64-apple-macos14.0 mac/Library.swift tests/LibraryTests.swift -o "$tmp/storage"
"$tmp/storage"
swiftc -swift-version 5 -target arm64-apple-macos14.0 -typecheck mac/*.swift
