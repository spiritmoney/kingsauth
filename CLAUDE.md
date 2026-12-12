# KingsAuth

KingsAuth is a framework-agnostic, universal authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. It runs on the server of any app in any framework. It ships no UI components; developers build their own screens.

## Layout

- `engine/` Go engine, compiled to WebAssembly. It does no I/O; everything goes through `hostapi.Host`.
  - `engine/engine` routes, sessions, email and password, email codes, magic links, password reset, OAuth 2.0 with PKCE, rate limits, breach check, passkeys (WebAuthn; ES256 and RS256 signatures checked by the host through `hostapi.Signatures`, vectors in `engine/engine/testdata/signatures.json`), two-step verification and step-up, session lists, connecting accounts, admin API, retention and maintenance, `Authorize` for wallet routes. Permissions: `orgs.go` (organizations, nested units, members, invitations), `permissions.go` (roles from the auth file, `can`, the developer's policy hook), `apikeys.go` (keyed-hash API keys per person or organization). `docs_test.go` fails when a route, error code, permission, option or audit event is missing from `docs/`.
  - `engine/hostapi` the host contract, v0.9.0. Bump the version when the interface changes.
  - `engine/wallet/evm` EVM transactions: Keccak-256, RLP, EIP-1559, EIP-55, signer recovery. Standard library only.
  - `engine/wallet/mpc` 2-of-3 key splitting (device, app, backup) with DKLs23. `party.go` runs a protocol across two sides (server and client) through a message relay: keygen, sign, reshare. `SignTx` checks `tx.Sender()` before returning.
  - `engine/wallet/service` the server side of wallets: app share sealed with `KINGSAUTH_WALLET_KEY`, limits, transaction building over host HTTP, broadcast, recovery. `runs.go` keeps wallet steps in the store (`wallet_run`): sealed seed plus the client's messages, rebuilt anywhere by deterministic replay (`mpc.WithSeed`), one answer per step by a version check. `intent.go` tokens and allow-listed calls; `account.go` smart accounts (user operations, `CheckUserOp` for the device, bundler); `pro.go` paymaster and fees in tokens; `sessions.go` session keys (sealed on the server, limits in the AllowanceModule). Pro features need `wallets.plan: "pro"`.
  - `engine/wallet/safe` Safe v1.4.1 with the Safe4337Module v0.3.0 and EntryPoint v0.7, at Safe's published addresses with their code hashes: counterfactual address, init code, call data, v0.7 user operations and the SafeOp hash, AllowanceModule calls. `Reserved` lists the contracts apps may never call. KingsAuth owns no contract.
  - `engine/wallet/internal/anviltest` local Anvil chain with the real contract code (`testdata/contracts.json`, rebuilt by `contracts.sh`), a stand-in bundler, and fork mode with `KINGSAUTH_FORK_RPC`. `engine/wallet/scripts/fork-test.sh <RPC>` runs the smart-account tests on a fork.
  - `engine/third_party/tss-lib` `KarpelesLab/tss-lib/v2` v2.5.0 trimmed to DKLs23, no logging or protobuf (`KINGSAUTH.md` lists every change; `UPSTREAM` the commit, `kingsauth.patch` the diff, `reapply.sh <version>` rebuilds it from a newer release, `reapply.sh --refresh-patch` after any change). `go.mod` replaces the module with it.
  - `engine/cmd/engine-wasm` builds `engine.wasm`; `engine/cmd/wallet-wasm` builds `wallet.wasm` (the service plus the party functions the client uses); `engine/internal/jsbridge` is shared by both.
  - `engine/cmd/testnet-send` creates a split-key wallet and broadcasts a signed transaction on a testnet.
- `packages/kingsauth/` npm package: WebAssembly loader with checksum check (`wallet.wasm` only when `wallets` is set), `(Request) => Response` handler, Node adapter, native password hashing, in-memory store for tests, benchmarks.
  - `src/client` (`kingsauth/client`): typed client for browser and Node. Runs the device and backup parties, checks the server's transaction before signing, seals backups (passkey PRF or passphrase file), keeps the device share in IndexedDB.
  - `src/adapters` (`kingsauth/adapters`): pg, Prisma, Drizzle, TypeORM over one `StoreAdapter` contract; `test/adapters.test.ts` is the shared suite every adapter must pass.
  - `src/plugins` (`kingsauth/plugins`): console, Resend and SMTP mailers.
  - `src/cli`: `npx kingsauth init | migrate | generate | doctor | secret | rotate-wallet-key`.
  - `migrations/`: versioned plain SQL (`NNNN_name.sql`). Never edit an applied file; add a new one.
  - `scripts/test-db.sh` throwaway Postgres; `scripts/setup-test.ts` the timed empty-app-to-sign-in test.
- `services/wallet/` the hosted wallet service (Node, Postgres): developer sign-up, projects and project keys, usage counting, plans and payment through a provider interface (stub adapters only), signed entitlements, kill switches, health page. It never holds keys or funds. Docs in `docs/wallet-service/` (README and runbook).
- `mpc/` Rust contract for key splitting. Superseded by `engine/wallet/mpc`; kept as a reference until Phase 2.
- `docs/` user docs (setup, config, routes, errors, cli) and `llms.txt`; copied into the package at build. Keep them in step with the code.
- `docs/phase-0/` Phase 0 report, threat model, key-splitting library choice.
- `docs/phase-1/` Phase 1 report with the setup timing and the agent trial.
- `docs/phase-2/` Phase 2 report and the audit scope for key splitting.
- `docs/phase-3/` Phase 3 report and the audit scope for smart accounts, session keys and wallet hardening.

## Commands

```sh
cd engine && go vet ./... && go test -race ./...   # smart-account tests need anvil (Foundry) in PATH, else they skip
engine/wallet/scripts/fork-test.sh <Base Sepolia RPC>   # the same tests on a fork of real chain state
cd engine/third_party/tss-lib && go test -short ./dklstss   # the trimmed library's own tests (slow)
cd packages/kingsauth && ./scripts/build-engine.sh && node --test test/*.test.ts   # builds engine.wasm and wallet.wasm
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
- App shares are sealed with `KINGSAUTH_WALLET_KEY`, separate from the app secret, as `v2:<key id>:...` so `KINGSAUTH_WALLET_KEY_PREVIOUS` can open them during a rotation; KingsAuth refuses to start with wallets on and no wallet key. The server never sees the backup unsealed.
- The main `engine.wasm` stays under 6 MB; wallets live in `wallet.wasm`.
- Change `engine/third_party/tss-lib` only to trim it or to route its randomness through the party's own source, never its protocol arithmetic or messages, and record every change in its `KINGSAUTH.md`.

## Current phase: Phase 3

Phase 3 has three parts, all built and tested. Hardening: passkey signatures checked by the host, wallet steps in the store, wallet key rotation, a shorter two-piece window on the device, tss-lib tracked against upstream. Permissions: organizations with nested units, members and invitations, roles from the auth file with `auth.can`, policy hooks, API keys. Smart accounts on EVM testnets: ERC-20 tokens and allow-listed calls, Safe accounts owned by the split key, the developer's bundler, Pro features (paymaster, fees in tokens, session keys), contract governance, fork tests. See `docs/phase-3/report.md`.

Numbers at the end of Phase 3: `engine.wasm` 5.25 MB (100 ms cold start, 0.37 ms per request on this run), `wallet.wasm` 8.18 MB, 13.6 MB installed. hostapi is v0.9.0. A wallet is created in about 2 to 3 seconds.

Phase 1 gate: the agent half passed in 58 seconds. The person half has not been run. Phase 0 gate 2 is open on the funded testnet broadcast, which the project owner runs.

### Next steps

1. The person half of the Phase 1 gate: a person following `docs/setup.md`, timed. Record it in `docs/phase-1/report.md`.
2. Close Phase 0 gate 2: `cd engine && go run ./cmd/testnet-send -rpc <Base Sepolia RPC>`, fund the printed address, run again, put the explorer link in `docs/phase-0/report.md`.
3. Run `engine/wallet/scripts/fork-test.sh <Base Sepolia RPC>` against real Base Sepolia state, and again with an Ethereum Sepolia RPC for the session key tests. Record the results in `docs/phase-3/report.md`.
4. A testnet run with a real bundler and a real ERC-7677 paymaster, and a funded smart account.
5. Check the AllowanceModule's deployed code on Ethereum Sepolia against our build from Safe's source (Safe publishes no hash for it).
6. Hand `docs/phase-2/audit-scope.md` and `docs/phase-3/audit-scope.md` to the external auditors. Point them at the tss-lib randomness change. Mainnets wait for the audit.
7. Decide where the backup party runs during wallet creation and recovery. What is left of the window is in the threat model. Wait for the auditors' view.
8. KingsChat sign-in as an `oauthProviders` entry once its endpoints and test credentials are available. Don't guess endpoints.
9. Wallets that facilitate Espees transactions, through the same chain table, once the Espees network's testnet is available.
10. Keep `engine.wasm` under 6 MB: check the size after every change that adds an import (`go list -deps`), and prefer small hand-written code over large standard packages.

## Writing rules for docs and user-facing text

- Never name the chain behind Espees: say "the Espees network" and "wallets that facilitate Espees transactions".
- Never compare KingsAuth with other projects.
- Say "user data".
- No em dashes. Warm, plain, non-jargon prose.
- Lead with what KingsAuth is (framework agnostic, Loveworld Kingdom first), not with chains or frameworks.
- No dates or headcount in plans: phases only.
