# KingsAuth

KingsAuth is a framework-agnostic, universal authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. It runs on the server of any app in any framework. It ships no UI components; developers build their own screens.

## Layout

- `engine/` Go engine, compiled to WebAssembly. It does no I/O; everything goes through `hostapi.Host`.
  - `engine/engine` routes, sessions, sign-in.
  - `engine/wallet/evm` EVM transactions: Keccak-256, RLP, EIP-1559, EIP-55, signer recovery. Standard library only.
- `packages/kingsauth/` npm package: WebAssembly loader with checksum check, `(Request) => Response` handler, Node adapter, native password hashing, in-memory store for tests, benchmarks.
- `mpc/` Rust contract for key splitting (device, app, backup; any two sign). May move into Go, see below.
- `docs/phase-0/` Phase 0 report and threat model.

## Commands

```sh
cd engine && go vet ./... && go test -race ./...
cd packages/kingsauth && ./scripts/build-engine.sh && node --test test/*.test.ts
node bench/bench.ts      # size, cold start, per-request cost
cd mpc && cargo test
```

Needs Go 1.24+, Node 22.6+ (runs .ts directly), Rust.

## Fixed decisions

- Engine is closed and free to use; SDK is Apache-2.0.
- Postgres is required in production; KingsAuth refuses to start without a database.
- Password hashing runs on the host (argon2id, scrypt fallback), not in WebAssembly: it was 10x slower there.
- Session tokens are stored only as HMAC-SHA256 hashes with the app secret.
- Wallets are created only through `wallet.create()`; one per user, per chain, per app.
- Key splitting: 2-of-3 (device, app, backup). DKLs23 for ECDSA, FROST for Solana.

## Current phase: Phase 0, then Phase 1

Phase 0 gate 1 (WebAssembly or native) passed: 4.1 MB installed, 66 ms cold start, 0.22 ms per request.

Phase 0 gate 2 (split keys sign a testnet transaction) is open. Work on EVM testnets first; KingsChat credentials and Espees network access are not available yet.

### Next steps

1. Choose the DKLs23 / FROST library and record why:
   - `github.com/KarpelesLab/tss-lib/v2` (`dklstss`, `frosttss`): pure Go, fits inside the engine, but the DKLs23 and FROST parts are pre-audit. Needs Go 1.25.
   - Silence Labs `sl-dkls23` (Rust): audited, but under the Silence Laboratories License Agreement, not open source. Check terms before use.
   - Fetch through the normal module proxy with checksum verification on.
2. Wire 2-of-3 key generation and signing into `engine/wallet`, sign an `evm.Tx`, check it with `tx.Sender()` before sending.
3. Script that broadcasts on Base Sepolia or Ethereum Sepolia and prints the explorer link.
4. Update `docs/phase-0/report.md` with the gate result.
5. Phase 1: Postgres adapter, `npx kingsauth init | migrate | generate | doctor`, 5-minute setup test for a person and an AI agent.

## Writing rules for docs and user-facing text

- Never name the chain behind Espees: say "the Espees network" and "wallets that facilitate Espees transactions".
- Never compare KingsAuth with other projects.
- Say "user data".
- No em dashes. Warm, plain, non-jargon prose.
- Lead with what KingsAuth is (framework agnostic, Loveworld Kingdom first), not with chains or frameworks.
- No dates or headcount in plans: phases only.
