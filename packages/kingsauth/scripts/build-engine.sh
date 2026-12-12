#!/usr/bin/env bash
# Builds the engine and the wallet module to WebAssembly and records their
# checksums. wallet.wasm is loaded only when wallets are turned on.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
engine="$here/../../engine"
mkdir -p "$here/dist"
build() {
  (cd "$engine" && GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o "$here/dist/$1.wasm" "./cmd/$1-wasm")
  sha256sum "$here/dist/$1.wasm" | cut -d' ' -f1 > "$here/dist/$1.wasm.sha256"
  echo "$1.wasm $(stat -c%s "$here/dist/$1.wasm") bytes, sha256 $(cat "$here/dist/$1.wasm.sha256")"
}
build engine
build wallet
cp "$(cd "$engine" && go env GOROOT)/lib/wasm/wasm_exec.js" "$here/dist/wasm_exec.js"
# kingsauth/client checks wallet.wasm against this, in browsers too.
printf 'export default %s;\n' "{\"engine.wasm\":\"$(cat "$here/dist/engine.wasm.sha256")\",\"wallet.wasm\":\"$(cat "$here/dist/wallet.wasm.sha256")\"}" > "$here/dist/checksums.js"
printf 'declare const checksums: Record<"engine.wasm" | "wallet.wasm", string>;\nexport default checksums;\n' > "$here/dist/checksums.d.ts"
printf 'export {};\n' > "$here/dist/wasm_exec.d.ts"
