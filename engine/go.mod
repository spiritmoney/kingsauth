module github.com/kingsauth/kingsauth/engine

go 1.25.0

require github.com/KarpelesLab/tss-lib/v2 v2.5.0

require (
	github.com/KarpelesLab/base58 v1.1.1 // indirect
	github.com/KarpelesLab/edwards25519 v1.1.7 // indirect
	github.com/KarpelesLab/secp256k1 v0.2.8 // indirect
	golang.org/x/crypto v0.49.0 // indirect
)

// A trimmed copy of the library for a smaller wallet WebAssembly file:
// no logging or protobuf dependencies. See third_party/tss-lib/KINGSAUTH.md.
replace github.com/KarpelesLab/tss-lib/v2 => ./third_party/tss-lib
