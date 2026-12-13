#!/usr/bin/env bash
# Builds the core engine to WebAssembly and records its checksum.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
engine="$here/../../engine"
mkdir -p "$here/dist"
(cd "$engine" && GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o "$here/dist/engine.wasm" ./cmd/engine-wasm)
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" "$here/dist/wasm_exec.js"
sha256sum "$here/dist/engine.wasm" | cut -d' ' -f1 > "$here/dist/engine.wasm.sha256"
echo "engine.wasm $(stat -c%s "$here/dist/engine.wasm") bytes, sha256 $(cat "$here/dist/engine.wasm.sha256")"
