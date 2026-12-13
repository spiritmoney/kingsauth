# KingsAuth

KingsAuth is a framework-agnostic, universal authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. It runs on the server of any app in any framework. It ships no UI components; developers build their own screens.

## Layout

- `engine/` Go engine, compiled to WebAssembly. It does no I/O; everything goes through `hostapi.Host` (store, HTTP, mail, passwords, signatures, clock, random bytes, log).
  - `engine/engine` routes, sessions, email sign-in, KingsChat sign-in (`kingschat.go`), `Routes` and `ErrorCodes` (`reference.go`). Build tag `enterprise` makes the enterprise edition.
  - `engine/wallet/evm` EVM transactions: Keccak-256, RLP, EIP-1559, EIP-55, signer recovery. Standard library only.
- `packages/kingsauth/` core npm package: WebAssembly loader with checksum check, `(Request) => Response` handler, Node adapter, native password hashing and signature checks, outbound HTTP, command line (`init`, `doctor`, `secret`), in-memory store for tests, benchmarks. Ships compiled JavaScript in `dist/js`.
- `packages/kingsauth-enterprise/` optional add-on that carries `engine-enterprise.wasm`. The core loads it only when installed and `enterprise: { enabled: true }`.
- `packages/names.json` the one place package names live (placeholders). `node scripts/apply-names.mjs` writes them everywhere; `--check` is run by CI.
- `scripts/` `apply-names.mjs`, `size-check.mjs` (core must stay under 15 MB installed).
- `docs/reference.md` routes, error codes, settings, CLI options. `docs/kingschat.md`, `docs/packages.md`, `llms.txt` at the top. `docs/phase-0/` Phase 0 report and threat model.
- `.github/workflows/ci.yml` Go vet and race tests, package tests with a Postgres service, docs drift, size and `npm pack`.

## Commands

```sh
cd engine && go vet ./... && go test -race ./...
npm install && npm run build && npm test     # builds both engines and the JavaScript first
node packages/kingsauth/bench/bench.ts       # size, cold start, per-request cost
node scripts/size-check.mjs                  # installed size per package
node scripts/apply-names.mjs --check         # package names in sync
```

Needs Go 1.24+, Node 22.6+ (tests run .ts directly; the published package ships JavaScript).

## Fixed decisions

- Engine is closed and free to use; SDK is Apache-2.0. Each package carries `LICENSE` (Apache-2.0) and `LICENSE-ENGINE`. The engine licence text is a draft that needs legal review.
- Postgres is required in production; KingsAuth refuses to start without a database.
- Password hashing runs on the host (argon2id, scrypt fallback), not in WebAssembly: it was 10x slower there.
- Session tokens are stored only as HMAC-SHA256 hashes with the app secret.
- Wallets are created only through `wallet.create()`; one per user, per chain, per app.
- Key splitting: 2-of-3 (device, app, backup). DKLs23 for ECDSA, FROST for Solana. The unused Rust `mpc/` folder is gone.
- Package split: `kingsauth` (core, `engine.wasm`) and an optional enterprise add-on (`engine-enterprise.wasm`). The enterprise engine is loaded instead of the core one, never beside it. Names are placeholders in `packages/names.json`.
- KingsChat sign-in: callback path is fixed at `/api/auth/callback/kingschat`; state is `origin`, single use, 10 minutes, in a `SameSite=None; Secure; HttpOnly` cookie limited to the callback path; the access token is verified through `hostapi` `Signatures` (RS256, `iss` kingschat, `acid` is the client ID, `exp` in milliseconds, `aud` ignored); KingsChat tokens are sealed with AES-256-GCM and never sent to the client; accounts are never linked by email alone.
- Every error code the engine returns is listed in `ErrorCodes` and in `docs/reference.md`; every route in `Routes`. Tests fail on drift.
- Leave the Espees network, npm names, hosting and payment providers as placeholders.

## Current phase: Phase 0, then Phase 1

Phase 0 gate 1 (WebAssembly or native) passed: 4.2 MB installed, 63 ms cold start, 0.23 ms per request.

Phase 0 gate 2 (split keys sign a testnet transaction) is open. Work on EVM testnets first; Espees network access is not available yet.

Phase 1 so far: KingsChat sign-in, `init`/`doctor`/`secret`, the package split, CI. Not done: Postgres adapter (CI already starts a Postgres service and only checks it is reachable), `migrate`, `generate`, the 5-minute setup test. KingsChat has only been tested against a fake server; try it with real credentials (client ID, optional API key) before release.

### Next steps

1. Choose the DKLs23 / FROST library and record why:
   - `github.com/KarpelesLab/tss-lib/v2` (`dklstss`, `frosttss`): pure Go, fits inside the engine, but the DKLs23 and FROST parts are pre-audit. Needs Go 1.25.
   - Silence Labs `sl-dkls23` (Rust): audited, but under the Silence Laboratories License Agreement, not open source. Check terms before use.
   - Fetch through the normal module proxy with checksum verification on.
2. Wire 2-of-3 key generation and signing into `engine/wallet`, sign an `evm.Tx`, check it with `tx.Sender()` before sending.
3. Script that broadcasts on Base Sepolia or Ethereum Sepolia and prints the explorer link.
4. Update `docs/phase-0/report.md` with the gate result.
5. Phase 1: Postgres adapter, `npx kingsauth migrate | generate`, a cleanup for unfinished KingsChat sign-ins, 5-minute setup test for a person and an AI agent.

## Writing rules for docs and user-facing text

- Never name the chain behind Espees: say "the Espees network" and "wallets that facilitate Espees transactions".
- Never compare KingsAuth with other projects.
- Say "user data".
- No em dashes. Warm, plain, non-jargon prose.
- Lead with what KingsAuth is (framework agnostic, Loveworld Kingdom first), not with chains or frameworks.
- No dates or headcount in plans: phases only.
