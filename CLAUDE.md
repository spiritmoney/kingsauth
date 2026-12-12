# KingsAuth

KingsAuth is a framework-agnostic, universal authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. It runs on the server of any app in any framework. It ships no UI components; developers build their own screens.

## Layout

- `engine/` Go engine, compiled to WebAssembly. It does no I/O; everything goes through `hostapi.Host`.
  - `engine/engine` routes, sessions, sign-in.
  - `engine/wallet/evm` EVM transactions: Keccak-256, RLP, EIP-1559, EIP-55, signer recovery. Standard library only.
  - `engine/wallet/mpc` 2-of-3 key splitting (device, app, backup) with DKLs23 from `KarpelesLab/tss-lib/v2` v2.5.0. `SignTx` checks `tx.Sender()` before returning.
  - `engine/cmd/testnet-send` creates a split-key wallet and broadcasts a signed transaction on a testnet.
- `packages/kingsauth/` npm package: WebAssembly loader with checksum check, `(Request) => Response` handler, Node adapter, native password hashing, in-memory store for tests, benchmarks.
- `mpc/` Rust contract for key splitting. Superseded by `engine/wallet/mpc`; kept as a reference until Phase 2.
- `docs/phase-0/` Phase 0 report, threat model, key-splitting library choice.

## Commands

```sh
cd engine && go vet ./... && go test -race ./...
cd packages/kingsauth && ./scripts/build-engine.sh && node --test test/*.test.ts
node bench/bench.ts      # size, cold start, per-request cost
cd mpc && cargo test
```

Needs Go 1.25+ (the go command fetches it on its own when `GOTOOLCHAIN=auto`), Node 22.6+ (runs .ts directly), Rust.

## Fixed decisions

- Engine is closed and free to use; SDK is Apache-2.0.
- Postgres is required in production; KingsAuth refuses to start without a database.
- Password hashing runs on the host (argon2id, scrypt fallback), not in WebAssembly: it was 10x slower there.
- Session tokens are stored only as HMAC-SHA256 hashes with the app secret.
- Wallets are created only through `wallet.create()`; one per user, per chain, per app.
- Key splitting: 2-of-3 (device, app, backup). DKLs23 for ECDSA, FROST for Solana, both from `github.com/KarpelesLab/tss-lib/v2` (MIT, pure Go, pre-audit: testnets only until audited). See `docs/phase-0/key-splitting.md`.

## Current phase: Phase 0, then Phase 1

Phase 0 gate 1 (WebAssembly or native) passed: 4.1 MB installed, 66 ms cold start, 0.22 ms per request.

Phase 0 gate 2 (split keys sign a testnet transaction) is open on one step. Library chosen, 2-of-3 key generation and signing built and tested, every pair of shares signs a transaction whose sender checks out. Not yet broadcast: the build environment cannot reach testnet nodes and the wallet needs faucet funds. KingsChat credentials and Espees network access are not available yet.

### Next steps

1. Run `cd engine && go run ./cmd/testnet-send -rpc <Base Sepolia RPC>`, fund the printed address from a faucet, run again, and put the explorer link in `docs/phase-0/report.md`. That closes gate 2.
2. Size: key splitting alone builds to 12.6 MB of WebAssembly. Plan a separate wallet file and trim the library's logging and protobuf dependencies before Phase 2.
3. Phase 1: Postgres adapter, `npx kingsauth init | migrate | generate | doctor`, 5-minute setup test for a person and an AI agent.

## Writing rules for docs and user-facing text

- Never name the chain behind Espees: say "the Espees network" and "wallets that facilitate Espees transactions".
- Never compare KingsAuth with other projects.
- Say "user data".
- No em dashes. Warm, plain, non-jargon prose.
- Lead with what KingsAuth is (framework agnostic, Loveworld Kingdom first), not with chains or frameworks.
- No dates or headcount in plans: phases only.
