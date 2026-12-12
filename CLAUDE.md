# KingsAuth

KingsAuth is a framework-agnostic, universal authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. It runs on the server of any app in any framework. It ships no UI components; developers build their own screens.

## Layout

- `engine/` Go engine, compiled to WebAssembly. It does no I/O; everything goes through `hostapi.Host`.
  - `engine/engine` routes, sessions, email and password, email codes, magic links, password reset, OAuth 2.0 with PKCE, rate limits, breach check. `docs_test.go` fails when a route or error code is missing from `docs/`.
  - `engine/hostapi` the host contract, v0.4.0. Bump the version when the interface changes.
  - `engine/wallet/evm` EVM transactions: Keccak-256, RLP, EIP-1559, EIP-55, signer recovery. Standard library only.
  - `engine/wallet/mpc` 2-of-3 key splitting (device, app, backup) with DKLs23 from `KarpelesLab/tss-lib/v2` v2.5.0. `SignTx` checks `tx.Sender()` before returning.
  - `engine/cmd/testnet-send` creates a split-key wallet and broadcasts a signed transaction on a testnet.
- `packages/kingsauth/` npm package: WebAssembly loader with checksum check, `(Request) => Response` handler, Node adapter, native password hashing, in-memory store for tests, benchmarks.
  - `src/adapters` (`kingsauth/adapters`): pg, Prisma, Drizzle, TypeORM over one `StoreAdapter` contract; `test/adapters.test.ts` is the shared suite every adapter must pass.
  - `src/plugins` (`kingsauth/plugins`): console, Resend and SMTP mailers.
  - `src/cli`: `npx kingsauth init | migrate | generate | doctor | secret`.
  - `migrations/`: versioned plain SQL (`NNNN_name.sql`). Never edit an applied file; add a new one.
  - `scripts/test-db.sh` throwaway Postgres; `scripts/setup-test.ts` the timed empty-app-to-sign-in test.
- `mpc/` Rust contract for key splitting. Superseded by `engine/wallet/mpc`; kept as a reference until Phase 2.
- `docs/` user docs (setup, config, routes, errors, cli) and `llms.txt`; copied into the package at build. Keep them in step with the code.
- `docs/phase-0/` Phase 0 report, threat model, key-splitting library choice.
- `docs/phase-1/` Phase 1 report with the setup timing.

## Commands

```sh
cd engine && go vet ./... && go test -race ./...
cd packages/kingsauth && ./scripts/build-engine.sh && node --test test/*.test.ts
export KINGSAUTH_TEST_DATABASE_URL=$(./scripts/test-db.sh)   # Postgres tests skip without it
node scripts/setup-test.ts   # empty app to working sign-in, timed
node bench/bench.ts      # size, cold start, per-request cost
cd mpc && cargo test
```

Needs Go 1.25+ (the go command fetches it on its own when `GOTOOLCHAIN=auto`), Node 22.6+ (runs .ts directly), Rust.

## Fixed decisions

- Engine is closed and free to use; SDK is Apache-2.0.
- Postgres is required in production; KingsAuth refuses to start without a database.
- Password hashing runs on the host (argon2id, scrypt fallback), not in WebAssembly: it was 10x slower there.
- Session tokens are stored only as HMAC-SHA256 hashes with the app secret. Codes, links, OAuth state and rate limit keys are stored only as keyed hashes too.
- KingsAuth never sends mail itself: the developer brings a mailer (`hostapi.Mailer`).
- OAuth never joins accounts by email alone, always uses PKCE and browser-bound state, and stores no provider tokens.
- The breach check fails open: if the service is down, the password is allowed and a warning logged.
- Wallets are created only through `wallet.create()`; one per user, per chain, per app.
- Key splitting: 2-of-3 (device, app, backup). DKLs23 for ECDSA, FROST for Solana, both from `github.com/KarpelesLab/tss-lib/v2` (MIT, pure Go, pre-audit: testnets only until audited). See `docs/phase-0/key-splitting.md`.

## Current phase: Phase 1

Phase 0 gate 1 (WebAssembly or native) passed: 4.1 MB installed, 66 ms cold start, 0.22 ms per request. At the end of Phase 1 the numbers are 5.1 MB, 74 ms and 0.25 ms.

Phase 0 gate 2 (split keys sign a testnet transaction) is open on one step: the funded testnet broadcast, which the project owner runs. Library chosen, 2-of-3 key generation and signing built and tested, every pair of shares signs a transaction whose sender checks out. Don't touch `engine/wallet/*` or the WebAssembly size work without being asked.

Phase 1 gate (a person and an AI agent each go from an empty app to working sign-in in under 5 minutes): the sign-in core is built (store and adapters, CLI, email methods, protection, OAuth core, docs). The scripted setup takes 2.8 seconds. The two timed trials, one person and one fresh agent, have not been run. See `docs/phase-1/report.md`.

### Next steps

1. Run the two timed trials for the Phase 1 gate: a person following `docs/setup.md`, and a fresh AI agent session given only `docs/llms.txt`. Record both times in `docs/phase-1/report.md`.
2. Close Phase 0 gate 2: `cd engine && go run ./cmd/testnet-send -rpc <Base Sepolia RPC>`, fund the printed address, run again, put the explorer link in `docs/phase-0/report.md`.
3. KingsChat sign-in as an `oauthProviders` entry once its endpoints and test credentials are available. Don't guess endpoints.
4. A signed-in route to connect another OAuth provider to an existing account (today `account_exists` ends the sign-in).
5. Extend `doctor`'s client bundle check to OAuth client secrets.
6. Size before Phase 2: key splitting alone builds to 12.6 MB of WebAssembly. Plan a separate wallet file and trim the library's logging and protobuf dependencies.

## Writing rules for docs and user-facing text

- Never name the chain behind Espees: say "the Espees network" and "wallets that facilitate Espees transactions".
- Never compare KingsAuth with other projects.
- Say "user data".
- No em dashes. Warm, plain, non-jargon prose.
- Lead with what KingsAuth is (framework agnostic, Loveworld Kingdom first), not with chains or frameworks.
- No dates or headcount in plans: phases only.
