#!/usr/bin/env bash
# Builds the enterprise engine to WebAssembly and records its checksum.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
engine="$here/../../engine"
mkdir -p "$here/dist"
(cd "$engine" && GOOS=js GOARCH=wasm go build -tags enterprise -trimpath -ldflags="-s -w" -o "$here/dist/engine-enterprise.wasm" ./cmd/engine-wasm)
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" "$here/dist/wasm_exec.js"
sha256sum "$here/dist/engine-enterprise.wasm" | cut -d' ' -f1 > "$here/dist/engine-enterprise.wasm.sha256"
echo "engine-enterprise.wasm $(stat -c%s "$here/dist/engine-enterprise.wasm") bytes, sha256 $(cat "$here/dist/engine-enterprise.wasm.sha256")"
