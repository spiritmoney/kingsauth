#!/usr/bin/env bash
# Builds the engine and the wallet module to WebAssembly and records their
# checksums. wallet.wasm is loaded only when wallets are turned on.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
engine="$here/../../engine"
mkdir -p "$here/dist"
# The public key(s) that sign Pro entitlements are pinned in wallet.wasm at
# build time, as "id:hex,id:hex". Without it the build trusts only the
# development key, whose private half is public: fine for tests, never for a
# release (KINGSAUTH_RELEASE=1 refuses).
ldflags="-s -w"
if [ -n "${KINGSAUTH_ENTITLEMENT_KEYS:-}" ]; then
  ldflags="$ldflags -X github.com/kingsauth/kingsauth/engine/wallet/service.pinnedKeys=$KINGSAUTH_ENTITLEMENT_KEYS"
elif [ "${KINGSAUTH_RELEASE:-}" = "1" ]; then
  echo "KINGSAUTH_RELEASE=1 needs KINGSAUTH_ENTITLEMENT_KEYS (the wallet service's public key, as id:hex)." >&2
  exit 1
fi
# build NAME COMMAND [TAGS]
build() {
  (cd "$engine" && GOOS=js GOARCH=wasm go build -trimpath -tags "${3:-}" -ldflags="$ldflags" -o "$here/dist/$1.wasm" "./cmd/$2-wasm")
  sha256sum "$here/dist/$1.wasm" | cut -d' ' -f1 > "$here/dist/$1.wasm.sha256"
  echo "$1.wasm $(stat -c%s "$here/dist/$1.wasm") bytes, sha256 $(cat "$here/dist/$1.wasm.sha256")"
}
build engine engine
# The same engine with the enterprise features (SAML, SCIM and what follows).
# The package loads it, instead of engine.wasm, only when one is configured.
build engine-enterprise engine enterprise
build wallet wallet
cp "$(cd "$engine" && go env GOROOT)/lib/wasm/wasm_exec.js" "$here/dist/wasm_exec.js"
# kingsauth/client checks wallet.wasm against this, in browsers too.
printf 'export default %s;\n' "{\"engine.wasm\":\"$(cat "$here/dist/engine.wasm.sha256")\",\"engine-enterprise.wasm\":\"$(cat "$here/dist/engine-enterprise.wasm.sha256")\",\"wallet.wasm\":\"$(cat "$here/dist/wallet.wasm.sha256")\"}" > "$here/dist/checksums.js"
printf 'declare const checksums: Record<"engine.wasm" | "engine-enterprise.wasm" | "wallet.wasm", string>;\nexport default checksums;\n' > "$here/dist/checksums.d.ts"
printf 'export {};\n' > "$here/dist/wasm_exec.d.ts"
