# Key splitting: library choice

KingsAuth wallets are split into three shares: one on the user's device, one with the app, and one kept as a backup. Any two shares sign together, and the whole key never exists in one place, not even while it is being created. This page records which protocol library does that work and why.

## The choice

**ECDSA wallets use DKLs23 from `github.com/KarpelesLab/tss-lib/v2`, package `dklstss`, version v2.5.0.**

It lives in `engine/wallet/mpc`. Solana wallets will use the `frosttss` package from the same library when Solana work starts.

## Why

We looked at two options.

| | `KarpelesLab/tss-lib/v2` | Silence Labs `sl-dkls23` |
| --- | --- | --- |
| Language | Go, so it runs inside the engine with nothing extra | Rust, so it would need its own WebAssembly build next to the engine |
| License | MIT | The Silence Laboratories License Agreement, listed on crates.io as non-standard. Not open source |
| Review | Not yet independently audited | Audited |
| ECDSA and Solana | DKLs23 and FROST in one library | DKLs23 only |

We chose the Go library for three reasons:

1. **The license fits.** The SDK is Apache-2.0 and the engine is free to use. A library we cannot freely ship inside both would block every developer who installs KingsAuth. The `sl-dkls23` terms would need a separate agreement before we could even test with it.
2. **One engine, one language.** The engine already runs as a single WebAssembly file and does no I/O of its own. A Go library keeps it that way and lets the engine check every signature with its own EVM code before anything is sent.
3. **Both curves in one place.** DKLs23 for the Espees network and EVM chains, FROST for Solana, sharing one message format and one way of storing shares.

The cost is that the DKLs23 and FROST parts of this library have not had an outside audit. We accept that for testnets only. See "Before real funds" below.

## How it was fetched

Through the normal Go module proxy with checksum verification on (`GOSUMDB=sum.golang.org`). The exact versions and checksums are pinned in `engine/go.mod` and `engine/go.sum`. The library needs Go 1.25, so the engine now does too.

## What was built

- `mpc.GenerateKey` runs distributed key generation. Each of the three parties runs its own copy of the protocol and sees only the messages sent to it.
- `mpc.Sign` has any two shares sign a 32-byte digest. The result is checked by recovering the signer with the engine's own secp256k1 code, independently of the library.
- `mpc.SignTx` signs an EIP-1559 transaction and refuses to return it unless `tx.Sender()` is the wallet's own address.
- Shares can be saved and loaded. A share never prints its secret, even in logs.
- Every message between parties is turned into bytes before it is delivered, and the relay rejects any message whose sender does not match the link it came in on.
- `engine/cmd/testnet-send` creates a wallet, waits for test funds, signs with two shares, broadcasts on Base Sepolia or Ethereum Sepolia and prints the explorer link.

## Measurements

Two CPU cores, all three parties in one process.

| | Native Go | WebAssembly in Node 22 |
| --- | --- | --- |
| Key generation | 0.48 s | 2.4 s |
| Signing with two shares | 14 ms | 84 ms |
| Messages for key generation | 24 messages, 81 KB | same |
| Messages for signing | 20 messages, 98 KB | same |

Key generation happens once per wallet, so a few seconds is acceptable. In production each party does about a third of this work on its own machine.

**Size needs attention.** A WebAssembly build with key generation and signing alone is 12.6 MB (3.4 MB compressed), against 4.1 MB for today's engine. Adding it to the engine as is would bring the install close to the 15 MB target. Options for Phase 2: ship wallet support as a second WebAssembly file that loads only when wallets are turned on, and trim the library's logging and protocol-buffer dependencies, which account for much of the size.

## Before real funds

These must all be done before any wallet holds real value:

1. An external audit of `dklstss` and `frosttss` at the pinned version, together with our integration in `engine/wallet/mpc`. If the library's own audit lands first, we review its findings and move to the audited version.
2. Authenticated transport between parties. The library leaves peer authentication to the caller. Across the network every message must be bound to its sender, for example by the session that carries it.
3. Encrypted share storage (the device share under the user's passkey, the backup under a passkey-derived key or a backup file, the app share at rest on the developer's server).
4. Share refresh after a lost device, using the library's refresh protocol.
5. Durable single-use tracking for any pre-signatures, if we use them.
